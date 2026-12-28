import { MigrationInterface, QueryRunner } from 'typeorm';

export class UserNicknameRequired1798476112162 implements MigrationInterface {
  name = 'UserNicknameRequired1798476112162';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // tickets/073 05c: quem ficou sem apelido recebe o do nome (a regra do 05a);
    // conta sem nome nenhum vira 'Usuário', e a pessoa troca no Meu perfil.
    await queryRunner.query(
      `UPDATE \`users\` SET \`nickname\` = COALESCE(NULLIF(TRIM(LEFT(COALESCE(NULLIF(IF(\`useSocialName\` = 1, TRIM(\`socialName\`), ''), ''), TRIM(\`firstName\`)), 30)), ''), 'Usuário') WHERE \`nickname\` IS NULL OR TRIM(\`nickname\`) = ''`,
    );
    await queryRunner.query(
      `ALTER TABLE \`users\` CHANGE \`nickname\` \`nickname\` varchar(30) NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE \`users\` CHANGE \`nickname\` \`nickname\` varchar(30) NULL`,
    );
  }
}
