import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';

/** O que todo colaborador tem de ter: as colunas são NOT NULL (tickets/074 05). */
export const DADOS_DO_COLABORADOR = {
  firstName: 'Colaborador',
  lastName: 'Teste',
  phone: '11988880000',
};

/** Insere o colaborador direto na tabela e devolve o id. */
export async function inserirColaborador(
  db: DataSource,
  c: {
    userId: string;
    cursinhoId: string;
    id?: string;
    ativo?: boolean;
    excluidoEm?: Date | null;
  },
): Promise<string> {
  const id = c.id ?? randomUUID();
  const { firstName, lastName, phone } = DADOS_DO_COLABORADOR;
  await db.query(
    `INSERT INTO collaborators (id, user_id, partner_prep_course_id, actived,
       deleted_at, first_name, last_name, phone)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      c.userId,
      c.cursinhoId,
      c.ativo === false ? 0 : 1,
      c.excluidoEm ?? null,
      firstName,
      lastName,
      phone,
    ],
  );
  return id;
}
