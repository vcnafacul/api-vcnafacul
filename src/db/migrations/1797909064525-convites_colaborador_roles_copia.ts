import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * tickets/066 07b: copia a função única (`convites_colaborador.role_id`) de cada
 * convite para a `convites_colaborador_roles`. Inclui aceitos, cancelados e
 * expirados: é o histórico de com quais funções a pessoa foi convidada.
 */
export class ConvitesColaboradorRolesCopia1797909064525
  implements MigrationInterface
{
  name = 'ConvitesColaboradorRolesCopia1797909064525';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `INSERT INTO \`convites_colaborador_roles\` (\`convite_id\`, \`role_id\`)
       SELECT \`id\`, \`role_id\` FROM \`convites_colaborador\` WHERE \`role_id\` IS NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DELETE FROM \`convites_colaborador_roles\``);
  }
}
