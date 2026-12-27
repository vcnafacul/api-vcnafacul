import { Injectable } from '@nestjs/common';
import { EnvService } from 'src/shared/modules/env/env.service';
import {
  HttpServiceAxios,
  HttpServiceAxiosFactory,
} from 'src/shared/services/axios/http-service-axios.factory';

@Injectable()
export class CartaoRespostaHttpService {
  private readonly axios: HttpServiceAxios;

  constructor(
    private readonly httpServiceFactory: HttpServiceAxiosFactory,
    private readonly envService: EnvService,
  ) {
    this.axios = this.httpServiceFactory.create(
      this.envService.get('SIMULADO_URL'),
    );
  }

  async baixarCartao(
    simuladoId: string,
  ): Promise<{ buffer: Buffer; contentType: string }> {
    return this.axios.getBinary(
      `v1/cartao-resposta/${encodeURIComponent(simuladoId)}`,
    );
  }

  /** tickets/038: o cartão DA PROVA (Enem Dia 1/2 do cursinho). */
  async baixarCartaoDaProva(
    provaId: string,
  ): Promise<{ buffer: Buffer; contentType: string }> {
    return this.axios.getBinary(
      `v1/cartao-resposta/prova/${encodeURIComponent(provaId)}`,
    );
  }

  async criarHistorico(payload: {
    usuario: string;
    imageKey: string;
    cartaoCode: string;
    provaId?: string;
    simuladoId?: string;
    cursinhoId?: string;
    turmaId?: string;
  }): Promise<{ historicoId: string }> {
    return this.axios.post('v1/cartao-resposta/historico', payload);
  }

  /**
   * Reabre um cartão que falhou — com foto nova (`imageKey`) ou só pedindo
   * nova tentativa.
   *
   * ⚠️ `encodeURIComponent` no segmento, e todo o resto no CORPO. Um path
   * param cru já deixou o chamador reescrever a URL do ms — um `?` embutido
   * sobrepunha o `cursinhoId` resolvido do JWT.
   */
  async reprocessar(
    historicoId: string,
    corpo: {
      cursinhoId: string;
      imageKey?: string;
      provaId?: string;
      simuladoId?: string;
      cartaoCode?: string;
    },
  ): Promise<void> {
    await this.axios.post(
      `v1/cartao-resposta/${encodeURIComponent(historicoId)}/reprocessar`,
      corpo,
    );
  }

  /**
   * Onde está a foto do cartão, se o histórico é do cursinho — o ms responde
   * 404 para histórico alheio ou sem foto. Mesmo contrato do `reprocessar`:
   * segmento codificado e o `cursinhoId` no corpo.
   */
  async localizarImagem(
    historicoId: string,
    corpo: { cursinhoId: string },
  ): Promise<{ imageKey: string }> {
    return this.axios.post(
      `v1/cartao-resposta/${encodeURIComponent(historicoId)}/imagem`,
      corpo,
    );
  }

  /**
   * Card 36 — exclui o envio do cartão. O ms apaga o histórico, desconta as
   * questões, tira do relatório e audita; devolve a `imageKey` para a foto
   * sair do bucket aqui. Mesmo contrato do `reprocessar`.
   */
  async excluir(
    historicoId: string,
    corpo: { cursinhoId: string; excluidoPor: string },
  ): Promise<{
    imageKey: string | null;
    usuario: string;
    simuladoId: string | null;
  }> {
    return this.axios.post(
      `v1/cartao-resposta/${encodeURIComponent(historicoId)}/excluir`,
      corpo,
    );
  }
}
