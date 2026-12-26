import { MigrationInterface, QueryRunner } from 'typeorm';

export class RepresentativeInvite1798261458150 implements MigrationInterface {
  name = 'RepresentativeInvite1798261458150';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE \`collaborator_invite_previous_roles\` (\`invite_id\` varchar(36) NOT NULL, \`role_id\` varchar(36) NOT NULL, INDEX \`IDX_a91bfd0d14ff1cab055205500d\` (\`invite_id\`), INDEX \`IDX_6eedf9060306b7a972e33e4de2\` (\`role_id\`), PRIMARY KEY (\`invite_id\`, \`role_id\`)) ENGINE=InnoDB`,
    );
    await queryRunner.query(
      `ALTER TABLE \`convites_colaborador\` ADD \`type\` enum ('collaborator', 'representative') NOT NULL DEFAULT 'collaborator'`,
    );
    await queryRunner.query(
      `ALTER TABLE \`convites_colaborador\` ADD \`previous_representative\` varchar(255) NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`convites_colaborador\` ADD CONSTRAINT \`FK_93500e8697b411de552ea22f16d\` FOREIGN KEY (\`previous_representative\`) REFERENCES \`users\`(\`id\`) ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE \`collaborator_invite_previous_roles\` ADD CONSTRAINT \`FK_a91bfd0d14ff1cab055205500dc\` FOREIGN KEY (\`invite_id\`) REFERENCES \`convites_colaborador\`(\`id\`) ON DELETE CASCADE ON UPDATE CASCADE`,
    );
    await queryRunner.query(
      `ALTER TABLE \`collaborator_invite_previous_roles\` ADD CONSTRAINT \`FK_6eedf9060306b7a972e33e4de2c\` FOREIGN KEY (\`role_id\`) REFERENCES \`roles\`(\`id\`) ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE \`collaborator_invite_previous_roles\` DROP FOREIGN KEY \`FK_6eedf9060306b7a972e33e4de2c\``,
    );
    await queryRunner.query(
      `ALTER TABLE \`collaborator_invite_previous_roles\` DROP FOREIGN KEY \`FK_a91bfd0d14ff1cab055205500dc\``,
    );
    await queryRunner.query(
      `ALTER TABLE \`convites_colaborador\` DROP FOREIGN KEY \`FK_93500e8697b411de552ea22f16d\``,
    );
    await queryRunner.query(
      `ALTER TABLE \`convites_colaborador\` DROP COLUMN \`previous_representative\``,
    );
    await queryRunner.query(
      `ALTER TABLE \`convites_colaborador\` DROP COLUMN \`type\``,
    );
    await queryRunner.query(
      `DROP INDEX \`IDX_6eedf9060306b7a972e33e4de2\` ON \`collaborator_invite_previous_roles\``,
    );
    await queryRunner.query(
      `DROP INDEX \`IDX_a91bfd0d14ff1cab055205500d\` ON \`collaborator_invite_previous_roles\``,
    );
    await queryRunner.query(
      `DROP TABLE \`collaborator_invite_previous_roles\``,
    );
  }
}
