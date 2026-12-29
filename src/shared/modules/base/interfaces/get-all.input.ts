export interface GetAllInput {
  page: number;
  limit: number;
}

export interface OrConditional {
  prop: string;
  value: any;
}

export interface Sort {
  field: string;
  /** Direção: a tela manda `order` (`asc`/`desc`); `sort` é o nome antigo. */
  order?: string;
  sort?: string;
}

export interface Filter {
  field: string;
  value: any;
  operator?: string;
}

export interface GetAllWhereInput extends GetAllInput {
  where?: object;
  or?: OrConditional[];
  orderBy?: Sort;
  filters?: Filter[];
}
