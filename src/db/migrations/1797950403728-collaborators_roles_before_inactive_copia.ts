import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * tickets/066 07c: copia a função guardada (`role_before_inactive_id`) de cada
 * colaborador — inativos e ex-membros (soft delete) — para a
 * `collaborators_roles_before_inactive`.
 */
export class CollaboratorsRolesBeforeInactiveCopia1797950403728
  implements MigrationInterface
{
  name = 'CollaboratorsRolesBeforeInactiveCopia1797950403728';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `INSERT INTO \`collaborators_roles_before_inactive\` (\`collaborator_id\`, \`role_id\`)
       SELECT \`id\`, \`role_before_inactive_id\` FROM \`collaborators\`
       WHERE \`role_before_inactive_id\` IS NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM \`collaborators_roles_before_inactive\``,
    );
  }
}
