import { MigrationInterface, QueryRunner } from 'typeorm';

/** Cópia do perfil `aluno` apagado, para o `down` recriá-lo igual (mesmo id). */
const COPIA = '_066_05b_perfil_aluno';

/**
 * tickets/066 05b: apaga o perfil `aluno`. Desde o 05a, sem perfil é aluno
 * (o `aluno` não tem nenhuma permissão — A1); quem ainda o tem fica sem perfil.
 * O `estudante` fica (A2: tem `visualizarMinhasInscricoes`).
 *
 * Recusa, sem mexer em nada, se o `aluno` for base de outro perfil ou se houver
 * convite apontando para ele: as duas FKs barrariam o DELETE no meio.
 *
 * O `down` recria o perfil a partir da cópia e devolve o `aluno` a **todo**
 * usuário sem nenhum perfil — inclusive quem ficou sem perfil por outro motivo
 * depois do 05a (é o que eram antes). `role_given_id`/`role_before_inactive_id`
 * zerados não voltam.
 *
 * ⚠️ Rollback: `migration:revert` **antes** de voltar a imagem. Se a api
 * antiga subir primeiro, o seed dela cria outro `aluno` (outro id); o `down`
 * junta esse no original (move as pessoas e apaga o recriado).
 */
export class ApagarPerfilAluno1797867812791 implements MigrationInterface {
  name = 'ApagarPerfilAluno1797867812791';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const alunos: { id: string }[] = await queryRunner.query(
      `SELECT \`id\` FROM \`roles\` WHERE \`name\` = 'aluno'`,
    );
    // banco novo (os seeds rodam depois) ou já apagado: nada a fazer
    if (alunos.length === 0) return;
    const ids = alunos.map((a) => a.id);

    const [base] = await queryRunner.query(
      `SELECT COUNT(*) AS \`n\` FROM \`roles\` WHERE \`roleBaseId\` IN (?)`,
      [ids],
    );
    if (Number(base.n) > 0) {
      throw new Error(
        `${base.n} perfil(is) têm o "aluno" como base: troque a base antes (066/05b).`,
      );
    }
    const [convites] = await queryRunner.query(
      `SELECT COUNT(*) AS \`n\` FROM \`convites_colaborador\` WHERE \`role_id\` IN (?)`,
      [ids],
    );
    if (Number(convites.n) > 0) {
      throw new Error(
        `${convites.n} convite(s) apontam para o "aluno": resolva antes (066/05b).`,
      );
    }

    await queryRunner.query(`DROP TABLE IF EXISTS \`${COPIA}\``);
    await queryRunner.query(
      `CREATE TABLE \`${COPIA}\` AS SELECT * FROM \`roles\` WHERE \`id\` IN (?)`,
      [ids],
    );

    await queryRunner.query(
      `DELETE FROM \`users_roles\` WHERE \`role_id\` IN (?)`,
      [ids],
    );
    // a coluna antiga fica com o perfil principal que sobrar (menor nome), ou NULL
    await queryRunner.query(
      `UPDATE \`users\` \`u\` SET \`u\`.\`roleId\` = (
         SELECT \`ur\`.\`role_id\` FROM \`users_roles\` \`ur\`
         JOIN \`roles\` \`r\` ON \`r\`.\`id\` = \`ur\`.\`role_id\`
         WHERE \`ur\`.\`user_id\` = \`u\`.\`id\`
         ORDER BY \`r\`.\`name\`, \`r\`.\`id\` LIMIT 1
       ) WHERE \`u\`.\`roleId\` IN (?)`,
      [ids],
    );
    await queryRunner.query(
      `UPDATE \`collaborators\` SET \`role_given_id\` = NULL WHERE \`role_given_id\` IN (?)`,
      [ids],
    );
    await queryRunner.query(
      `UPDATE \`collaborators\` SET \`role_before_inactive_id\` = NULL WHERE \`role_before_inactive_id\` IN (?)`,
      [ids],
    );
    await queryRunner.query(`DELETE FROM \`roles\` WHERE \`id\` IN (?)`, [ids]);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const [copia] = await queryRunner.query(
      `SELECT COUNT(*) AS \`n\` FROM \`information_schema\`.\`tables\`
       WHERE \`table_schema\` = DATABASE() AND \`table_name\` = ?`,
      [COPIA],
    );
    if (Number(copia.n) === 0) return; // o `up` não apagou nada

    // `aluno` recriado pelo seed da api antiga (outro id): as pessoas dele vão
    // para o original, e ele sai — senão o nome único barra o INSERT abaixo.
    const recriados: { id: string }[] = await queryRunner.query(
      `SELECT \`r\`.\`id\` FROM \`roles\` \`r\` JOIN \`${COPIA}\` \`c\`
         ON \`c\`.\`name\` = \`r\`.\`name\` AND \`c\`.\`id\` <> \`r\`.\`id\``,
    );
    if (recriados.length) {
      const ids = recriados.map((r) => r.id);
      await queryRunner.query(
        `DELETE FROM \`users_roles\` WHERE \`role_id\` IN (?)`,
        [ids],
      );
      await queryRunner.query(
        `UPDATE \`users\` SET \`roleId\` = NULL WHERE \`roleId\` IN (?)`,
        [ids],
      );
      await queryRunner.query(
        `UPDATE \`collaborators\` SET \`role_given_id\` = NULL WHERE \`role_given_id\` IN (?)`,
        [ids],
      );
      await queryRunner.query(
        `UPDATE \`collaborators\` SET \`role_before_inactive_id\` = NULL WHERE \`role_before_inactive_id\` IN (?)`,
        [ids],
      );
      await queryRunner.query(`DELETE FROM \`roles\` WHERE \`id\` IN (?)`, [
        ids,
      ]);
    }

    await queryRunner.query(
      `INSERT INTO \`roles\` SELECT * FROM \`${COPIA}\`
       WHERE \`id\` NOT IN (SELECT \`id\` FROM \`roles\`)`,
    );
    const [aluno] = await queryRunner.query(
      `SELECT \`id\` FROM \`${COPIA}\` ORDER BY \`id\` LIMIT 1`,
    );
    if (aluno) {
      await queryRunner.query(
        `INSERT INTO \`users_roles\` (\`user_id\`, \`role_id\`)
         SELECT \`u\`.\`id\`, ? FROM \`users\` \`u\`
         WHERE NOT EXISTS (
           SELECT 1 FROM \`users_roles\` \`ur\` WHERE \`ur\`.\`user_id\` = \`u\`.\`id\`
         )`,
        [aluno.id],
      );
      await queryRunner.query(
        `UPDATE \`users\` SET \`roleId\` = ? WHERE \`roleId\` IS NULL`,
        [aluno.id],
      );
    }
    await queryRunner.query(`DROP TABLE \`${COPIA}\``);
  }
}
