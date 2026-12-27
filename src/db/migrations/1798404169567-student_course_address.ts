import { MigrationInterface, QueryRunner } from 'typeorm';

export class StudentCourseAddress1798404169567 implements MigrationInterface {
  name = 'StudentCourseAddress1798404169567';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE \`student_course\` ADD \`street\` varchar(255) NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`student_course\` ADD \`number\` int NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`student_course\` ADD \`complement\` varchar(255) NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`student_course\` ADD \`neighborhood\` varchar(255) NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`student_course\` ADD \`postal_code\` varchar(255) NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`student_course\` ADD \`city\` varchar(255) NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`student_course\` ADD \`state\` varchar(255) NULL`,
    );
    // tickets/073 04: as matrículas que já existem recebem o endereço que hoje
    // está na conta, para o cursinho não ver o endereço sumir no deploy.
    await queryRunner.query(
      `UPDATE \`student_course\` sc JOIN \`users\` u ON u.id = sc.user_id SET sc.street = u.street, sc.number = u.number, sc.complement = u.complement, sc.neighborhood = u.neighborhood, sc.postal_code = u.postalCode, sc.city = u.city, sc.state = u.state`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE \`student_course\` DROP COLUMN \`state\``,
    );
    await queryRunner.query(
      `ALTER TABLE \`student_course\` DROP COLUMN \`city\``,
    );
    await queryRunner.query(
      `ALTER TABLE \`student_course\` DROP COLUMN \`postal_code\``,
    );
    await queryRunner.query(
      `ALTER TABLE \`student_course\` DROP COLUMN \`neighborhood\``,
    );
    await queryRunner.query(
      `ALTER TABLE \`student_course\` DROP COLUMN \`complement\``,
    );
    await queryRunner.query(
      `ALTER TABLE \`student_course\` DROP COLUMN \`number\``,
    );
    await queryRunner.query(
      `ALTER TABLE \`student_course\` DROP COLUMN \`street\``,
    );
  }
}
