import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * tickets/066 09c1: a lista passa a ser a única leitura das funções do convite
 * e das guardadas do colaborador. Antes, até o 09b, o código caía na coluna
 * quando a lista não tinha a função dela (o que a api antiga podia ter gravado
 * só na coluna, na janela do deploy do 07b/07c ou num rollback). Esta
 * migration aplica essa mesma regra **nos dados**, uma vez, para a leitura
 * nova dar o mesmo resultado:
 * - convite cuja lista não tem a `role_id` → lista := [role_id];
 * - colaborador com `role_before_inactive_id` fora da lista → lista := [ela].
 * Os usuários não entram: desde o 02a as permissões vêm só da `users_roles` (e
 * o `conferir-perfis` deu 0 divergências em prod).
 *
 * Tira também as três FKs das colunas antigas, que ficam no banco (a imagem
 * anterior ainda as lê) e saem no 09c2.
 *
 * Gerada pelo `migration:generate` (as três FKs e os índices delas). ⚠️ À mão: a reconciliação
 * acima (SQL de dados) e sai a troca de `collaborators.deleted_at` para
 * `timestamp(6)`, diferença antiga que o generate propõe também na develop.
 * O `down` só devolve as FKs: a reconciliação não se desfaz (ela já é o que a
 * leitura antiga devolvia).
 */
export class PerfilUnicoSoNaLista1797975932891 implements MigrationInterface {
  name = 'PerfilUnicoSoNaLista1797975932891';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // convites: lista sem a role_id → só a role_id
    await queryRunner.query(
      `CREATE TEMPORARY TABLE _convites_divergentes AS
         SELECT cv.id, cv.role_id FROM convites_colaborador cv
          WHERE cv.role_id IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM convites_colaborador_roles cr
             WHERE cr.convite_id = cv.id AND cr.role_id = cv.role_id)`,
    );
    await queryRunner.query(
      `DELETE cr FROM convites_colaborador_roles cr
         JOIN _convites_divergentes d ON d.id = cr.convite_id`,
    );
    await queryRunner.query(
      `INSERT INTO convites_colaborador_roles (convite_id, role_id)
         SELECT id, role_id FROM _convites_divergentes`,
    );
    const [convites] = await queryRunner.query(
      'SELECT COUNT(*) AS n FROM _convites_divergentes',
    );
    await queryRunner.query('DROP TEMPORARY TABLE _convites_divergentes');

    // colaboradores: guardada na coluna e fora da lista → só a coluna
    await queryRunner.query(
      `CREATE TEMPORARY TABLE _guardadas_divergentes AS
         SELECT c.id, c.role_before_inactive_id AS role_id FROM collaborators c
          WHERE c.role_before_inactive_id IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM collaborators_roles_before_inactive cr
             WHERE cr.collaborator_id = c.id
               AND cr.role_id = c.role_before_inactive_id)`,
    );
    await queryRunner.query(
      `DELETE cr FROM collaborators_roles_before_inactive cr
         JOIN _guardadas_divergentes d ON d.id = cr.collaborator_id`,
    );
    await queryRunner.query(
      `INSERT INTO collaborators_roles_before_inactive (collaborator_id, role_id)
         SELECT id, role_id FROM _guardadas_divergentes`,
    );
    const [guardadas] = await queryRunner.query(
      'SELECT COUNT(*) AS n FROM _guardadas_divergentes',
    );
    await queryRunner.query('DROP TEMPORARY TABLE _guardadas_divergentes');
    console.log(
      `[066/09c1] listas reconciliadas: ${Number(convites.n)} convite(s), ${Number(guardadas.n)} colaborador(es)`,
    );

    await queryRunner.query(
      `ALTER TABLE \`convites_colaborador\` DROP FOREIGN KEY \`FK_dcbd551648333509b9a6537df16\``,
    );
    await queryRunner.query(
      `ALTER TABLE \`collaborators\` DROP FOREIGN KEY \`FK_f8b4c8849388bc3e385ceae8ae2\``,
    );
    await queryRunner.query(
      `ALTER TABLE \`users\` DROP FOREIGN KEY \`FK_368e146b785b574f42ae9e53d5e\``,
    ); // o MySQL/MariaDB mantém o índice que a FK criou; o generate pede para tirar
    await queryRunner.query(
      `DROP INDEX \`FK_dcbd551648333509b9a6537df16\` ON \`convites_colaborador\``,
    );
    await queryRunner.query(
      `DROP INDEX \`FK_f8b4c8849388bc3e385ceae8ae2\` ON \`collaborators\``,
    );
    await queryRunner.query(
      `DROP INDEX \`FK_368e146b785b574f42ae9e53d5e\` ON \`users\``,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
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
