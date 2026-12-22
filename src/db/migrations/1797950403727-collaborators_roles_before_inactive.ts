import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * tickets/066 07c: as funções guardadas ao inativar/excluir passam a ser N:N.
 * `role_before_inactive_id` continua (= a principal) até o card 09; a cópia
 * está na migration seguinte. Colaborador ou função apagados levam as linhas.
 */
export class CollaboratorsRolesBeforeInactive1797950403727
  implements MigrationInterface
{
  name = 'CollaboratorsRolesBeforeInactive1797950403727';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE \`collaborators_roles_before_inactive\` (\`collaborator_id\` varchar(36) NOT NULL, \`role_id\` varchar(36) NOT NULL, INDEX \`IDX_c0ceb762e2fa215fc1ce1cf327\` (\`collaborator_id\`), INDEX \`IDX_aa33c9544f2f4f3721b08d7871\` (\`role_id\`), PRIMARY KEY (\`collaborator_id\`, \`role_id\`)) ENGINE=InnoDB`,
    );
    await queryRunner.query(
      `ALTER TABLE \`collaborators_roles_before_inactive\` ADD CONSTRAINT \`FK_c0ceb762e2fa215fc1ce1cf3270\` FOREIGN KEY (\`collaborator_id\`) REFERENCES \`collaborators\`(\`id\`) ON DELETE CASCADE ON UPDATE CASCADE`,
    );
    await queryRunner.query(
      `ALTER TABLE \`collaborators_roles_before_inactive\` ADD CONSTRAINT \`FK_aa33c9544f2f4f3721b08d7871a\` FOREIGN KEY (\`role_id\`) REFERENCES \`roles\`(\`id\`) ON DELETE CASCADE ON UPDATE CASCADE`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE \`collaborators_roles_before_inactive\` DROP FOREIGN KEY \`FK_aa33c9544f2f4f3721b08d7871a\``,
    );
    await queryRunner.query(
      `ALTER TABLE \`collaborators_roles_before_inactive\` DROP FOREIGN KEY \`FK_c0ceb762e2fa215fc1ce1cf3270\``,
    );
    await queryRunner.query(
      `DROP INDEX \`IDX_aa33c9544f2f4f3721b08d7871\` ON \`collaborators_roles_before_inactive\``,
    );
    await queryRunner.query(
      `DROP INDEX \`IDX_c0ceb762e2fa215fc1ce1cf327\` ON \`collaborators_roles_before_inactive\``,
    );
    await queryRunner.query(
      `DROP TABLE \`collaborators_roles_before_inactive\``,
    );
  }
}
