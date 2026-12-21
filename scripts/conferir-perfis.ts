import 'dotenv/config';
import { DataSource } from 'typeorm';
import { Permissions } from '../src/modules/role/permissions/permissions';

/**
 * tickets/066, card 04 — confere a fase 1: o perfil da coluna antiga
 * (`users.roleId`) tem de ser exatamente a linha da `users_roles`, e as
 * permissões pelas duas têm de ser iguais. Esperado: **0 diferenças**.
 *
 * Por quê: a migration de cópia (01a) roda uma vez. Se a fase 1 for revertida
 * e subir de novo, ou o código antigo gravar só a coluna durante um deploy,
 * a tabela fica defasada — e desde o 02a as permissões saem dela.
 *
 * Modos (nada é gravado sem `--apply`):
 *   (padrão)        só confere e lista as diferenças
 *   --corrigir      refaz `users_roles` ← `users.roleId` só para quem divergiu;
 *                   recusa se alguém já tiver 2+ perfis (fase 2: a coluna deixa
 *                   de ser a verdade)
 *   --corrigir-d4   quem tem perfil de um cursinho sem ser colaborador dele
 *                   (ativo ou inativo; ex-membro entra) passa a aluno (decisão
 *                   A6); imprime cada um ANTES de gravar, com o que tinha;
 *                   também recusa se alguém tiver 2+ perfis
 *
 * Uso (o env do ambiente escolhido, nunca o `.env` por engano):
 *   npx dotenv -e <arquivo-env> -- yarn perfis:conferir
 *   npx dotenv -e <arquivo-env> -- yarn perfis:conferir --corrigir            # dry-run
 *   npx dotenv -e <arquivo-env> -- yarn perfis:conferir --corrigir --apply    # grava
 *   npx dotenv -e <arquivo-env> -- yarn perfis:conferir --corrigir-d4 --apply \
 *     | tee perfis-d4-<ambiente>-<data>.log   # ⚠️ guardar: é o que permite desfazer
 *
 * Em lotes (keyset por `users.id`): a memória fica no tamanho do lote.
 * Config: MY_HOST, MY_PORT, MY_USER, MY_PASSWORD, MY_DB_NAME.
 */

const LOTE = 1000;

/** Colunas de permissão da tabela `roles` (o valor do enum é o nome da coluna). */
const COLUNAS_DE_PERMISSAO = Object.values(Permissions) as string[];

export interface Divergencia {
  userId: string;
  /** `users.roleId` (null = sem perfil na coluna). */
  coluna: string | null;
  /** As linhas da `users_roles`, em ordem. */
  tabela: string[];
  /** As permissões pela coluna e pela tabela são diferentes? */
  permissoesDiferentes: boolean;
}

export interface Conferencia {
  usuarios: number;
  divergencias: Divergencia[];
  /** Quantos usuários têm 2+ linhas na `users_roles`. */
  comVariosPerfis: number;
}

type Permissoes = Map<string, Set<string>>;

async function permissoesDosPerfis(ds: DataSource): Promise<Permissoes> {
  const linhas: Record<string, unknown>[] = await ds.query(
    'SELECT * FROM roles',
  );
  return new Map(
    linhas.map((r) => [
      r.id as string,
      new Set(COLUNAS_DE_PERMISSAO.filter((c) => Number(r[c]) === 1)),
    ]),
  );
}

const uniao = (ids: string[], perms: Permissoes) => {
  const s = new Set<string>();
  ids.forEach((id) => perms.get(id)?.forEach((p) => s.add(p)));
  return [...s].sort().join(',');
};

/**
 * `userIds` restringe a conferência (testes, ou conferir só alguns); sem ele,
 * a base inteira.
 */
export async function conferirPerfis(
  ds: DataSource,
  {
    userIds,
    tamanhoDoLote = LOTE,
  }: { userIds?: string[]; tamanhoDoLote?: number } = {},
): Promise<Conferencia> {
  if (userIds && userIds.length === 0) {
    return { usuarios: 0, divergencias: [], comVariosPerfis: 0 };
  }
  const perms = await permissoesDosPerfis(ds);
  const divergencias: Divergencia[] = [];
  let usuarios = 0;
  let comVariosPerfis = 0;
  let ultimoId = '';
  for (;;) {
    const lote: { id: string; roleId: string | null; tabela: string | null }[] =
      await ds.query(
        `SELECT u.id, u.roleId,
                (SELECT GROUP_CONCAT(ur.role_id ORDER BY ur.role_id)
                   FROM users_roles ur WHERE ur.user_id = u.id) AS tabela
           FROM users u
          WHERE u.id > ? ${userIds ? 'AND u.id IN (?)' : ''}
          ORDER BY u.id
          LIMIT ?`,
        userIds
          ? [ultimoId, userIds, tamanhoDoLote]
          : [ultimoId, tamanhoDoLote],
      );
    if (lote.length === 0) break;
    for (const u of lote) {
      usuarios++;
      const tabela = u.tabela ? u.tabela.split(',') : [];
      if (tabela.length > 1) comVariosPerfis++;
      const coluna = u.roleId ? [u.roleId] : [];
      const iguais =
        tabela.length === coluna.length &&
        tabela.every((t, i) => t === coluna[i]);
      if (!iguais) {
        divergencias.push({
          userId: u.id,
          coluna: u.roleId,
          tabela,
          permissoesDiferentes: uniao(coluna, perms) !== uniao(tabela, perms),
        });
      }
    }
    ultimoId = lote[lote.length - 1].id;
  }
  return { usuarios, divergencias, comVariosPerfis };
}

/**
 * Refaz a `users_roles` a partir da coluna, só para quem divergiu. Recusa se
 * alguém tiver 2+ perfis: aí a coluna é só o principal e copiar apagaria o
 * resto.
 */
export async function corrigirPerfis(
  ds: DataSource,
  { aplicar, userIds }: { aplicar: boolean; userIds?: string[] },
): Promise<{ corrigidos: string[] }> {
  const { divergencias, comVariosPerfis } = await conferirPerfis(ds, {
    userIds,
  });
  if (comVariosPerfis > 0) {
    throw new Error(
      `${comVariosPerfis} usuário(s) com 2+ perfis: --corrigir só vale na fase 1 (1 perfil por pessoa).`,
    );
  }
  if (!aplicar) return { corrigidos: divergencias.map((d) => d.userId) };
  for (const d of divergencias) {
    // ⚠️ Relê a coluna na transação (travando a linha): a api pode ter trocado
    // o perfil depois da varredura, e o que vale é o de agora.
    await ds.transaction(async (m) => {
      await m.query('SELECT id FROM users WHERE id = ? FOR UPDATE', [d.userId]);
      // ⚠️ Só apaga se houver linha: DELETE vazio trava o intervalo do índice
      // e pode dar deadlock com a api (mesmo cuidado do gravarPerfis).
      const [temLinha] = await m.query(
        'SELECT 1 AS existe FROM users_roles WHERE user_id = ? LIMIT 1',
        [d.userId],
      );
      if (temLinha) {
        await m.query('DELETE FROM users_roles WHERE user_id = ?', [d.userId]);
      }
      await m.query(
        `INSERT INTO users_roles (user_id, role_id)
         SELECT id, roleId FROM users WHERE id = ? AND roleId IS NOT NULL`,
        [d.userId],
      );
    });
  }
  return { corrigidos: divergencias.map((d) => d.userId) };
}

export interface ForaDoCursinho {
  userId: string;
  roleId: string;
  perfil: string;
  cursinhoId: string;
  /** `users.roleId` antes da mudança (para desfazer). */
  coluna: string | null;
  /** Mudou depois da varredura (virou colaborador, ou a api trocou): não gravado. */
  pulado?: boolean;
}

/** Perfil de cursinho sem ser colaborador dele (ativo ou inativo). */
const FORA_DO_CURSINHO = `
  SELECT ur.user_id AS userId, r.id AS roleId, r.name AS perfil,
         r.partnerPrepCourseId AS cursinhoId, u.roleId AS coluna
    FROM users_roles ur
    JOIN roles r ON r.id = ur.role_id
    JOIN users u ON u.id = ur.user_id
   WHERE r.partnerPrepCourseId IS NOT NULL
     -- colaborador do cursinho (ativo ou inativo) não entra; ex-membro sim
     AND NOT EXISTS (
       SELECT 1 FROM collaborators c
        WHERE c.user_id = ur.user_id
          AND c.partner_prep_course_id = r.partnerPrepCourseId
          AND c.deleted_at IS NULL)`;

/**
 * Decisão A6 (D4): quem tem perfil de um cursinho sem ser colaborador dele
 * passa a aluno. Colaborador inativo não entra (já é aluno; o perfil antigo
 * está guardado em `role_before_inactive_id`); ex-membro (excluído) entra.
 *
 * ⚠️ Só na fase 1 (recusa se alguém tiver 2+ perfis): com um perfil por
 * pessoa, o de cursinho é o único, e trocar por aluno não apaga mais nada.
 * Cada caso vai para o `log` ANTES de gravar (id, perfil e coluna que tinha),
 * e é conferido de novo dentro da transação.
 */
export async function corrigirForaDoCursinho(
  ds: DataSource,
  {
    aplicar,
    userIds,
    log = () => undefined,
  }: {
    aplicar: boolean;
    userIds?: string[];
    log?: (caso: ForaDoCursinho) => void;
  },
): Promise<{ casos: ForaDoCursinho[] }> {
  if (userIds && userIds.length === 0) return { casos: [] };
  const { comVariosPerfis, divergencias } = await conferirPerfis(ds, {
    userIds,
  });
  if (comVariosPerfis > 0) {
    throw new Error(
      `${comVariosPerfis} usuário(s) com 2+ perfis: --corrigir-d4 só vale na fase 1 (1 perfil por pessoa).`,
    );
  }
  // Com coluna e tabela diferentes não dá para saber qual é o perfil de verdade
  // (código antigo grava só a coluna): acerte antes com o --corrigir.
  if (divergencias.length > 0) {
    throw new Error(
      `${divergencias.length} divergência(s) entre a coluna e a users_roles: rode --corrigir antes do --corrigir-d4.`,
    );
  }
  const casos: ForaDoCursinho[] = await ds.query(
    `${FORA_DO_CURSINHO} ${userIds ? 'AND ur.user_id IN (?)' : ''}
     ORDER BY ur.user_id`,
    userIds ? [userIds] : [],
  );
  if (!aplicar) {
    casos.forEach((c) => log(c));
    return { casos };
  }
  if (casos.length === 0) return { casos };

  const [aluno] = await ds.query(
    `SELECT id FROM roles WHERE name = 'aluno' LIMIT 1`,
  );
  if (!aluno) throw new Error('Perfil "aluno" não encontrado.');
  const gravados: ForaDoCursinho[] = [];
  for (const caso of casos) {
    log(caso); // antes de gravar: se cair no meio, o que já mudou está no log
    await ds.transaction(async (m) => {
      await m.query('SELECT id FROM users WHERE id = ? FOR UPDATE', [
        caso.userId,
      ]);
      // conferido de novo: pode ter virado colaborador depois da varredura
      const [ainda] = await m.query(
        `${FORA_DO_CURSINHO} AND ur.user_id = ? AND ur.role_id = ? AND u.roleId = ur.role_id`,
        [caso.userId, caso.roleId],
      );
      if (!ainda) {
        log({ ...caso, pulado: true });
        return;
      }
      // a mesma gravação do gravarPerfis (01b): coluna e tabela juntas
      await m.query('UPDATE users SET roleId = ? WHERE id = ?', [
        aluno.id,
        caso.userId,
      ]);
      await m.query('DELETE FROM users_roles WHERE user_id = ?', [caso.userId]);
      await m.query(
        'INSERT INTO users_roles (user_id, role_id) VALUES (?, ?)',
        [caso.userId, aluno.id],
      );
      gravados.push(caso);
    });
  }
  return { casos: gravados };
}

async function main() {
  const aplicar = process.argv.includes('--apply');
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
    if (process.argv.includes('--corrigir-d4')) {
      console.log('perfil de cursinho sem ser colaborador dele:');
      const { casos } = await corrigirForaDoCursinho(ds, {
        aplicar,
        log: (c) =>
          console.log(
            c.pulado
              ? `  ${c.userId}  PULADO (mudou depois da varredura; nada gravado)`
              : `  ${c.userId}  tinha "${c.perfil}" (${c.roleId}) do cursinho ${c.cursinhoId}; coluna=${c.coluna ?? '—'}`,
          ),
      });
      console.log(
        `total: ${casos.length}${aplicar ? ` gravado(s): ${casos.map((c) => c.userId).join(', ') || '—'}` : ''}`,
      );
      console.log(
        aplicar
          ? 'passados a aluno.'
          : 'dry-run: nada gravado (--apply grava).',
      );
      return;
    }
    if (process.argv.includes('--corrigir')) {
      const { corrigidos } = await corrigirPerfis(ds, { aplicar });
      console.log(`divergentes: ${corrigidos.length}`);
      corrigidos.forEach((id) => console.log(`  ${id}`));
      console.log(
        aplicar ? 'corrigidos.' : 'dry-run: nada gravado (--apply grava).',
      );
      return;
    }
    const r = await conferirPerfis(ds);
    console.log(
      `usuários: ${r.usuarios} · diferenças: ${r.divergencias.length} · com 2+ perfis: ${r.comVariosPerfis}`,
    );
    r.divergencias.forEach((d) =>
      console.log(
        `  ${d.userId}  coluna=${d.coluna ?? '—'}  tabela=[${d.tabela.join(', ')}]${d.permissoesDiferentes ? '  ⚠️ permissões diferentes' : ''}`,
      ),
    );
    if (r.divergencias.length) process.exitCode = 2;
  } finally {
    await ds.destroy();
  }
}

if (require.main === module) {
  main().catch((err) => {
    // recusa esperada (ex.: 2+ perfis no --corrigir) sai só com a mensagem
    console.error(err instanceof Error ? `erro: ${err.message}` : err);
    process.exit(1);
  });
}
