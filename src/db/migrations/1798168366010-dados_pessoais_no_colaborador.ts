import { MigrationInterface, QueryRunner } from 'typeorm';

export class DadosPessoaisNoColaborador1798168366010
  implements MigrationInterface
{
  name = 'DadosPessoaisNoColaborador1798168366010';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE \`collaborators\` ADD \`first_name\` varchar(255) NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`collaborators\` ADD \`last_name\` varchar(255) NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`collaborators\` ADD \`social_name\` varchar(255) NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`collaborators\` ADD \`use_social_name\` tinyint NOT NULL DEFAULT 0`,
    );
    await queryRunner.query(
      `ALTER TABLE \`collaborators\` ADD \`phone\` varchar(255) NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE \`collaborators\` DROP COLUMN \`phone\``,
    );
    await queryRunner.query(
      `ALTER TABLE \`collaborators\` DROP COLUMN \`use_social_name\``,
    );
    await queryRunner.query(
      `ALTER TABLE \`collaborators\` DROP COLUMN \`social_name\``,
    );
    await queryRunner.query(
      `ALTER TABLE \`collaborators\` DROP COLUMN \`last_name\``,
    );
    await queryRunner.query(
      `ALTER TABLE \`collaborators\` DROP COLUMN \`first_name\``,
    );
  }
}
