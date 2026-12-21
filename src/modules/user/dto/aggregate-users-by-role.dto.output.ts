/**
 * Quantos usuários têm cada perfil. tickets/066: com vários perfis por
 * pessoa, a soma das linhas pode passar do total de usuários; quem não tem
 * nenhum vem na linha "Sem perfil" (só na visão geral).
 */
export interface AggregateUsersByRoleDtoOutput {
  name: string;
  total: number;
}
