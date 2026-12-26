/**
 * Cache da lista de colaboradores da página pública do cursinho
 * (tickets/025). Mora aqui, e não na página, para o `CollaboratorService`
 * limpar sem importar o módulo da página (fecharia ciclo).
 */
export const chaveDosColaboradoresDoCursinho = (cursinhoId: string) =>
  `cursinho:colaboradores:${cursinhoId}`;

/**
 * O dashboard do colaborador. ⚠️ Com o cursinho **e** o vínculo na chave
 * (tickets/077 02): só pelo usuário, quem trocava de cursinho seguia vendo por
 * 7 dias o nome, a logo e as frentes do antigo.
 */
export const chaveDoDashboardDoColaborador = (
  collaboratorId: string,
  cursinhoId: string,
) => `dashboard:collab:${collaboratorId}:${cursinhoId}`;
