export interface CollaboratorDTOOutput {
  id: string;
  photo: string;
  description: string;
  actived: boolean;
  createdAt: Date;
  updatedAt: Date;
  user: {
    id: string;
    name: string;
    email: string;
    phone: string;
    /** tickets/066: todas as funções, em ordem de nome; vazio = sem perfil. */
    roles: { id: string; name: string }[];
    lastAccess: Date | null;
  };
}
