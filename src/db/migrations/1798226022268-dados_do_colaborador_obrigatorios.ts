import { MigrationInterface, QueryRunner } from 'typeorm';

export class DadosDoColaboradorObrigatorios1798226022268
  implements MigrationInterface
{
  name = 'DadosDoColaboradorObrigatorios1798226022268';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Fora do modo estrito o MariaDB trocaria o nulo por '' sem avisar. E
    // antes do 1º ALTER, porque DDL não volta atrás.
    const [{ n }] = await queryRunner.query(
      `SELECT COUNT(*) AS n FROM collaborators WHERE first_name IS NULL OR last_name IS NULL OR phone IS NULL`,
    );
    if (Number(n) > 0) {
      throw new Error(
        `${n} colaborador(es) sem nome, sobrenome ou telefone: rode antes o script colaborador:copiar-dados-pessoais --apply (tickets/074, card 05)`,
      );
    }
    await queryRunner.query(
      `ALTER TABLE \`collaborators\` CHANGE \`first_name\` \`first_name\` varchar(255) NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`collaborators\` CHANGE \`last_name\` \`last_name\` varchar(255) NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`collaborators\` CHANGE \`phone\` \`phone\` varchar(255) NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE \`collaborators\` CHANGE \`phone\` \`phone\` varchar(255) NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`collaborators\` CHANGE \`last_name\` \`last_name\` varchar(255) NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`collaborators\` CHANGE \`first_name\` \`first_name\` varchar(255) NULL`,
    );
  }
}
