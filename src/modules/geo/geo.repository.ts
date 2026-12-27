import { Injectable } from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import { GetAllOutput } from 'src/shared/modules/base/interfaces/get-all.output';
import { Brackets, EntityManager, SelectQueryBuilder } from 'typeorm';
import { BaseRepository } from '../../shared/modules/base/base.repository';
import { Status } from '../simulado/enum/status.enum';
import { ListGeoDTOInput, STATUS_TODOS } from './dto/list-geo.dto.input';
import { CAMPOS_PUBLICOS_GEO } from './dto/public-geo.dto.output';
import { CONDICAO_VALIDA } from './confirmation/geo-confirmation.repository';
import { TypeGeo } from './enum/typeGeo';
import { Geolocation } from './geo.entity';

@Injectable()
export class GeoRepository extends BaseRepository<Geolocation> {
  constructor(
    @InjectEntityManager()
    protected readonly _entityManager: EntityManager,
  ) {
    super(_entityManager.getRepository(Geolocation));
  }

  /**
   * A lista do dash (`GET /geo`). Cada filtro é opcional e soma (E) com os
   * outros; dentro das revisões, basta QUALQUER uma marcada.
   */
  async listarDoDash({
    page,
    limit,
    status,
    type,
    text,
    email,
    state,
    city,
    category,
    revisoes,
  }: ListGeoDTOInput): Promise<GetAllOutput<Geolocation>> {
    const filtrar = (qb: SelectQueryBuilder<Geolocation>) => {
      // O soft delete o query builder já filtra sozinho.
      if (status !== STATUS_TODOS) {
        qb.andWhere('entity.status = :status', { status });
      }
      if (type !== undefined) qb.andWhere('entity.type = :type', { type });
      const contem = (colunas: string[], param: string, valor?: string) => {
        if (!valor?.trim()) return;
        qb.andWhere(
          new Brackets((b) =>
            colunas.forEach((c) =>
              b.orWhere(`LOWER(entity.${c}) LIKE LOWER(:${param})`),
            ),
          ),
          { [param]: `%${valor.trim()}%` },
        );
      };
      contem(['name', 'alias', 'campus'], 'text', text);
      contem(['email', 'email2', 'userEmail'], 'email', email);
      contem(['city'], 'city', city);
      if (state) qb.andWhere('entity.state = :state', { state });
      if (category) qb.andWhere('entity.category = :category', { category });
      if (revisoes?.length) {
        // Os nomes vêm de REVISOES_GEO (validados no DTO), não do usuário.
        qb.andWhere(
          new Brackets((b) =>
            revisoes.forEach((r) => b.orWhere(`entity.${r} = true`)),
          ),
        );
      }
      return qb;
    };

    const totalItems = await filtrar(
      this.repository.createQueryBuilder('entity'),
    ).getCount();
    const data = await filtrar(this.repository.createQueryBuilder('entity'))
      .orderBy('entity.createdAt', 'DESC')
      .skip((page - 1) * limit)
      .take(limit)
      .leftJoinAndSelect('entity.logs', 'logs')
      .leftJoin('logs.user', 'user')
      .addSelect([
        'user.nickname',
        'user.firstName',
        'user.lastName',
        'user.email',
        'user.phone',
      ])
      .getMany();
    return {
      data,
      page,
      limit,
      totalItems,
    };
  }

  async create(geo: Geolocation): Promise<Geolocation> {
    return await this.repository.save(geo);
  }

  async findOneBy(where: object): Promise<Geolocation> {
    return await this.repository.findOneBy(where);
  }

  /**
   * ⚠️ **Com `await`.** Sem ele, a gravação ficava solta: o `updateGeo` e o
   * `validateGeolocation` voltavam antes de o banco gravar, um erro virava
   * rejeição não tratada, e a invalidação do cache do `/geo/public` corria
   * ANTES da gravação — a leitura seguinte recolocava o dado antigo no cache.
   */
  async update(geo: Geolocation): Promise<void> {
    await this.repository.save(geo);
  }

  async EntityByTypeAndStatus(type: number, status: Status) {
    return this.repository
      .createQueryBuilder('entity')
      .where('entity.deletedAt IS NULL')
      .andWhere('entity.type = :type', { type })
      .andWhere('entity.status = :status', { status })
      .getCount();
  }

  async EntityWithReport(type: number) {
    return (
      this.repository
        .createQueryBuilder('entity')
        .where('entity.deletedAt IS NULL')
        .andWhere('entity.type = :type', { type })
        // se tem algum dos reports true
        .andWhere('entity.reportAddress = :reportAddress', {
          reportAddress: true,
        })
        .orWhere('entity.reportContact = :reportContact', {
          reportContact: true,
        })
        .orWhere('entity.reportOther = :reportOther', { reportOther: true })
        .getCount()
    );
  }

  async searchGeoByName(name: string): Promise<Geolocation[]> {
    return await this.repository
      .createQueryBuilder('geo')
      .select(['geo.id', 'geo.name'])
      .where('geo.name LIKE :name', {
        name: `%${name}%`,
      })
      .limit(10)
      .getMany();
  }

  /**
   * Aprovados, só com as colunas públicas (sem `logs`, sem `user*`). É a
   * fonte do `GET /geo/public` — o mapa da home e a busca.
   */
  async aprovadosPublicos(
    type?: TypeGeo,
  ): Promise<{ geo: Geolocation; confirmations: number }[]> {
    const qb = this.repository
      .createQueryBuilder('geo')
      .select(CAMPOS_PUBLICOS_GEO.map((c) => `geo.${c}`))
      /*
        Confirmações válidas (card 03) numa subconsulta correlacionada: uma
        query só, sem N+1. Não conta quem apagou a conta.
      */
      .addSelect(
        (sub) =>
          sub
            .select('COUNT(*)')
            .from('geo_confirmations', 'c')
            .innerJoin('users', 'u', 'u.id = c.user_id')
            .where('c.geo_id = geo.id')
            .andWhere('u.deleted_at IS NULL')
            .andWhere(
              CONDICAO_VALIDA.replace(
                'g.info_updated_at',
                'geo.info_updated_at',
              ),
            ),
        'confirmations',
      )
      .where('geo.status = :status', { status: Status.Approved })
      .andWhere('geo.deletedAt IS NULL')
      .orderBy('geo.name', 'ASC');
    if (type !== undefined) qb.andWhere('geo.type = :type', { type });
    const { entities, raw } = await qb.getRawAndEntities();
    const contagem = new Map(
      raw.map((r) => [r.geo_id as string, Number(r.confirmations) || 0]),
    );
    return entities.map((geo) => ({
      geo,
      confirmations: contagem.get(geo.id) ?? 0,
    }));
  }
}
