import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * tickets/085 05: o número de matrícula passa de texto para número.
 *
 * ⚠️ SQL escrito à mão: ao mudar o tipo, o `migration:generate` escreve
 * DROP COLUMN + ADD COLUMN, o que apagaria todos os números. `MODIFY COLUMN`
 * converte os valores no lugar e preserva o índice único.
 */
export class EnrollmentNumberAsInteger1798666462670
  implements MigrationInterface
{
  name = 'EnrollmentNumberAsInteger1798666462670';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Sem o modo estrito, o banco trocaria um código inválido por 0 em silêncio.
    const [{ total }] = await queryRunner.query(
      `SELECT COUNT(*) AS total FROM \`student_course\` WHERE \`cod_enrolled\` IS NOT NULL AND \`cod_enrolled\` NOT REGEXP '^[0-9]{8}$'`,
    );
    if (Number(total) > 0) {
      throw new Error(
        `${total} matrícula(s) com cod_enrolled fora do formato de 8 dígitos: corrigir antes de converter a coluna.`,
      );
    }
    await queryRunner.query(
      `ALTER TABLE \`student_course\` MODIFY COLUMN \`cod_enrolled\` int UNSIGNED NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE \`student_course\` MODIFY COLUMN \`cod_enrolled\` varchar(255) NULL`,
    );
  }
}
