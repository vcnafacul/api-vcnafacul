import { DocumentStudentDtoOutput } from '../../studentCourse/dtos/document-student.dto.output';
import { StatusApplication } from '../../studentCourse/enums/stastusApplication';
import { LogStudent } from '../../studentCourse/log-student/log-student.entity';

export class GetSubscribersDtoOutput {
  //pt-br
  id: string;
  /** tickets/068 04 — só nos detalhes do estudante para o cursinho. */
  alteracoes_cadastrais?: {
    data: Date;
    por: string | null;
    justificativa: string;
    campos: Record<string, { antes: unknown; depois: unknown }>;
  }[];
  userId: string;
  cadastrado_em: Date;
  isento: string;
  convocar: string;
  data_convocacao: Date;
  data_limite_convocacao: Date;
  lista_de_espera: string;
  status: StatusApplication;
  email: string;
  cpf: string;
  rg: string;
  uf: string;
  telefone_emergencia: string;
  socioeconomic: object;
  whatsapp: string;
  nome: string;
  sobrenome: string;
  nome_social: string;
  usar_nome_social: boolean;
  data_nascimento: Date;
  genero: string;
  telefone: string;
  bairro: string;
  rua: string;
  numero: number;
  complemento: string;
  CEP: string;
  cidade: string;
  estado: string;
  nome_guardiao_legal: string;
  telefone_guardiao_legal: string;
  rg_guardiao_legal: string;
  uf_guardiao_legal: string;
  cpf_guardiao_legal: string;
  parentesco_guardiao_legal: string;
  // Só no detalhe de um estudante (getStudentDetails). A lista de inscritos
  // não traz: logs e documentos vêm de `subscribers/:id/student/:studentId`.
  logs?: Pick<
    LogStudent,
    'id' | 'createdAt' | 'applicationStatus' | 'description'
  >[];
  documents?: DocumentStudentDtoOutput[];
  // Só na lista de inscritos: último "Email de convocação enviado".
  ultimo_email_convocacao?: Date | null;
  photo: string;
  areas_de_interesse?: string;
  cursos_selecionados?: string;
}
