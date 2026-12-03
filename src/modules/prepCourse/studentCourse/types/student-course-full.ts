export interface SocioeconomicAnswer {
  questionId: string;
  question: string;
  answer: string | string[] | number | number[] | boolean;
  /**
   * Formato da pergunta de número, enviado pelo client junto da resposta
   * (tickets/065, card 04c). Ausente nas respostas antigas.
   */
  format?: 'integer' | 'decimal' | 'currency';
}

export interface StudentCourseFull {
  createdAt: Date;
  email: string;
  cpf: string;
  rg: string;
  uf: string;
  urgencyPhone: string;
  socioeconomic: SocioeconomicAnswer[];
  whatsapp: string;
  firstName: string;
  lastName: string;
  socialName: string;
  birthday: string;
  gender: string;
  phone: string;
  neighborhood: string;
  street: string;
  number: string;
  complement: string;
  postalCode: string;
  city: string;
  state: string;
}
