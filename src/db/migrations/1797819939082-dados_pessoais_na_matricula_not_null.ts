import { MigrationInterface, QueryRunner } from 'typeorm';

export class DadosPessoaisNaMatriculaNotNull1797819939082
  implements MigrationInterface
{
  name = 'DadosPessoaisNaMatriculaNotNull1797819939082';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE \`student_course\` CHANGE \`first_name\` \`first_name\` varchar(255) NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`student_course\` CHANGE \`last_name\` \`last_name\` varchar(255) NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`student_course\` CHANGE \`birthday\` \`birthday\` datetime NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE \`student_course\` CHANGE \`birthday\` \`birthday\` datetime NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`student_course\` CHANGE \`last_name\` \`last_name\` varchar(255) NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`student_course\` CHANGE \`first_name\` \`first_name\` varchar(255) NULL`,
    );
  }
}
