import { MigrationInterface, QueryRunner } from 'typeorm';

export class UserMinimalSignup1798429891562 implements MigrationInterface {
  name = 'UserMinimalSignup1798429891562';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE \`users\` CHANGE \`firstName\` \`firstName\` varchar(255) NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`users\` CHANGE \`lastName\` \`lastName\` varchar(255) NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`users\` CHANGE \`phone\` \`phone\` varchar(255) NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`users\` CHANGE \`gender\` \`gender\` int NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`users\` CHANGE \`birthday\` \`birthday\` datetime NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`users\` CHANGE \`state\` \`state\` varchar(255) NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`users\` CHANGE \`city\` \`city\` varchar(255) NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // contas criadas depois do up não têm estes dados: sem preencher, o NOT NULL falha
    await queryRunner.query(
      `UPDATE \`users\` SET \`firstName\` = COALESCE(\`firstName\`, \`nickname\`, ''), \`lastName\` = COALESCE(\`lastName\`, ''), \`phone\` = COALESCE(\`phone\`, ''), \`gender\` = COALESCE(\`gender\`, 2), \`birthday\` = COALESCE(\`birthday\`, '1900-01-01'), \`state\` = COALESCE(\`state\`, ''), \`city\` = COALESCE(\`city\`, '')`,
    );
    await queryRunner.query(
      `ALTER TABLE \`users\` CHANGE \`city\` \`city\` varchar(255) NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`users\` CHANGE \`state\` \`state\` varchar(255) NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`users\` CHANGE \`birthday\` \`birthday\` datetime NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`users\` CHANGE \`gender\` \`gender\` int NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`users\` CHANGE \`phone\` \`phone\` varchar(255) NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`users\` CHANGE \`lastName\` \`lastName\` varchar(255) NOT NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`users\` CHANGE \`firstName\` \`firstName\` varchar(255) NOT NULL`,
    );
  }
}
