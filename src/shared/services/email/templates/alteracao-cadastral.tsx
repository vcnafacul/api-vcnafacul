import {
  Body,
  Container,
  Head,
  Html,
  Img,
  render,
  Section,
  Text,
} from '@react-email/components';
import { maskCpf } from 'src/utils/maskCpf';

/**
 * E-mail ao estudante quando o cursinho corrige o cadastro dele
 * (tickets/068 06): o cursinho que corrigiu, cada campo com o antes e o
 * depois, e a justificativa. **Não** diz qual colaborador corrigiu.
 */
type Campos = Record<string, { antes: unknown; depois: unknown }>;

const ROTULOS: Record<string, string> = {
  firstName: 'Nome',
  lastName: 'Sobrenome',
  birthday: 'Data de nascimento',
  socialName: 'Nome social',
  useSocialName: 'Usar nome social',
  cpf: 'CPF',
  'legalGuardian.fullName': 'Nome do responsável',
  'legalGuardian.cpf': 'CPF do responsável',
};

const ORDEM = Object.keys(ROTULOS);

function valor(campo: string, v: unknown): string {
  if (v === null || v === undefined || v === '') return '(vazio)';
  if (campo === 'useSocialName') return v ? 'Sim' : 'Não';
  // CPF sempre mascarado no e-mail (o e-mail sai da plataforma)
  if (campo === 'cpf' || campo === 'legalGuardian.cpf')
    return maskCpf(String(v));
  if (campo === 'birthday') {
    const [a, m, d] = String(v).slice(0, 10).split('-');
    return `${d}/${m}/${a}`;
  }
  return String(v);
}

/**
 * A justificativa é texto livre do colaborador: um CPF digitado nela sairia
 * completo. Mascara toda sequência com cara de CPF (com ou sem pontuação).
 */
export function semCpfCompleto(texto: string): string {
  return texto.replace(/(?<!\d)\d{3}\.?\d{3}\.?\d{3}-?\d{2}(?!\d)/g, (cpf) =>
    maskCpf(cpf),
  );
}

/** As linhas do e-mail, na ordem do cadastro: "Rótulo: antes → depois". */
export function linhasDaAlteracao(
  campos: Campos,
): { rotulo: string; antes: string; depois: string }[] {
  return Object.keys(campos)
    .sort((a, b) => ORDEM.indexOf(a) - ORDEM.indexOf(b))
    .map((campo) => ({
      rotulo: ROTULOS[campo] ?? campo,
      antes: valor(campo, campos[campo].antes),
      depois: valor(campo, campos[campo].depois),
    }));
}

interface Props {
  nome: string;
  nomeCursinho: string;
  campos: Campos;
  justificativa: string;
}

function Email({ nome, nomeCursinho, campos, justificativa }: Props) {
  return (
    <Html>
      <Body style={main}>
        <Head />
        <Container style={container}>
          <Img
            width={114}
            style={{ margin: '0 auto' }}
            src="https://avatars.githubusercontent.com/u/128550116?s=400&u=b6ec73808233749eb515c2a93f55fe25ed9631d4&v=4"
          />
          <Text style={paragraph}>Olá, {nome}.</Text>
          <Text style={paragraph}>
            O <strong>{nomeCursinho}</strong> corrigiu dados do seu cadastro na
            matrícula. Estes são os dados que mudaram:
          </Text>
          <Section style={caixa}>
            {linhasDaAlteracao(campos).map((l) => (
              <Text key={l.rotulo} style={linha}>
                <strong>{l.rotulo}:</strong> {l.antes} → {l.depois}
              </Text>
            ))}
          </Section>
          <Text style={paragraph}>
            <strong>Motivo informado pelo cursinho:</strong>{' '}
            {semCpfCompleto(justificativa)}
          </Text>
          <Text style={paragraph}>
            Se algum dado não estiver certo, procure a coordenação do{' '}
            {nomeCursinho}.
          </Text>
          <Text style={{ ...paragraph, fontWeight: 'bold', textAlign: 'end' }}>
            Equipe Você na Facul
          </Text>
        </Container>
      </Body>
    </Html>
  );
}

export async function sendEmailAlteracaoCadastral({ transporter, options }) {
  const html = await render(
    Email({
      nome: options.context.nome,
      nomeCursinho: options.context.nomeCursinho,
      campos: options.context.campos,
      justificativa: options.context.justificativa,
    }),
  );
  await transporter.sendMail({ ...options, html });
}

const main = {
  backgroundColor: '#efeef1',
  width: '100%',
  padding: '20px 0',
  margin: '20px auto',
};

const container = {
  maxWidth: '580px',
  margin: '30px auto',
  backgroundColor: '#ffffff',
  padding: '20px',
};

const paragraph = {
  lineHeight: 1.5,
  fontSize: 14,
  maxWidth: '440px',
  margin: '16px auto',
};

const caixa = {
  maxWidth: '440px',
  margin: '0 auto',
  padding: '8px 16px',
  backgroundColor: '#f6f6f8',
  borderRadius: '6px',
};

const linha = {
  lineHeight: 1.5,
  fontSize: 14,
  margin: '6px 0',
};
