import { StatusApplication } from '../enums/stastusApplication';

/**
 * A inscrição vista pelo próprio estudante (tickets/065-02).
 *
 * DTO próprio, e não o `GetSubscribersDtoOutput` do gestor: fica de fora o que
 * é da gestão do processo (isenção, convocação, lista de espera, documentos).
 */
export class OwnRegistrationDetailsDtoOutput {
  id: string;
  cadastrado_em: Date;
  status: StatusApplication;
  email: string;
  cpf: string;
  uf: string;
  telefone_emergencia: string;
  socioeconomic: string;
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
}
