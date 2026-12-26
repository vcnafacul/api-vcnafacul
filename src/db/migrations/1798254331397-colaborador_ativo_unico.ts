import { MigrationInterface, QueryRunner } from 'typeorm';

const EXPRESSAO_NOVA =
  'IF(`deleted_at` IS NULL AND `actived` = 1, `user_id`, NULL)';
const EXPRESSAO_ANTIGA = 'IF(`deleted_at` IS NULL, `user_id`, NULL)';

/**
 * tickets/077 02: o índice único passa a contar só o colaborador **ativo** —
 * quem está inativo num cursinho pode ser colaborador de outro.
 *
 * Gerada pelo `migration:generate` e ajustada: sem `NULL` depois do `STORED`
 * (MariaDB), sem o nome do banco fixo, sem o índice repetido que o gerador
 * criaria na mesma coluna e sem a mudança em `deleted_at`.
 */
export class ColaboradorAtivoUnico1798254331397 implements MigrationInterface {
  name = 'ColaboradorAtivoUnico1798254331397';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX \`UQ_collaborator_nao_excluido_por_usuario\` ON \`collaborators\``,
    );
    await trocarExpressao(queryRunner, EXPRESSAO_NOVA);
    await queryRunner.query(
      `CREATE UNIQUE INDEX \`UQ_collaborator_active_user\` ON \`collaborators\` (\`active_user_id\`)`,
    );
  }

  /**
   * ⚠️ Não reverte se alguém já tiver dois vínculos não excluídos (inativo num
   * cursinho e ativo em outro): o índice antigo não os aceita. Confere antes de
   * qualquer DDL, porque no MySQL cada DDL já commita e falhar no meio deixaria
   * a tabela sem índice.
   */
  public async down(queryRunner: QueryRunner): Promise<void> {
    const duplicados = await queryRunner.query(
      `SELECT user_id FROM \`collaborators\` WHERE deleted_at IS NULL GROUP BY user_id HAVING COUNT(*) > 1 LIMIT 1`,
    );
    if (duplicados.length > 0) {
      throw new Error(
        'Há usuário com mais de um vínculo não excluído (inativo num cursinho e ativo em outro): exclua os inativos antes de reverter.',
      );
    }
    await queryRunner.query(
      `DROP INDEX \`UQ_collaborator_active_user\` ON \`collaborators\``,
    );
    await trocarExpressao(queryRunner, EXPRESSAO_ANTIGA);
    await queryRunner.query(
      `CREATE UNIQUE INDEX \`UQ_collaborator_nao_excluido_por_usuario\` ON \`collaborators\` (\`active_user_id\`)`,
    );
  }
}

async function trocarExpressao(
  queryRunner: QueryRunner,
  expressao: string,
): Promise<void> {
  await queryRunner.query(
    `ALTER TABLE \`collaborators\` CHANGE \`active_user_id\` \`active_user_id\` varchar(36) AS (${expressao}) STORED`,
  );
  await queryRunner.query(
    `UPDATE \`typeorm_metadata\` SET \`value\` = ? WHERE \`type\` = ? AND \`name\` = ? AND \`schema\` = ? AND \`table\` = ?`,
    [
      expressao,
      'GENERATED_COLUMN',
      'active_user_id',
      await queryRunner.getCurrentDatabase(),
      'collaborators',
    ],
  );
}
