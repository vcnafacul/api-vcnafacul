import { Exclude } from 'class-transformer';
import {
  BeforeInsert,
  Column,
  Entity,
  JoinTable,
  ManyToMany,
  OneToMany,
} from 'typeorm';
import { BaseEntity } from '../../shared/modules/base/entity.base';
import { Collaborator } from '../prepCourse/collaborator/collaborator.entity';
import { StudentCourse } from '../prepCourse/studentCourse/student-course.entity';
import { Role } from '../role/role.entity';
import { Gender } from './enum/gender';

@Entity('users')
export class User extends BaseEntity {
  @Column({ unique: true })
  public email: string;

  /** `null` em conta criada pelo Google — ganha senha pela redefinição. */
  @Column({ nullable: true })
  @Exclude()
  public password: string | null;

  @Column()
  public firstName: string;

  @Column()
  public lastName: string;

  @Column({ nullable: true })
  public socialName?: string;

  @Column({ default: false })
  public useSocialName: boolean;

  @Column()
  public phone: string;

  @Column()
  public gender: Gender;

  @Column()
  public birthday: Date;

  @Column({ nullable: true })
  public street?: string;

  @Column({ nullable: true })
  public number?: number;

  @Column({ nullable: true })
  public postalCode?: string;

  @Column({ nullable: true })
  public complement?: string;

  @Column({ nullable: true })
  public neighborhood?: string;

  @Column()
  public state: string;

  @Column()
  public city: string;

  @Column({ nullable: true })
  public about?: string;

  @Column()
  public lgpd: boolean;

  @Column({
    type: 'timestamp',
    default: () => 'CURRENT_TIMESTAMP',
    name: 'email_confirm_sended',
    nullable: true,
  })
  public emailConfirmSended?: Date;

  /**
   * tickets/066 09c1: a coluna do perfil único fica no banco até o 09c2 e
   * ainda é **gravada** (o principal), para voltar a imagem anterior sem
   * perder nada — mas ninguém a lê e ela fica fora dos SELECTs (`select:
   * false`): o DROP do 09c2 não derruba esta versão.
   */
  @Column({
    name: 'roleId',
    type: 'varchar',
    length: 36,
    nullable: true,
    select: false,
  })
  perfilLegadoId: string | null;

  /**
   * tickets/066: perfis do usuário (N:N). Na fase 1 é sempre igual a `role`
   * (gravação dupla, card 01b); as permissões passam a vir daqui no 02a.
   */
  @ManyToMany(() => Role, (role) => role.usuarios)
  @JoinTable({
    name: 'users_roles',
    joinColumn: { name: 'user_id', referencedColumnName: 'id' },
    inverseJoinColumn: { name: 'role_id', referencedColumnName: 'id' },
  })
  roles: Role[];

  @OneToMany(
    () => StudentCourse,
    (studentCourse) => studentCourse.inscriptionCourse,
  )
  studentCourse: StudentCourse[];

  /**
   * Os colaboradores da pessoa — no máximo um não excluído; os excluídos são
   * as passagens como ex-membro (tickets/040). Joins do TypeORM já ignoram os
   * excluídos.
   */
  @OneToMany(() => Collaborator, (collaborator) => collaborator.user)
  collaborators?: Collaborator[];

  @BeforeInsert()
  async hashPassword() {
    const bcrypt = await import('bcrypt');
    if (this.password) {
      // Verifica se a senha está presente
      this.password = await bcrypt.hash(this.password, 10); // Gere o hash com 10 salt rounds
    }
  }

  @Column({ nullable: true })
  public lastAccess: Date;

  /** O `sub` da conta Google vinculada (card 01 de `login-com-google`). */
  @Exclude()
  @Column({ nullable: true, unique: true, name: 'google_id' })
  public googleId: string | null;
}
