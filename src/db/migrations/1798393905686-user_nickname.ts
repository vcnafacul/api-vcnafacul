import { MigrationInterface, QueryRunner } from 'typeorm';

export class UserNickname1798393905686 implements MigrationInterface {
  name = 'UserNickname1798393905686';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE \`users\` ADD \`nickname\` varchar(30) NULL`,
    );
    // tickets/073 05a: nome social de quem usa, senão o primeiro nome. É a
    // mesma regra de `apelidoPadrao` (src/modules/user/nickname.ts).
    await queryRunner.query(
      `UPDATE \`users\` SET \`nickname\` = NULLIF(TRIM(LEFT(COALESCE(NULLIF(IF(\`useSocialName\` = 1, TRIM(\`socialName\`), ''), ''), TRIM(\`firstName\`)), 30)), '') WHERE \`nickname\` IS NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE \`users\` DROP COLUMN \`nickname\``);
  }
}
