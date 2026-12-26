import { createHash, randomBytes } from 'crypto';
import { InviteType, StatusDoConvite } from './convite-colaborador.entity';

/** 7 dias — decidido na conversa de 2026-09-24. */
export const VALIDADE_DO_CONVITE_MS = 7 * 24 * 60 * 60 * 1000;

export type SituacaoDoConvite =
  | 'pendente'
  | 'expirado'
  | 'aceito'
  | 'cancelado';

/**
 * A situação que a tela mostra. ⚠️ `pendente` vencido é `expirado` — o status
 * gravado só muda por ação, a data decide o resto.
 */
export function situacaoDoConvite(
  convite: { status: StatusDoConvite; expiraEm: Date },
  agora: Date,
): SituacaoDoConvite {
  if (convite.status === StatusDoConvite.pendente) {
    return convite.expiraEm > agora ? 'pendente' : 'expirado';
  }
  return convite.status;
}

/** `trim` + minúsculas — é a chave da regra "um pendente por email × cursinho". */
export function normalizarEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Token opaco do link e o hash que vai para o banco.
 *
 * ⚠️ **Não é JWT** — não é assinado com o `APP_KEY`, então não tem como virar
 * credencial de login (o problema do card 01 some por construção).
 */
export function gerarTokenDeConvite(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashDoToken(token) };
}

export function hashDoToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** "01/10" — a data da validade, no fuso de quem usa. */
export function dataCurta(data: Date): string {
  return data.toLocaleDateString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    timeZone: 'America/Sao_Paulo',
  });
}

/** O que dizer a quem abre um link que não vale mais. */
export const MENSAGEM_DA_SITUACAO: Record<
  Exclude<SituacaoDoConvite, 'pendente'>,
  string
> = {
  expirado:
    'Este convite expirou. Peça à coordenação do cursinho que envie um novo.',
  aceito: 'Este convite já foi aceito.',
  cancelado: 'Este convite foi cancelado pela coordenação do cursinho.',
};

/** O convite de representante é da administração do projeto (tickets/075 02). */
export function mensagemDaSituacao(
  situacao: Exclude<SituacaoDoConvite, 'pendente'>,
  type: InviteType,
): string {
  if (type !== InviteType.representative || situacao === 'aceito') {
    return MENSAGEM_DA_SITUACAO[situacao];
  }
  return situacao === 'expirado'
    ? 'Este convite expirou. Peça à equipe Você na Facul que envie um novo.'
    : 'Este convite foi cancelado pela equipe Você na Facul.';
}

/**
 * tickets/066 07b: os nomes das funções em português corrido — `Professor`,
 * `Professor e Coordenador`, `A, B e C`. Com `aspas`, cada nome entre aspas
 * (logs e mensagens: `como "Professor" e "Coordenador"`).
 */
export function funcoesEmTexto(nomes: string[], aspas = false): string {
  const n = aspas ? nomes.map((x) => `"${x}"`) : nomes;
  if (n.length <= 1) return n[0] ?? '';
  return `${n.slice(0, -1).join(', ')} e ${n[n.length - 1]}`;
}

/** Por que um vínculo que a pessoa já tem impede o novo (tickets/077 02). */
export type ImpedimentoDoVinculo =
  | 'ativa-aqui'
  | 'ativa-em-outro'
  | 'inativa-aqui';

/**
 * Inativa em **outro** cursinho não impede. Ativa em outro vem antes de inativa
 * aqui: mandar reativar não adiantaria, a reativação também seria recusada.
 */
export function impedimentoDoVinculo(
  vinculos: { cursinhoId: string | null; ativo: boolean }[],
  cursinhoId: string,
): ImpedimentoDoVinculo | null {
  const aqui = vinculos.filter((v) => v.cursinhoId === cursinhoId);
  if (aqui.some((v) => v.ativo)) return 'ativa-aqui';
  if (vinculos.some((v) => v.ativo)) return 'ativa-em-outro';
  return aqui.length ? 'inativa-aqui' : null;
}

export const IMPEDIMENTO_AO_CONVIDAR: Record<ImpedimentoDoVinculo, string> = {
  'ativa-aqui': 'Esta pessoa já é colaboradora deste cursinho.',
  'ativa-em-outro':
    'Esta pessoa já é colaboradora ativa de outro cursinho e não pode ser convidada no momento.',
  'inativa-aqui':
    'Esta pessoa já é colaboradora deste cursinho e está inativa. Reative-a na lista de colaboradores.',
};

export const IMPEDIMENTO_AO_ACEITAR: Record<ImpedimentoDoVinculo, string> = {
  'ativa-aqui': 'Você já é colaborador deste cursinho.',
  'ativa-em-outro':
    'Você já é colaborador ativo de outro cursinho e não pode aceitar este convite no momento.',
  'inativa-aqui':
    'Seu cadastro de colaborador neste cursinho está inativo. Peça à coordenação para reativá-lo.',
};
