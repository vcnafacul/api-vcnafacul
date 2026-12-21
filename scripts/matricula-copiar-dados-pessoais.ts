import 'dotenv/config';
import { DataSource } from 'typeorm';

/**
 * tickets/068, card 03a — copia nome, sobrenome, nascimento, nome social e
 * `useSocialName` do usuário (`users`) para as matrículas (`student_course`)
 * que ainda não têm esses dados. Vale para todas as matrículas, inclusive
 * canceladas, encerradas e apagadas (soft delete).
 *
 * Por quê: a partir do 068 a matrícula é a fonte do que o cursinho mostra do
 * estudante. A inscrição nova já grava os campos; este script preenche as
 * antigas. O 03b só pode ligar o NOT NULL e trocar as leituras depois de ele
 * rodar em todos os ambientes.
 *
 * Em lotes: busca só os ids de um lote (keyset por `id`), e o UPDATE ... JOIN
 * roda no banco. A memória fica no tamanho do lote, e cada UPDATE trava poucas
 * linhas por pouco tempo.
 *
 * Idempotente: só toca matrícula com `first_name` nulo. Pode parar e rodar de
 * novo; antes do 03b, rodar mais uma vez pega quem se inscreveu no meio.
 *
 * Uso (o env do ambiente escolhido, nunca o `.env` por engano):
 *   npx dotenv -e <arquivo-env> -- yarn matricula:copiar-dados-pessoais              # dry-run: só conta
 *   npx dotenv -e <arquivo-env> -- yarn matricula:copiar-dados-pessoais --apply      # grava
 *   ... --apply --lote=200                                                           # lote menor (padrão 500)
 *
 * Config: MY_HOST, MY_PORT, MY_USER, MY_PASSWORD, MY_DB_NAME.
 */

const LOTE_PADRAO = 500;

export interface ResultadoCopia {
  pendentesAntes: number;
  semUsuario: number;
  copiadas: number;
  pendentesDepois: number;
}

const PENDENTES = `SELECT COUNT(*) AS n FROM student_course sc WHERE sc.first_name IS NULL`;

// Matrícula cujo usuário não existe mais não tem de onde copiar: fica nula e
// aparece no relatório (o 03b não liga o NOT NULL enquanto houver alguma).
const SEM_USUARIO = `SELECT COUNT(*) AS n FROM student_course sc
  LEFT JOIN users u ON u.id = sc.user_id
  WHERE sc.first_name IS NULL AND u.id IS NULL`;

const IDS_DO_LOTE = `SELECT sc.id FROM student_course sc
  JOIN users u ON u.id = sc.user_id
  WHERE sc.first_name IS NULL AND sc.id > ?
  ORDER BY sc.id
  LIMIT ?`;

const COPIA = `UPDATE student_course sc
  JOIN users u ON u.id = sc.user_id
  SET sc.first_name = u.firstName,
      sc.last_name = u.lastName,
      sc.birthday = u.birthday,
      sc.social_name = u.socialName,
      sc.use_social_name = u.useSocialName
  WHERE sc.id IN (?) AND sc.first_name IS NULL`;

const contar = async (ds: DataSource, sql: string) =>
  Number((await ds.query(sql))[0].n);

export async function copiarDadosPessoais(
  ds: DataSource,
  {
    aplicar,
    lote = LOTE_PADRAO,
    log = () => undefined,
  }: { aplicar: boolean; lote?: number; log?: (msg: string) => void },
): Promise<ResultadoCopia> {
  const pendentesAntes = await contar(ds, PENDENTES);
  const semUsuario = await contar(ds, SEM_USUARIO);
  log(
    `matrículas sem os dados: ${pendentesAntes} (sem usuário: ${semUsuario})`,
  );

  if (!aplicar) {
    return {
      pendentesAntes,
      semUsuario,
      copiadas: 0,
      pendentesDepois: pendentesAntes,
    };
  }

  let copiadas = 0;
  let ultimoId = '';
  for (;;) {
    const ids: string[] = (await ds.query(IDS_DO_LOTE, [ultimoId, lote])).map(
      (r: { id: string }) => r.id,
    );
    if (ids.length === 0) break;
    const r = await ds.query(COPIA, [ids]);
    copiadas += Number(r.affectedRows ?? 0);
    ultimoId = ids[ids.length - 1];
    log(`  lote: ${ids.length} (total copiadas: ${copiadas})`);
  }

  const pendentesDepois = await contar(ds, PENDENTES);
  log(`copiadas: ${copiadas} · ainda sem os dados: ${pendentesDepois}`);
  return { pendentesAntes, semUsuario, copiadas, pendentesDepois };
}

async function main() {
  const aplicar = process.argv.includes('--apply');
  const arg = process.argv.find((a) => a.startsWith('--lote='));
  const lote = arg ? Number(arg.split('=')[1]) : LOTE_PADRAO;
  if (!Number.isInteger(lote) || lote <= 0) {
    throw new Error(`--lote inválido: ${arg}`);
  }

  const ds = new DataSource({
    type: 'mysql',
    host: process.env.MY_HOST,
    port: Number(process.env.MY_PORT),
    username: process.env.MY_USER,
    password: process.env.MY_PASSWORD,
    database: process.env.MY_DB_NAME,
    entities: [],
    synchronize: false,
    timezone: 'Z',
  });
  await ds.initialize();

  try {
    console.log(`banco: ${process.env.MY_HOST} / ${process.env.MY_DB_NAME}`);
    await copiarDadosPessoais(ds, { aplicar, lote, log: console.log });
    if (!aplicar) {
      console.log('dry-run: nada gravado. Rode com --apply para gravar.');
    }
  } finally {
    await ds.destroy();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
