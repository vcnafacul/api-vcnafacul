import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * tickets/066 01a: copia o perfil único (`users.roleId`) para a `users_roles`.
 * Inclui usuários com soft delete (têm `roleId`). Roda no servidor do banco,
 * sem trazer linhas para a api.
 */
export class UsersRolesCopia1797867812790 implements MigrationInterface {
  name = 'UsersRolesCopia1797867812790';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `INSERT INTO \`users_roles\` (\`user_id\`, \`role_id\`)
       SELECT \`id\`, \`roleId\` FROM \`users\` WHERE \`roleId\` IS NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DELETE FROM \`users_roles\``);
  }
}
