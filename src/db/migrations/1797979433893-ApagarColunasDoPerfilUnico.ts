import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * tickets/066 09c2: apaga as colunas do perfil único — `users.roleId`,
 * `convites_colaborador.role_id` e `collaborators.role_before_inactive_id`. As
 * listas (`users_roles`, `convites_colaborador_roles`,
 * `collaborators_roles_before_inactive`) são a única fonte desde o 09c1, que
 * já tirou as FKs, deixou as colunas fora dos SELECTs e reconciliou as listas.
 *
 * Gerada pelo `migration:generate`. ⚠️ Duas mudanças à mão:
 * - sai a troca de `collaborators.deleted_at` para `timestamp(6)`, diferença
 *   antiga que o generate propõe também na develop sem este card;
 * - o `down` recria as colunas **preenchidas** com o principal de cada lista
 *   (menor nome, desempate por id — a regra do `perfilPrincipal`) e só então
 *   põe o `NOT NULL` do convite. A ordem por nome é a do banco, não a do
 *   `localeCompare('pt-BR')`: a volta é uma cópia aproximada. As FKs não
 *   voltam aqui (o `down` do 09c1 as devolve).
 *
 * ⚠️ Deploy: a 1.20.0 no ar não lê as colunas (select: false), mas ainda as
 * grava; entre o DROP e a troca da imagem, criar/trocar convite, trocar perfil
 * e inativar/reativar/excluir dão erro (segundos; nada fica pela metade — a
 * transação volta). Rollback: `migration:revert` com a imagem nova antes de
 * voltar para a 1.20.0.
 */
export class ApagarColunasDoPerfilUnico1797979433893
  implements MigrationInterface
{
  name = 'ApagarColunasDoPerfilUnico1797979433893';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE \`convites_colaborador\` DROP COLUMN \`role_id\``,
    );
    await queryRunner.query(
      `ALTER TABLE \`collaborators\` DROP COLUMN \`role_before_inactive_id\``,
    );
    await queryRunner.query(`ALTER TABLE \`users\` DROP COLUMN \`roleId\``);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE \`users\` ADD \`roleId\` varchar(36) NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`collaborators\` ADD \`role_before_inactive_id\` varchar(36) NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`convites_colaborador\` ADD \`role_id\` varchar(255) NULL`,
    );
    await queryRunner.query(
      `UPDATE \`users\` u SET u.\`roleId\` = (SELECT ur.role_id FROM users_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id ORDER BY r.name, r.id LIMIT 1)`,
    );
    await queryRunner.query(
      `UPDATE \`collaborators\` c SET c.\`role_before_inactive_id\` = (SELECT cr.role_id FROM collaborators_roles_before_inactive cr JOIN roles r ON r.id = cr.role_id WHERE cr.collaborator_id = c.id ORDER BY r.name, r.id LIMIT 1)`,
    );
    await queryRunner.query(
      `UPDATE \`convites_colaborador\` cv SET cv.\`role_id\` = (SELECT cr.role_id FROM convites_colaborador_roles cr JOIN roles r ON r.id = cr.role_id WHERE cr.convite_id = cv.id ORDER BY r.name, r.id LIMIT 1)`,
    );
    await queryRunner.query(
      `ALTER TABLE \`convites_colaborador\` MODIFY \`role_id\` varchar(255) NOT NULL`,
    );
  }
}
