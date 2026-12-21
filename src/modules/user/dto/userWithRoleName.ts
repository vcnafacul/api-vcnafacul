export class UserWithRoleName {
  user: {
    id: string;
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
    birthday: Date;
    about: string;
    createdAt: Date;
    updatedAt: Date;
    deletedAt: Date;
    socialName: string;
    city: string;
    state: string;
    lgpd: boolean;
    lastAccess: Date | null;
  };
  /** Perfil principal; `null` sem perfil (sai no card 09 do tickets/066). */
  roleId: string | null;
  /** Nome do perfil principal; `''` sem perfil (sai no card 09). */
  roleName: string;
  /** tickets/066: todos os perfis, na ordem do principal; vazio = sem perfil. */
  roles: { id: string; name: string }[];
  /** Só com `partnerId` (card 06 de `tela-de-usuarios`). */
  colaborador?: { ativo: boolean };
}
