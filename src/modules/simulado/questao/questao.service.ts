import { Inject, Injectable, Logger } from '@nestjs/common';
import { AuditLogService } from 'src/modules/audit-log/audit-log.service';
import { User } from 'src/modules/user/user.entity';
import { UserService } from 'src/modules/user/user.service';
import { CacheService } from 'src/shared/modules/cache/cache.service';
import { EnvService } from 'src/shared/modules/env/env.service';
import {
  HttpServiceAxios,
  HttpServiceAxiosFactory,
} from 'src/shared/services/axios/http-service-axios.factory';
import { BlobService } from 'src/shared/services/blob/blob-service';
import { CreateQuestaoMsSimuladoDTOInput } from '../dtos/create-questao-mssimulado.dto.input';
import {
  AuditLogMSDTO,
  HistoryQuestionDTOOutput,
} from '../dtos/history-question.dto.output';
import { QuestaoDTOInput } from '../dtos/questao.dto.input';
import { Status } from '../enum/status.enum';
import { Ator, headerDoAtor, semAtor } from '../ator/ator';
import { AdicionarEmProvaDTOInput } from '../dtos/anulacao.dto.input';
import { CursinhoNomeService } from '../prova/cursinho/cursinho-nome.service';

@Injectable()
export class QuestaoService {
  private readonly logger = new Logger(QuestaoService.name);
  private readonly axios: HttpServiceAxios;

  constructor(
    @Inject('BlobService') private readonly blobService: BlobService,
    private readonly httpServiceFactory: HttpServiceAxiosFactory,
    private envService: EnvService,
    private readonly auditLod: AuditLogService,
    private readonly userService: UserService,
    private readonly cache: CacheService,
    private readonly cursinhoNome?: CursinhoNomeService,
  ) {
    this.axios = this.httpServiceFactory.create(
      this.envService.get('SIMULADO_URL'),
    );
  }

  // getbyId
  /**
   * ⚠️ Com o ator (023 · 07): o ms devolve `podeComporProva` em cada prova do
   * `provasContendo`; aqui entra o nome do cursinho dono.
   */
  public async getById(id: string, ator?: Ator) {
    const questao = await this.axios.get<any>(
      `v1/questao/${encodeURIComponent(id)}`,
      ator ? headerDoAtor(ator) : undefined,
    );
    if (questao?.provasContendo && this.cursinhoNome) {
      questao.provasContendo = await this.cursinhoNome.comNome(
        questao.provasContendo,
      );
    }
    return questao;
  }

  public async getAllQuestoes(query: QuestaoDTOInput) {
    return await this.axios.get(urlDaListagem(query));
  }

  /** Com o ator e o nome do cursinho dono de cada prova (023 · 07). */
  public async questoesInfo(ator: Ator) {
    const infos = await this.axios.get<any>(
      `v1/questao/infos`,
      headerDoAtor(ator),
    );
    if (infos?.provas && this.cursinhoNome) {
      infos.provas = await this.cursinhoNome.comNome(infos.provas);
    }
    return infos;
  }

  /**
   * Sinalizar para revisão (tickets/024, card 04): quem não pode recusar pede
   * à equipe da plataforma que decida. Só o motivo segue; o ator vai no header.
   */
  public async sinalizarRevisao(id: string, motivo: string, ator: Ator) {
    return await this.axios.post(
      `v1/questao/${encodeURIComponent(id)}/revisao`,
      { motivo },
      headerDoAtor(ator),
    );
  }

  /**
   * ⚠️ Leva o ator (tickets/024, card 02): quem pode aprovar/recusar o quê é
   * o ms quem decide (card 03) — o validador do cursinho não recusa questão
   * que está em prova de outros.
   */
  public async questoesUpdateStatus(
    id: string,
    status: Status,
    ator: Ator,
    message?: string,
  ) {
    return await this.axios.patch(
      `v1/questao/${encodeURIComponent(id)}/${encodeURIComponent(status)}`,
      { message, userId: ator.userId },
      headerDoAtor(ator),
    );
  }

  /** ⚠️ Compõe prova (pode trocar de prova e o número) — leva o ator (023 · 02). */
  public async questoesUpdate(questao: unknown, ator: Ator) {
    return await this.axios.patch(
      `v1/questao`,
      semAtor(questao),
      headerDoAtor(ator),
    );
  }

  /** ⚠️ Com `prova`, cria já dentro dela — leva o ator (023 · 02). */
  public async createQuestion(questao: unknown, ator: Ator) {
    const questSend = semAtor(questao) as CreateQuestaoMsSimuladoDTOInput;

    return await this.axios.post(`v1/questao`, questSend, headerDoAtor(ator));
  }

  public async uploadImage(
    id: string,
    file: Express.Multer.File,
  ): Promise<string> {
    if (!file) {
      throw new Error('Nenhum arquivo fornecido');
    }
    const fileKey = await this.blobService.uploadFile(
      file,
      this.envService.get('BUCKET_QUESTION'),
    );

    // Atualiza o imageId no endpoint se o id for fornecido
    await this.axios.patch(`v1/questao/${encodeURIComponent(id)}/image-id`, {
      imageId: fileKey,
    });

    return fileKey;
  }

  public async uploadAsset(
    file: Express.Multer.File,
  ): Promise<{ assetId: string }> {
    if (!file) {
      throw new Error('Nenhum arquivo fornecido');
    }
    const fileKey = await this.blobService.uploadFile(
      file,
      this.envService.get('BUCKET_QUESTION'),
      undefined,
      'assets',
    );
    return { assetId: fileKey };
  }

  /**
   * Exclui (soft) uma questão órfã (card 33). O ms recusa com 409 e a lista de
   * motivos quando alguma condição falha — e o erro chega inteiro ao client.
   *
   * ⚠️ **`userId` na query**: o `delete` do axios não manda corpo, e o log do
   * ms guarda quem excluiu.
   */
  public async delete(id: string, user: User) {
    await this.axios.delete(
      `v1/questao/${encodeURIComponent(id)}?userId=${user.id}`,
    );
  }

  /** Se pode excluir, e por quê não — as mesmas condições do `delete`. */
  public async podeExcluir(id: string) {
    return await this.axios.get(
      `v1/questao/${encodeURIComponent(id)}/exclusao`,
    );
  }

  public async getHistory(id: string): Promise<HistoryQuestionDTOOutput> {
    const history = await this.auditLod.getMSByEntityId(id);

    const users: User[] = [];

    const historyDTO: AuditLogMSDTO[] = await Promise.all(
      history.map(async (item) => {
        let user = users.find((u) => u.id === item.user);
        if (!user) {
          user = await this.userService.findUserById(item.user);
          users.push(user);
        }
        return {
          user: {
            id: user.id,
            name: user.firstName + ' ' + user.lastName,
            email: user.email,
          },
          entityId: item.entityId,
          changes: item.changes,
          entityType: item.entityType,
          createdAt: item.createdAt,
        };
      }),
    );

    const create = historyDTO?.reduce((prev, current) =>
      prev.createdAt < current.createdAt ? prev : current,
    );

    return {
      user: {
        id: create?.user.id,
        name: create?.user.name,
        email: create?.user.email,
      },
      createdAt: create?.createdAt,
      history: historyDTO,
    };
  }

  public async getImage(id: string) {
    const cacheKey = `questao:image:${id}`;
    const bucketName = this.envService.get('BUCKET_QUESTION');

    try {
      this.logger.log(`Buscando imagem: ${id} no bucket: ${bucketName}`);

      // ttl 7 dias
      const result = await this.cache.wrap<{
        buffer: string;
        contentType: string;
      }>(
        cacheKey,
        async () => {
          this.logger.log(`Cache miss - buscando do S3: ${id}`);
          return await this.blobService.getFile(id, bucketName);
        },
        60 * 60 * 24 * 1000 * 7,
      );

      this.logger.log(
        `Imagem encontrada: ${id}, contentType: ${result.contentType}`,
      );
      return result;
    } catch (error) {
      this.logger.error(`Erro ao buscar imagem ${id}:`, error.stack);
      throw error;
    }
  }

  public async getSummary() {
    return this.cache.wrap<object>(
      'questao',
      async () => await this.axios.get<any>(`v1/questao/summary`),
    );
  }

  public async getPendingByMateria(materiaIds?: string[]) {
    const params = materiaIds?.length
      ? `?materias=${materiaIds.join(',')}`
      : '';
    return await this.axios.get<any>(`v1/questao/pending-by-materia${params}`);
  }

  /**
   * Cria uma cópia editável da questão, com lastro (card 25).
   *
   * ⚠️ **`userId` do JWT, nunca do corpo** — mesmo padrão do `adicionarEmProva`
   * logo abaixo. É o que faz o log do ms dizer quem duplicou de verdade.
   */
  public async duplicar(id: string, user: User) {
    return await this.axios.post(
      `v1/questao/${encodeURIComponent(id)}/duplicar`,
      {
        userId: user.id,
      },
    );
  }

  /**
   * A linhagem: cadeia de versões, cópias diretas e origem (card 34A). Substitui
   * o `/copias` do card 25.
   */
  public async linhagem(id: string) {
    return await this.axios.get(
      `v1/questao/${encodeURIComponent(id)}/linhagem`,
    );
  }

  /** tickets/042, card 06: em quais provas a questão está anulada, e por quê. */
  public async anulacoes(id: string) {
    return await this.axios.get(
      `v1/questao/${encodeURIComponent(id)}/anulacoes`,
    );
  }

  /**
   * ⚠️ tickets/042: `modo` e `anulacao` seguem no corpo. O 409
   * `QUESTAO_ANULADA` do ms volta com o corpo inteiro (`HttpServiceAxios` +
   * `ControllerExceptionsFilter`): é ele que abre o modal no client.
   */
  public async adicionarEmProva(
    id: string,
    body: AdicionarEmProvaDTOInput,
    ator: Ator,
  ) {
    return await this.axios.post(
      `v1/questao/${encodeURIComponent(id)}/provas`,
      { ...semAtor(body), userId: ator.userId },
      headerDoAtor(ator),
    );
  }

  /** O `?userId=` fica até o ms ler o ator do header (card 03). */
  public async removerDeProva(id: string, provaId: string, ator: Ator) {
    return await this.axios.delete(
      `v1/questao/${encodeURIComponent(id)}/provas/${encodeURIComponent(provaId)}?userId=${ator.userId}`,
      headerDoAtor(ator),
    );
  }

  public async definirProvaBase(
    id: string,
    body: { provaId: string },
    user: User,
  ) {
    return await this.axios.patch(
      `v1/questao/${encodeURIComponent(id)}/prova-base`,
      {
        ...body,
        userId: user.id,
      },
    );
  }

  /**
   * ⚠️ Leva o ator (023 · 02): trocar o número é compor a prova (card 03), e
   * mudar área/frente1 em prova oficial é só do projeto (card 17).
   */
  public async updateClassificacao(id: string, body: unknown, ator: Ator) {
    return await this.axios.patch<any>(
      `v1/questao/${encodeURIComponent(id)}/classification`,
      semAtor(body),
      headerDoAtor(ator),
    );
  }

  public async updateContent(id: string, body: unknown) {
    return await this.axios.patch<any>(
      `v1/questao/${encodeURIComponent(id)}/content`,
      body,
    );
  }

  /**
   * Congela a questão e cria a sucessora já editada (card 26/27) — o corpo é o
   * mesmo do `updateContent`.
   *
   * ⚠️ O `userId` sai do JWT e SOBREPÕE o do corpo: é quem fica registrado
   * como autor da versão nova.
   */
  public async novaVersao(id: string, body: object, user: User) {
    return await this.axios.patch<any>(
      `v1/questao/${encodeURIComponent(id)}/nova-versao`,
      { ...body, userId: user.id },
    );
  }

  public async updateImageAlternativa(
    id: string,
    file: Express.Multer.File,
    alternativa: string,
  ) {
    let imageAlternativa: string | null = null;

    if (file) {
      imageAlternativa = await this.blobService.uploadFile(
        file,
        this.envService.get('BUCKET_QUESTION'),
      );
    }

    if (imageAlternativa) {
      await this.axios.patch(
        `v1/questao/${encodeURIComponent(id)}/image-alternativa`,
        {
          imageAlternativa,
          alternativa,
        },
      );
    }

    return imageAlternativa;
  }

  public async getLogs(id: string) {
    const logs = (await this.axios.get(
      `v1/questao/${encodeURIComponent(id)}/logs`,
    )) as any[];
    if (logs.length === 0) {
      return [];
    }

    const users: User[] = [];

    const logsWithUserInfo = await Promise.all(
      logs.map(async (item) => {
        let user = users.find((u) => u.id === item.user);
        if (!user) {
          user = await this.userService.findUserById(item.user);
          if (!user) {
            return {
              ...item,
              user: {
                id: item.user,
                name: 'Desconhecido',
                email: 'Desconhecido',
              },
            };
          }
          users.push(user);
        }
        return {
          ...item,
          user: {
            id: user.id,
            name: user.firstName + ' ' + user.lastName,
            email: user.email,
          },
        };
      }),
    );

    return logsWithUserInfo;
  }

  public async clearImageCache(id: string) {
    const cacheKey = `questao:image:${id}`;
    try {
      await this.cache.del(cacheKey);
      this.logger.log(`Cache limpo para imagem: ${id}`);
      return {
        success: true,
        message: `Cache da imagem ${id} foi limpo com sucesso`,
        cacheKey,
      };
    } catch (error: any) {
      this.logger.error(`Erro ao limpar cache da imagem ${id}:`, error);
      throw error;
    }
  }

  public async testS3Connection() {
    const bucketName = this.envService.get('BUCKET_QUESTION');
    const testImageId = 'test-connection';

    try {
      this.logger.log('=== Iniciando teste de conexão S3 ===');

      // 1. Testar variáveis de ambiente
      const envVars = {
        BUCKET_QUESTION: bucketName,
        AWS_ENDPOINT: this.envService.get('AWS_ENDPOINT'),
        AWS_REGION: this.envService.get('AWS_REGION'),
        AWS_ACCESS_KEY_ID: this.envService.get('AWS_ACCESS_KEY_ID')
          ? '***definido***'
          : 'NÃO DEFINIDO',
        AWS_SECRET_ACCESS_KEY: this.envService.get('AWS_SECRET_ACCESS_KEY')
          ? '***definido***'
          : 'NÃO DEFINIDO',
        CACHE_DRIVER: this.envService.get('CACHE_DRIVER'),
        NODE_ENV: this.envService.get('NODE_ENV'),
      };

      this.logger.log('Variáveis de ambiente:', envVars);

      // 2. Testar conexão com S3 (tentando buscar uma imagem qualquer)
      let s3Status = 'OK';
      let s3Error = null;

      try {
        // Tenta buscar uma imagem diretamente do S3 (sem cache)
        await this.blobService.getFile(testImageId, bucketName);
      } catch (error: any) {
        s3Status = 'ERRO';
        s3Error = {
          name: error.name,
          message: error.message,
          statusCode: error.$metadata?.httpStatusCode || error.status,
        };
        this.logger.error('Erro ao conectar com S3:', error);
      }

      // 3. Testar cache
      let cacheStatus = 'OK';
      let cacheError = null;

      try {
        const testKey = 'test:connection:' + Date.now();
        await this.cache.wrap(testKey, async () => 'test-value', 1000);
        await this.cache.del(testKey);
      } catch (error: any) {
        cacheStatus = 'ERRO';
        cacheError = error.message;
        this.logger.error('Erro ao testar cache:', error);
      }

      return {
        status:
          s3Status === 'OK' && cacheStatus === 'OK' ? 'HEALTHY' : 'UNHEALTHY',
        timestamp: new Date().toISOString(),
        environment: envVars,
        s3: {
          status: s3Status,
          error: s3Error,
        },
        cache: {
          status: cacheStatus,
          error: cacheError,
        },
      };
    } catch (error: any) {
      this.logger.error('Erro crítico no teste de conexão:', error);
      return {
        status: 'CRITICAL_ERROR',
        timestamp: new Date().toISOString(),
        error: error.message,
        stack: error.stack,
      };
    }
  }
}

/**
 * A URL da listagem no ms (tickets/043, card 02). ⚠️ Valores codificados: antes
 * um texto de busca com `&` ou `#` quebrava a query; vazio/ausente não vai.
 */
export function urlDaListagem(query: object): string {
  const params = Object.entries(query)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(
      ([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`,
    );
  return `v1/questao?${params.join('&')}`;
}
