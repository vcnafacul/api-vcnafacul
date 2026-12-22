import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * tickets/066 09c: apaga as colunas do perfil único — `users.roleId`,
 * `convites_colaborador.role_id` e `collaborators.role_before_inactive_id`. As
 * listas (`users_roles`, `convites_colaborador_roles`,
 * `collaborators_roles_before_inactive`) são a única fonte desde o 07a–07c.
 *
 * Gerada pelo `migration:generate`. ⚠️ Duas mudanças à mão:
 * - sai a troca de `collaborators.deleted_at` para `timestamp(6)`, que o
 *   generate também propõe na develop sem este card (diferença antiga);
 * - o `down` recria as colunas **preenchidas** com o principal de cada lista
 *   (menor nome, desempate por id — a regra do `perfilPrincipal`), e só põe o
 *   `NOT NULL` do convite e as FKs depois de preencher. A ordem por nome é a do
 *   banco, não a do `localeCompare('pt-BR')`: a volta é uma cópia aproximada.
 */
export class ApagarColunasDoPerfilUnico1797972122762
  implements MigrationInterface
{
  name = 'ApagarColunasDoPerfilUnico1797972122762';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE \`convites_colaborador\` DROP FOREIGN KEY \`FK_dcbd551648333509b9a6537df16\``,
    );
    await queryRunner.query(
      `ALTER TABLE \`collaborators\` DROP FOREIGN KEY \`FK_f8b4c8849388bc3e385ceae8ae2\``,
    );
    await queryRunner.query(
      `ALTER TABLE \`users\` DROP FOREIGN KEY \`FK_368e146b785b574f42ae9e53d5e\``,
    );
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
    await queryRunner.query(
      `ALTER TABLE \`users\` ADD CONSTRAINT \`FK_368e146b785b574f42ae9e53d5e\` FOREIGN KEY (\`roleId\`) REFERENCES \`roles\`(\`id\`) ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE \`collaborators\` ADD CONSTRAINT \`FK_f8b4c8849388bc3e385ceae8ae2\` FOREIGN KEY (\`role_before_inactive_id\`) REFERENCES \`roles\`(\`id\`) ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE \`convites_colaborador\` ADD CONSTRAINT \`FK_dcbd551648333509b9a6537df16\` FOREIGN KEY (\`role_id\`) REFERENCES \`roles\`(\`id\`) ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
  }
}
