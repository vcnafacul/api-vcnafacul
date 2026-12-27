import { MigrationInterface, QueryRunner } from 'typeorm';

export class EssayStudentCourse1798388371245 implements MigrationInterface {
  name = 'EssayStudentCourse1798388371245';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // tickets/073 11: a redação ainda não era usada; as existentes não têm
    // matrícula conhecida e são apagadas (decisão do projeto). Temas ficam.
    await queryRunner.query(`DELETE FROM \`essay_reviews\``);
    await queryRunner.query(`DELETE FROM \`essay_ai_reviews\``); // tabela antiga, ainda com FK
    await queryRunner.query(`DELETE FROM \`essays\``);
    await queryRunner.query(
      `ALTER TABLE \`essays\` DROP FOREIGN KEY \`FK_329beda26f1d0bdbf02c37a686d\``,
    );
    await queryRunner.query(
      `DROP INDEX \`IDX_ffbc03f7b5a0cfd4926dd3b44d\` ON \`essays\``,
    );
    await queryRunner.query(
      `ALTER TABLE \`essays\` CHANGE \`user_id\` \`student_course_id\` varchar(255) NOT NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX \`IDX_e7c05cb86da7e9ecb901b7832c\` ON \`essays\` (\`student_course_id\`, \`theme_id\`)`,
    );
    await queryRunner.query(
      `ALTER TABLE \`essays\` ADD CONSTRAINT \`FK_05126b03537317732687cc5d933\` FOREIGN KEY (\`student_course_id\`) REFERENCES \`student_course\`(\`id\`) ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // a coluna volta a apontar para `users`: os valores não servem
    await queryRunner.query(`DELETE FROM \`essay_reviews\``);
    await queryRunner.query(`DELETE FROM \`essay_ai_reviews\``); // tabela antiga, ainda com FK
    await queryRunner.query(`DELETE FROM \`essays\``);
    await queryRunner.query(
      `ALTER TABLE \`essays\` DROP FOREIGN KEY \`FK_05126b03537317732687cc5d933\``,
    );
    await queryRunner.query(
      `DROP INDEX \`IDX_e7c05cb86da7e9ecb901b7832c\` ON \`essays\``,
    );
    await queryRunner.query(
      `ALTER TABLE \`essays\` CHANGE \`student_course_id\` \`user_id\` varchar(255) NOT NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX \`IDX_ffbc03f7b5a0cfd4926dd3b44d\` ON \`essays\` (\`user_id\`, \`theme_id\`)`,
    );
    await queryRunner.query(
      `ALTER TABLE \`essays\` ADD CONSTRAINT \`FK_329beda26f1d0bdbf02c37a686d\` FOREIGN KEY (\`user_id\`) REFERENCES \`users\`(\`id\`) ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
  }
}
