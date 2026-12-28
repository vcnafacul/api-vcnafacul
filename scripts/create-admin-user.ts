import 'dotenv/config';
import { DataSource } from 'typeorm';
import { Role } from '../src/modules/role/role.entity';
import { apelidoPadrao, NICKNAME_MAX } from '../src/modules/user/nickname';
import { gravarPerfis } from '../src/modules/user/perfis';
import { User } from '../src/modules/user/user.entity';

interface Args {
  email: string;
  password: string;
  nickname: string;
}

/** Outros argumentos são ignorados; `--firstName` vale como apelido. */
function parseArgs(argv: string[]): Args {
  const out: Record<string, string> = {};
  for (const a of argv) {
    const m = a.match(/^--([^=]+)=(.*)$/);
    if (m) out[m[1]] = m[2].trim();
  }
  const nickname =
    out.nickname ||
    apelidoPadrao({ firstName: out.firstName, useSocialName: false }) ||
    '';
  const args = { email: out.email, password: out.password, nickname };
  for (const [k, v] of Object.entries(args)) {
    if (!v) throw new Error(`Argumento --${k} é obrigatório`);
  }
  if (nickname.length > NICKNAME_MAX) {
    throw new Error(`--nickname tem no máximo ${NICKNAME_MAX} caracteres`);
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  const ds = new DataSource({
    type: 'mysql',
    host: process.env.MY_HOST,
    port: Number(process.env.MY_PORT),
    username: process.env.MY_USER,
    password: process.env.MY_PASSWORD,
    database: process.env.MY_DB_NAME,
    entities: [__dirname + '/../src/**/*.entity.{js,ts}'],
    synchronize: false,
    timezone: 'Z',
  });

  await ds.initialize();
  try {
    const userRepo = ds.getRepository(User);
    const roleRepo = ds.getRepository(Role);

    const existing = await userRepo.findOne({ where: { email: args.email } });
    if (existing) {
      console.error(`Usuário ${args.email} já existe (id=${existing.id}).`);
      process.exit(1);
    }

    const adminRole = await roleRepo.findOne({ where: { name: 'admin' } });
    if (!adminRole) {
      console.error(
        'Role "admin" não encontrada. Rode os seeds antes (npm run seed ou similar).',
      );
      process.exit(1);
    }

    const user = new User();
    user.email = args.email;
    // ⚠️ Em texto puro: o @BeforeInsert da User gera o hash. Hash aqui virava hash do
    // hash e o login respondia "password invalid".
    user.password = args.password;
    user.nickname = args.nickname;
    user.lgpd = true;
    // A coluna tem DEFAULT CURRENT_TIMESTAMP: preenchida, o login responde "waiting email
    // validation" nas primeiras 2h. Nulo = e-mail já confirmado.
    user.emailConfirmSended = null;

    // tickets/066: o perfil vai pela gravação dupla (coluna + users_roles).
    const saved = await ds.transaction(async (m) => {
      const novo = await m.getRepository(User).save(user);
      await gravarPerfis(m, novo.id, [adminRole.id]);
      return novo;
    });
    console.log(
      `Usuário admin criado com sucesso: id=${saved.id} email=${saved.email}`,
    );
  } finally {
    await ds.destroy();
  }
}

main().catch((err) => {
  console.error('Falha ao criar usuário admin:', err);
  process.exit(1);
});
