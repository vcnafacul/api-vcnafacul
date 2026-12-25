import 'dotenv/config';
import { DataSource } from 'typeorm';

/**
 * tickets/074, card 01 — copia nome, sobrenome, nome social, `useSocialName` e
 * telefone do usuário (`users`) para os colaboradores (`collaborators`) que
 * ainda não têm esses dados. Inclui inativos e ex-membros (`deleted_at`): o
 * nome deles aparece em chamadas antigas.
 *
 * Por quê: o colaborador passa a ter os próprios dados, para a conta poder
 * ficar só com apelido, e-mail e senha (tickets/073). O card 05 só liga o NOT
 * NULL, e o 06 só troca as leituras, depois de este script rodar em todos os
 * ambientes.
 *
 * Em lotes (keyset por `id`), com o UPDATE ... JOIN no banco. Idempotente: só
 * toca colaborador com `first_name` nulo. Pode parar e rodar de novo.
 *
 * Uso (o env do ambiente escolhido, nunca o `.env` por engano):
 *   npx dotenv -e <arquivo-env> -- yarn colaborador:copiar-dados-pessoais              # dry-run: só conta
 *   npx dotenv -e <arquivo-env> -- yarn colaborador:copiar-dados-pessoais --apply      # grava
 *   ... --apply --lote=200                                                             # lote menor (padrão 500)
 *
 * Config: MY_HOST, MY_PORT, MY_USER, MY_PASSWORD, MY_DB_NAME.
 */

const LOTE_PADRAO = 500;

export interface ResultadoCopia {
  pendentesAntes: number;
  semUsuario: number;
  /** Conta com nome, sobrenome ou telefone vazio: passaria no NOT NULL. */
  comDadoVazio: number;
  copiados: number;
  pendentesDepois: number;
}

const PENDENTES = `SELECT COUNT(*) AS n FROM collaborators c WHERE c.first_name IS NULL`;

// Sem usuário não há de onde copiar: fica nulo e aparece no relatório (o 05
// não liga o NOT NULL enquanto houver algum).
const SEM_USUARIO = `SELECT COUNT(*) AS n FROM collaborators c
  LEFT JOIN users u ON u.id = c.user_id
  WHERE c.first_name IS NULL AND u.id IS NULL`;

// Olha a origem de todos, copiados ou não: o número não muda entre rodadas.
const COM_DADO_VAZIO = `SELECT COUNT(*) AS n FROM collaborators c
  JOIN users u ON u.id = c.user_id
  WHERE TRIM(COALESCE(c.first_name, u.firstName)) = ''
     OR TRIM(COALESCE(c.last_name, u.lastName)) = ''
     OR TRIM(COALESCE(c.phone, u.phone)) = ''`;

const IDS_DO_LOTE = `SELECT c.id FROM collaborators c
  JOIN users u ON u.id = c.user_id
  WHERE c.first_name IS NULL AND c.id > ?
  ORDER BY c.id
  LIMIT ?`;

// Mesma regra de `dadosPessoaisDoUsuario`: nome social vazio vira nulo e
// desliga o `use_social_name`.
const COPIA = `UPDATE collaborators c
  JOIN users u ON u.id = c.user_id
  SET c.first_name = u.firstName,
      c.last_name = u.lastName,
      c.social_name = NULLIF(TRIM(u.socialName), ''),
      c.use_social_name = IF(u.useSocialName = 1 AND TRIM(COALESCE(u.socialName, '')) <> '', 1, 0),
      c.phone = u.phone
  WHERE c.id IN (?) AND c.first_name IS NULL`;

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
  const comDadoVazio = await contar(ds, COM_DADO_VAZIO);
  log(
    `colaboradores sem os dados: ${pendentesAntes} (sem usuário: ${semUsuario})`,
  );
  log(`com nome, sobrenome ou telefone vazio: ${comDadoVazio}`);

  if (!aplicar) {
    return {
      pendentesAntes,
      semUsuario,
      comDadoVazio,
      copiados: 0,
      pendentesDepois: pendentesAntes,
    };
  }

  let copiados = 0;
  let ultimoId = '';
  for (;;) {
    const ids: string[] = (await ds.query(IDS_DO_LOTE, [ultimoId, lote])).map(
      (r: { id: string }) => r.id,
    );
    if (ids.length === 0) break;
    const r = await ds.query(COPIA, [ids]);
    copiados += Number(r.affectedRows ?? 0);
    ultimoId = ids[ids.length - 1];
    log(`  lote: ${ids.length} (total copiados: ${copiados})`);
  }

  const pendentesDepois = await contar(ds, PENDENTES);
  log(`copiados: ${copiados} · ainda sem os dados: ${pendentesDepois}`);
  return {
    pendentesAntes,
    semUsuario,
    comDadoVazio,
    copiados,
    pendentesDepois,
  };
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
