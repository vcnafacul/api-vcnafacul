/** Código do MySQL/MariaDB para "Deadlock found when trying to get lock". */
export const ER_LOCK_DEADLOCK = 'ER_LOCK_DEADLOCK';

/**
 * Roda `fn` de novo quando o banco mata a transação por deadlock. Só deadlock:
 * qualquer outro erro sobe na hora. Depois de `tentativas` deadlocks seguidos,
 * o último sobe (vai virar 500 — e aí é caso de olhar o banco).
 */
export async function comRetentativaEmDeadlock<T>(
  fn: () => Promise<T>,
  tentativas = 3,
): Promise<T> {
  let ultimo: unknown;
  for (let i = 0; i < tentativas; i++) {
    try {
      return await fn();
    } catch (erro) {
      if ((erro as { code?: string })?.code !== ER_LOCK_DEADLOCK) throw erro;
      ultimo = erro;
    }
  }
  throw ultimo;
}
