import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * tickets/066 07b: as funções do convite passam a ser N:N. `role_id` continua
 * (= a principal) até o card 09; a cópia está na migration seguinte. Convite
 * apagado leva as linhas; função em uso por convite não é apagada (NO ACTION).
 */
export class ConvitesColaboradorRoles1797909064524
  implements MigrationInterface
{
  name = 'ConvitesColaboradorRoles1797909064524';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE \`convites_colaborador_roles\` (\`convite_id\` varchar(36) NOT NULL, \`role_id\` varchar(36) NOT NULL, INDEX \`IDX_db9a72e3b2ebbd06e7bc4baa87\` (\`convite_id\`), INDEX \`IDX_21602576901a7a3f7cd398ae07\` (\`role_id\`), PRIMARY KEY (\`convite_id\`, \`role_id\`)) ENGINE=InnoDB`,
    );
    await queryRunner.query(
      `ALTER TABLE \`convites_colaborador_roles\` ADD CONSTRAINT \`FK_db9a72e3b2ebbd06e7bc4baa876\` FOREIGN KEY (\`convite_id\`) REFERENCES \`convites_colaborador\`(\`id\`) ON DELETE CASCADE ON UPDATE CASCADE`,
    );
    await queryRunner.query(
      `ALTER TABLE \`convites_colaborador_roles\` ADD CONSTRAINT \`FK_21602576901a7a3f7cd398ae07f\` FOREIGN KEY (\`role_id\`) REFERENCES \`roles\`(\`id\`) ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE \`convites_colaborador_roles\` DROP FOREIGN KEY \`FK_21602576901a7a3f7cd398ae07f\``,
    );
    await queryRunner.query(
      `ALTER TABLE \`convites_colaborador_roles\` DROP FOREIGN KEY \`FK_db9a72e3b2ebbd06e7bc4baa876\``,
    );
    await queryRunner.query(
      `DROP INDEX \`IDX_21602576901a7a3f7cd398ae07\` ON \`convites_colaborador_roles\``,
    );
    await queryRunner.query(
      `DROP INDEX \`IDX_db9a72e3b2ebbd06e7bc4baa87\` ON \`convites_colaborador_roles\``,
    );
    await queryRunner.query(`DROP TABLE \`convites_colaborador_roles\``);
  }
}
