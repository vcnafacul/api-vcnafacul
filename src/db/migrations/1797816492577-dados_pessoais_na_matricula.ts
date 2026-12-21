import { MigrationInterface, QueryRunner } from 'typeorm';

export class DadosPessoaisNaMatricula1797816492577
  implements MigrationInterface
{
  name = 'DadosPessoaisNaMatricula1797816492577';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE \`student_course\` ADD \`first_name\` varchar(255) NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`student_course\` ADD \`last_name\` varchar(255) NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`student_course\` ADD \`birthday\` datetime NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`student_course\` ADD \`social_name\` varchar(255) NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`student_course\` ADD \`use_social_name\` tinyint NOT NULL DEFAULT 0`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE \`student_course\` DROP COLUMN \`use_social_name\``,
    );
    await queryRunner.query(
      `ALTER TABLE \`student_course\` DROP COLUMN \`social_name\``,
    );
    await queryRunner.query(
      `ALTER TABLE \`student_course\` DROP COLUMN \`birthday\``,
    );
    await queryRunner.query(
      `ALTER TABLE \`student_course\` DROP COLUMN \`last_name\``,
    );
    await queryRunner.query(
      `ALTER TABLE \`student_course\` DROP COLUMN \`first_name\``,
    );
  }
}
