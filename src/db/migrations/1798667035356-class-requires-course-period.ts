import { MigrationInterface, QueryRunner } from 'typeorm';

/** tickets/085 06: toda turma tem período letivo (o número de matrícula depende dele). */
export class ClassRequiresCoursePeriod1798667035356
  implements MigrationInterface
{
  name = 'ClassRequiresCoursePeriod1798667035356';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Antes de tirar a chave estrangeira: DDL não volta atrás se falhar no meio.
    const [{ total }] = await queryRunner.query(
      `SELECT COUNT(*) AS total FROM \`classes\` WHERE \`course_period_id\` IS NULL`,
    );
    if (Number(total) > 0) {
      throw new Error(
        `${total} turma(s) sem período letivo: corrigir antes de tornar o campo obrigatório.`,
      );
    }
    await queryRunner.query(
      `ALTER TABLE \`classes\` DROP FOREIGN KEY \`FK_1ece3c10f50398a128115c007d6\``,
    );
    await queryRunner.query(
      `ALTER TABLE \`classes\` CHANGE \`course_period_id\` \`course_period_id\` varchar(36) NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`classes\` ADD CONSTRAINT \`FK_1ece3c10f50398a128115c007d6\` FOREIGN KEY (\`course_period_id\`) REFERENCES \`course_periods\`(\`id\`) ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE \`classes\` DROP FOREIGN KEY \`FK_1ece3c10f50398a128115c007d6\``,
    );
    await queryRunner.query(
      `ALTER TABLE \`classes\` CHANGE \`course_period_id\` \`course_period_id\` varchar(36) NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`classes\` ADD CONSTRAINT \`FK_1ece3c10f50398a128115c007d6\` FOREIGN KEY (\`course_period_id\`) REFERENCES \`course_periods\`(\`id\`) ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
  }
}
