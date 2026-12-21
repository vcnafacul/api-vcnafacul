import { MigrationInterface, QueryRunner } from 'typeorm';

export class DadosPessoaisNaMatriculaNotNull1797819939082
  implements MigrationInterface
{
  name = 'DadosPessoaisNaMatriculaNotNull1797819939082';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // tickets/068 03b: só depois do script `matricula:copiar-dados-pessoais
    // --apply`. Sem STRICT_TRANS_TABLES o MariaDB trocaria o NULL por '' e data
    // zero em silêncio — melhor o deploy parar com o motivo.
    const [{ n }] = await queryRunner.query(
      `SELECT COUNT(*) AS n FROM \`student_course\`
        WHERE \`first_name\` IS NULL OR \`last_name\` IS NULL OR \`birthday\` IS NULL`,
    );
    if (Number(n) > 0) {
      throw new Error(
        `${n} matrícula(s) sem nome ou nascimento: rode "yarn matricula:copiar-dados-pessoais --apply" antes desta migration`,
      );
    }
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
