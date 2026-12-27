export class UserWithRoleName {
  user: {
    id: string;
    /** tickets/073 07a: o nome de exibição; os outros saem no 08. */
    nickname: string;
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
  /** tickets/066: todos os perfis, na ordem do principal; vazio = sem perfil. */
  roles: { id: string; name: string }[];
  /** Só com `partnerId` (card 06 de `tela-de-usuarios`). */
  colaborador?: { ativo: boolean };
}
