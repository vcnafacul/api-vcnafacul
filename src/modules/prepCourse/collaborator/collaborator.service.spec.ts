import { Test, TestingModule } from '@nestjs/testing';
import { Logger } from '@nestjs/common';
import { CollaboratorService } from './collaborator.service';
import { CollaboratorRepository } from './collaborator.repository';
import { CollaboratorFrenteRepository } from './collaborator-frente.repository';
import { PartnerPrepCourseService } from '../partnerPrepCourse/partner-prep-course.service';
import { RoleRepository } from 'src/modules/role/role.repository';
import { UserRepository } from 'src/modules/user/user.repository';
import { CacheService } from 'src/shared/modules/cache/cache.service';
import { EnvService } from 'src/shared/modules/env/env.service';
import { FrenteProxyService } from 'src/modules/simulado/frente/frente.service';
import { MateriaProxyService } from 'src/modules/simulado/materia/materia.service';
import { HttpException } from '@nestjs/common';
import { LogPartnerRepository } from '../partnerPrepCourse/log-partner/log-partner.repository';

describe('CollaboratorService — photo handling', () => {
  let service: CollaboratorService;
  let blobService: {
    uploadFile: jest.Mock;
    getFile: jest.Mock;
    deleteFile: jest.Mock;
  };
  let cache: { wrap: jest.Mock; set: jest.Mock; del: jest.Mock };
  let repository: {
    cursinhoDoColaborador: jest.Mock;
    findActiveByUserId: jest.Mock;
    findOneBy: jest.Mock;
    findOneParaAtivacao: jest.Mock;
    atualizarCampos: jest.Mock;
    inativar: jest.Mock;
    reativar: jest.Mock;
    naTravaDoUsuario: jest.Mock;
    representanteDoCursinho: jest.Mock;
    vinculosDoUsuario: jest.Mock;
    nomeDoOutroCursinhoAtivo: jest.Mock;
    deixarDeSerRepresentante: jest.Mock;
  };
  let partnerPrepCourseService: { getByUserId: jest.Mock };
  let userRepository: {
    findOneBy: jest.Mock;
    update: jest.Mock;
    definirPerfis: jest.Mock;
    definirPerfisNoEscopo: jest.Mock;
  };
  let roleRepository: { findOneBy: jest.Mock };
  let logPartnerRepository: { create: jest.Mock };
  let collaboratorFrenteRepository: { findByCollaboratorId: jest.Mock };

  beforeEach(async () => {
    blobService = {
      uploadFile: jest.fn(),
      getFile: jest.fn(),
      deleteFile: jest.fn(),
    };
    cache = { wrap: jest.fn(), set: jest.fn(), del: jest.fn() };
    repository = {
      findActiveByUserId: jest.fn(),
      findOneBy: jest.fn(),
      findOneParaAtivacao: jest.fn(),
      atualizarCampos: jest.fn(),
      // 066/07c: a transação só repassa um manager falso
      naTravaDoUsuario: jest.fn(async (_u, fn) => fn({})),
      inativar: jest.fn().mockResolvedValue([]),
      representanteDoCursinho: jest.fn().mockResolvedValue('rep'),
      deixarDeSerRepresentante: jest.fn().mockResolvedValue(false),
      vinculosDoUsuario: jest.fn().mockResolvedValue([]),
      nomeDoOutroCursinhoAtivo: jest.fn().mockResolvedValue('Cursinho B'),
      // devolve os perfis que ficaram — aqui, só os pedidos
      reativar: jest.fn(async (_m, _e, ids: string[]) =>
        ids.length
          ? ids.map((id) => ({
              id,
              name: id === 'r-prof' ? 'Professor' : id,
            }))
          : null,
      ),
      cursinhoDoColaborador: jest.fn().mockResolvedValue('cursinho-A'),
    };
    partnerPrepCourseService = {
      getByUserId: jest.fn().mockResolvedValue({ id: 'cursinho-A' }),
    };
    // Por padrão quem pede é o admin do cursinho.
    userRepository = {
      findOneBy: jest.fn().mockResolvedValue({
        id: 'gestor',
        roles: [{ gerenciarPermissoesCursinho: true }],
      }),
      update: jest.fn(),
      definirPerfis: jest.fn(),
      // 066/07c: devolve os perfis que ficaram — aqui, só os pedidos
      definirPerfisNoEscopo: jest.fn(async (_u, _e, ids: string[]) =>
        ids.map((id) => ({ id, name: id === 'r-prof' ? 'Professor' : id })),
      ),
    };
    roleRepository = {
      findOneBy: jest.fn().mockResolvedValue({ id: 'r-aluno', name: 'aluno' }),
    };
    logPartnerRepository = { create: jest.fn() };
    collaboratorFrenteRepository = {
      findByCollaboratorId: jest.fn().mockResolvedValue([]),
    };

    const moduleRef: TestingModule = await Test.createTestingModule({
      providers: [
        CollaboratorService,
        { provide: CollaboratorRepository, useValue: repository },
        {
          provide: PartnerPrepCourseService,
          useValue: partnerPrepCourseService,
        },
        {
          provide: EnvService,
          useValue: {
            get: (k: string) => (k === 'BUCKET_DOC' ? 'docs-bucket' : ''),
          },
        },
        { provide: RoleRepository, useValue: roleRepository },
        { provide: UserRepository, useValue: userRepository },
        { provide: 'BlobService', useValue: blobService },
        { provide: CacheService, useValue: cache },
        {
          provide: CollaboratorFrenteRepository,
          useValue: collaboratorFrenteRepository,
        },
        { provide: FrenteProxyService, useValue: {} },
        { provide: MateriaProxyService, useValue: {} },
        { provide: LogPartnerRepository, useValue: logPartnerRepository },
      ],
    }).compile();

    service = moduleRef.get(CollaboratorService);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  describe('uploadImage (self)', () => {
    it('replaces an existing photo: deletes old blob, invalidates cache, uploads new, sets cache', async () => {
      const collaborator: any = { id: 'c-1', photo: 'old-key.jpg' };
      repository.findActiveByUserId.mockResolvedValue(collaborator);
      blobService.uploadFile.mockResolvedValue('new-key.jpg');
      blobService.getFile.mockResolvedValue({
        buffer: 'b64',
        contentType: 'image/jpeg',
      });

      const file: any = {
        originalname: 'a.jpg',
        mimetype: 'image/jpeg',
        buffer: Buffer.from('x'),
      };
      const result = await service.uploadImage(file, 'user-1');

      expect(blobService.deleteFile).toHaveBeenCalledWith(
        'old-key.jpg',
        'docs-bucket',
      );
      expect(cache.del).toHaveBeenCalledWith('collaborator:photo:old-key.jpg');
      expect(blobService.uploadFile).toHaveBeenCalledWith(
        file,
        'docs-bucket',
        undefined,
        'collaborators',
      );
      expect(repository.atualizarCampos).toHaveBeenCalledWith(
        expect.any(String),
        { photo: 'new-key.jpg' },
      );
      expect(cache.set).toHaveBeenCalledWith(
        'collaborator:photo:new-key.jpg',
        { buffer: 'b64', contentType: 'image/jpeg' },
        1000 * 60 * 60 * 24 * 30, // 30 days
      );
      expect(result).toBe('new-key.jpg');
    });

    it('uploads when there is no prior photo: skips delete + cache.del', async () => {
      const collaborator: any = { id: 'c-2', photo: null };
      repository.findActiveByUserId.mockResolvedValue(collaborator);
      blobService.uploadFile.mockResolvedValue('first-key.jpg');
      blobService.getFile.mockResolvedValue({
        buffer: 'b64',
        contentType: 'image/jpeg',
      });

      const file: any = {
        originalname: 'a.jpg',
        mimetype: 'image/jpeg',
        buffer: Buffer.from('x'),
      };
      await service.uploadImage(file, 'user-2');

      expect(blobService.deleteFile).not.toHaveBeenCalled();
      // Sem foto antiga, nada de foto sai do cache (o `del` da página, sim).
      expect(
        cache.del.mock.calls.filter(([k]) =>
          k.startsWith('collaborator:photo:'),
        ),
      ).toEqual([]);
      expect(blobService.uploadFile).toHaveBeenCalledWith(
        file,
        'docs-bucket',
        undefined,
        'collaborators',
      );
      expect(cache.set).toHaveBeenCalled();
    });

    it('throws HttpException 400 when uploadFile returns falsy', async () => {
      const collaborator: any = { id: 'c-3', photo: null };
      repository.findActiveByUserId.mockResolvedValue(collaborator);
      blobService.uploadFile.mockResolvedValue(undefined);

      const file: any = {
        originalname: 'a.jpg',
        mimetype: 'image/jpeg',
        buffer: Buffer.from('x'),
      };
      await expect(service.uploadImage(file, 'user-3')).rejects.toThrow(
        'error to upload file',
      );
    });

    it('uses 30-day TTL on cache.set after upload', async () => {
      const collaborator: any = { id: 'c-ttl', photo: null };
      repository.findActiveByUserId.mockResolvedValue(collaborator);
      blobService.uploadFile.mockResolvedValue('ttl-key.jpg');
      blobService.getFile.mockResolvedValue({
        buffer: 'b64',
        contentType: 'image/jpeg',
      });

      const file: any = {
        originalname: 'a.jpg',
        mimetype: 'image/jpeg',
        buffer: Buffer.from('x'),
      };
      await service.uploadImage(file, 'user-ttl');

      expect(cache.set).toHaveBeenCalledWith(
        'collaborator:photo:ttl-key.jpg',
        { buffer: 'b64', contentType: 'image/jpeg' },
        1000 * 60 * 60 * 24 * 30,
      );
    });

    it('continues upload when deleting old blob fails (best-effort)', async () => {
      const collaborator: any = { id: 'c-4', photo: 'old.jpg' };
      repository.findActiveByUserId.mockResolvedValue(collaborator);
      blobService.deleteFile.mockRejectedValue(new Error('boom'));
      blobService.uploadFile.mockResolvedValue('new.jpg');
      blobService.getFile.mockResolvedValue({
        buffer: 'b64',
        contentType: 'image/jpeg',
      });

      const file: any = {
        originalname: 'a.jpg',
        mimetype: 'image/jpeg',
        buffer: Buffer.from('x'),
      };
      const result = await service.uploadImage(file, 'user-4');
      expect(result).toBe('new.jpg');
    });
  });

  describe('uploadImageByCollaboratorId (admin)', () => {
    it('throws 404 when collaborator id is unknown', async () => {
      repository.findOneBy.mockResolvedValue(null);
      const file: any = {
        originalname: 'a.jpg',
        mimetype: 'image/jpeg',
        buffer: Buffer.from('x'),
      };
      await expect(
        service.uploadImageByCollaboratorId(file, 'missing-id'),
      ).rejects.toMatchObject({
        status: 404,
        message: 'Collaborator not found',
      });
    });

    it('delegates to replacePhoto when collaborator exists', async () => {
      const collaborator: any = { id: 'c-9', photo: null };
      repository.findOneBy.mockResolvedValue(collaborator);
      blobService.uploadFile.mockResolvedValue('admin-key.jpg');
      blobService.getFile.mockResolvedValue({
        buffer: 'b64',
        contentType: 'image/jpeg',
      });

      const file: any = {
        originalname: 'a.jpg',
        mimetype: 'image/jpeg',
        buffer: Buffer.from('x'),
      };
      const result = await service.uploadImageByCollaboratorId(file, 'c-9');

      expect(repository.findOneBy).toHaveBeenCalledWith({ id: 'c-9' });
      expect(blobService.uploadFile).toHaveBeenCalledWith(
        file,
        'docs-bucket',
        undefined,
        'collaborators',
      );
      expect(repository.atualizarCampos).toHaveBeenCalledWith('c-9', {
        photo: 'admin-key.jpg',
      });
      expect(result).toBe('admin-key.jpg');
    });
  });

  describe('removeImageByCollaboratorId (admin)', () => {
    it('throws 404 when collaborator id is unknown', async () => {
      repository.findOneBy.mockResolvedValue(null);
      await expect(
        service.removeImageByCollaboratorId('missing-id'),
      ).rejects.toMatchObject({ status: 404 });
    });

    it('deletes the blob, invalidates cache and clears the photo', async () => {
      const collaborator: any = { id: 'c-10', photo: 'collaborators/x.jpg' };
      repository.findOneBy.mockResolvedValue(collaborator);

      await expect(service.removeImageByCollaboratorId('c-10')).resolves.toBe(
        true,
      );

      expect(blobService.deleteFile).toHaveBeenCalledWith(
        'collaborators/x.jpg',
        'docs-bucket',
      );
      expect(cache.del).toHaveBeenCalledWith(
        'collaborator:photo:collaborators/x.jpg',
      );
      expect(repository.atualizarCampos).toHaveBeenCalledWith('c-10', {
        photo: null,
      });
    });

    it('is a no-op when the collaborator has no photo', async () => {
      repository.findOneBy.mockResolvedValue({ id: 'c-11', photo: null });
      await expect(service.removeImageByCollaboratorId('c-11')).resolves.toBe(
        true,
      );
      expect(blobService.deleteFile).not.toHaveBeenCalled();
      expect(repository.atualizarCampos).not.toHaveBeenCalled();
    });
  });

  describe('getPhoto', () => {
    it('wraps cache with 30-day TTL', async () => {
      cache.wrap.mockResolvedValue({
        buffer: 'b64',
        contentType: 'image/jpeg',
      });
      await service.getPhoto('some-key.jpg');
      expect(cache.wrap).toHaveBeenCalledWith(
        'collaborator:photo:some-key.jpg',
        expect.any(Function),
        1000 * 60 * 60 * 24 * 30,
      );
    });
  });

  describe('cache da página pública do cursinho (tickets/025)', () => {
    const chave = 'cursinho:colaboradores:cursinho-A';

    it('ativar/desativar limpa a lista de colaboradores da página', async () => {
      repository.findOneParaAtivacao.mockResolvedValue({
        id: 'c-1',
        actived: false,
        partnerPrepCourse: { id: 'cursinho-A' },
        user: { id: 'u', roles: [] },
      });
      await service.changeActive('c-1', 'gestor');
      expect(repository.cursinhoDoColaborador).toHaveBeenCalledWith('c-1');
      expect(cache.del).toHaveBeenCalledWith(chave);
    });

    it('trocar a descrição também limpa', async () => {
      repository.findOneBy.mockResolvedValue({ id: 'c-1', description: '' });
      await service.changeDescription('c-1', 'gestor', 'Coordenação');
      // só a descrição: gravar a entidade inteira desfaria um nome recém-mudado
      expect(repository.atualizarCampos).toHaveBeenCalledWith('c-1', {
        description: 'Coordenação',
      });
      expect(cache.del).toHaveBeenCalledWith(chave);
    });

    it('trocar a foto também limpa', async () => {
      repository.findActiveByUserId.mockResolvedValue({
        id: 'c-1',
        photo: null,
      });
      blobService.uploadFile.mockResolvedValue('nova.jpg');
      blobService.getFile.mockResolvedValue({
        buffer: 'b',
        contentType: 'image/jpeg',
      });
      await service.uploadImage(
        {
          originalname: 'a.jpg',
          mimetype: 'image/jpeg',
          buffer: Buffer.from('x'),
        } as never,
        'u',
      );
      expect(cache.del).toHaveBeenCalledWith(chave);
    });

    it('falha ao limpar o cache não derruba a ação', async () => {
      repository.findOneBy.mockResolvedValue({ id: 'c-1', description: '' });
      // 1ª chamada: escopo; 2ª: limpar o cache, que falha.
      repository.cursinhoDoColaborador
        .mockResolvedValueOnce('cursinho-A')
        .mockRejectedValueOnce(new Error('db'));
      await expect(
        service.changeDescription('c-1', 'gestor', 'x'),
      ).resolves.toBeDefined();
    });
  });

  describe('ativar e inativar (tickets-documentacao, card 02)', () => {
    const funcaoProfessor = {
      id: 'r-prof',
      name: 'Professor',
      gerenciarPermissoesCursinho: false,
      partnerPrepCourse: { id: 'cursinho-A' },
    };
    const funcaoAdmin = {
      ...funcaoProfessor,
      id: 'r-admin',
      name: 'Coordenação',
      gerenciarPermissoesCursinho: true,
    };
    const colaborador = (over: Record<string, unknown> = {}): any => ({
      id: 'c-1',
      actived: true,
      partnerPrepCourse: { id: 'cursinho-A' },
      // tickets/074 06: o nome do log é o do colaborador, não o da conta
      firstName: 'Ana',
      lastName: 'Lima',
      user: {
        id: 'u-1',
        firstName: 'Conta',
        lastName: 'Outra',
        roles: [funcaoProfessor],
      },
      ...over,
    });
    const quemPedeNaoAdmin = () =>
      userRepository.findOneBy.mockResolvedValue({
        id: 'gestor',
        roles: [{ gerenciarPermissoesCursinho: false }],
      });
    const erro = async (p: Promise<unknown>) => {
      try {
        await p;
      } catch (e) {
        return e as HttpException;
      }
      throw new Error('não lançou');
    };

    it('066/07c: inativar guarda as funções DO CURSINHO e tira só elas', async () => {
      const c = colaborador();
      repository.findOneParaAtivacao.mockResolvedValue(c);

      const r = await service.changeActive('c-1', 'gestor', false);

      expect(repository.naTravaDoUsuario).toHaveBeenCalledWith(
        'u-1',
        expect.any(Function),
      );
      expect(repository.inativar).toHaveBeenCalledWith(
        {},
        { collaboratorId: 'c-1', userId: 'u-1', cursinhoId: 'cursinho-A' },
        ['r-prof'],
      );
      expect(c.user.roles).toEqual([]);
      expect(r).toEqual({
        id: 'c-1',
        actived: false,
        // nunca `null`: o client lê `role.name` sem `?.`
        roles: [],
        funcaoRestaurada: false,
      });
      expect(logPartnerRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          partnerId: 'cursinho-A',
          description: 'Colaborador Ana Lima inativado',
        }),
      );
    });

    it('reativar devolve as funções guardadas e limpa a lista', async () => {
      const c = colaborador({
        actived: false,
        rolesBeforeInactive: [funcaoProfessor],
        user: { id: 'u-1', firstName: 'Ana', lastName: 'Lima', roles: [] },
      });
      repository.findOneParaAtivacao.mockResolvedValue(c);

      const r = await service.changeActive('c-1', 'gestor', true);

      expect(repository.reativar).toHaveBeenCalledWith(
        {},
        { collaboratorId: 'c-1', userId: 'u-1', cursinhoId: 'cursinho-A' },
        ['r-prof'],
      );
      expect(r).toMatchObject({
        actived: true,
        funcaoRestaurada: true,
      });
    });

    it('reativar sem função guardada (inativado antes desta versão) segue como aluno', async () => {
      const c = colaborador({
        actived: false,
        user: {
          id: 'u-1',
          firstName: 'Ana',
          lastName: 'Lima',
          roles: [{ id: 'r-aluno', name: 'aluno' }],
        },
      });
      repository.findOneParaAtivacao.mockResolvedValue(c);

      const r = await service.changeActive('c-1', 'gestor', true);

      expect(r).toMatchObject({ actived: true, funcaoRestaurada: false });
      expect(r.roles).toEqual([{ id: 'r-aluno', name: 'aluno' }]);
      expect(r).not.toHaveProperty('role'); // 066/09b: só a lista
      expect(repository.reativar).toHaveBeenCalledWith(
        {},
        expect.anything(),
        [],
      );
    });

    it('função guardada de fora do cursinho não volta', async () => {
      const c = colaborador({
        actived: false,
        rolesBeforeInactive: [{ ...funcaoProfessor, partnerPrepCourse: null }],
        user: {
          id: 'u-1',
          firstName: 'Ana',
          lastName: 'Lima',
          roles: [{ id: 'r-aluno', name: 'aluno' }],
        },
      });
      repository.findOneParaAtivacao.mockResolvedValue(c);

      const r = await service.changeActive('c-1', 'gestor', true);

      expect(r.funcaoRestaurada).toBe(false);
      expect(r.roles.map((x) => x.name)).toEqual(['aluno']);
    });

    it('sem `actived` alterna (client antigo)', async () => {
      repository.findOneParaAtivacao.mockResolvedValue(colaborador());
      expect((await service.changeActive('c-1', 'gestor')).actived).toBe(false);
    });

    it('pedir o estado atual não muda nada', async () => {
      repository.findOneParaAtivacao.mockResolvedValue(colaborador());
      const r = await service.changeActive('c-1', 'gestor', true);
      expect(r.actived).toBe(true);
      expect(repository.inativar).not.toHaveBeenCalled();
      expect(repository.reativar).not.toHaveBeenCalled();
      expect(logPartnerRepository.create).not.toHaveBeenCalled();
    });

    it('colaborador de outro cursinho → 403, sem gravar nada', async () => {
      repository.findOneParaAtivacao.mockResolvedValue(
        colaborador({ partnerPrepCourse: { id: 'cursinho-B' } }),
      );
      const e = await erro(service.changeActive('c-1', 'gestor', false));
      expect(e.getStatus()).toBe(403);
      expect(e.message).toBe('Esta pessoa não é colaboradora deste cursinho.');
      expect(repository.inativar).not.toHaveBeenCalled();
    });

    it('colaborador inexistente → 404', async () => {
      repository.findOneParaAtivacao.mockResolvedValue(null);
      const e = await erro(service.changeActive('c-x', 'gestor', false));
      expect(e.getStatus()).toBe(404);
    });

    it('ninguém inativa a si mesmo, nem o admin → 403', async () => {
      repository.findOneParaAtivacao.mockResolvedValue(
        colaborador({
          user: {
            id: 'gestor',
            firstName: 'G',
            lastName: 'G',
            roles: [funcaoAdmin],
          },
        }),
      );
      const e = await erro(service.changeActive('c-1', 'gestor', false));
      expect(e.getStatus()).toBe(403);
      expect(e.message).toBe('Você não pode inativar o seu próprio cadastro.');
    });

    it('não-admin não inativa o admin do cursinho → 403', async () => {
      quemPedeNaoAdmin();
      repository.findOneParaAtivacao.mockResolvedValue(
        colaborador({
          user: {
            id: 'u-1',
            firstName: 'A',
            lastName: 'L',
            roles: [funcaoAdmin],
          },
        }),
      );
      const e = await erro(service.changeActive('c-1', 'gestor', false));
      expect(e.getStatus()).toBe(403);
      expect(e.message).toBe(
        'Só o administrador do cursinho pode inativar ou reativar outro administrador.',
      );
    });

    it('não-admin não reativa quem volta como admin → 403', async () => {
      quemPedeNaoAdmin();
      repository.findOneParaAtivacao.mockResolvedValue(
        colaborador({
          actived: false,
          rolesBeforeInactive: [funcaoAdmin],
          user: {
            id: 'u-1',
            firstName: 'A',
            lastName: 'L',
            roles: [{ id: 'r-aluno', name: 'aluno' }],
          },
        }),
      );
      const e = await erro(service.changeActive('c-1', 'gestor', true));
      expect(e.getStatus()).toBe(403);
    });

    it('não-admin inativa e reativa colaborador comum', async () => {
      quemPedeNaoAdmin();
      repository.findOneParaAtivacao.mockResolvedValue(colaborador());
      expect((await service.changeActive('c-1', 'gestor', false)).actived).toBe(
        false,
      );
      repository.findOneParaAtivacao.mockResolvedValue(
        colaborador({
          actived: false,
          rolesBeforeInactive: [funcaoProfessor],
          user: { id: 'u-1', firstName: 'A', lastName: 'L', roles: [] },
        }),
      );
      const r = await service.changeActive('c-1', 'gestor', true);
      expect(r).toMatchObject({ actived: true, funcaoRestaurada: true });
    });

    it('⚠️ 066/07c (D6): inativar mantém o perfil de plataforma; reativar devolve as DUAS do cursinho', async () => {
      const monitor = { ...funcaoProfessor, id: 'r-mon', name: 'Monitor' };
      const plataforma = {
        id: 'r-plat',
        name: 'Revisor',
        partnerPrepCourse: null,
      };
      const c = colaborador({
        user: {
          id: 'u-1',
          firstName: 'A',
          lastName: 'L',
          roles: [funcaoProfessor, monitor, plataforma],
        },
      });
      repository.findOneParaAtivacao.mockResolvedValue(c);
      await service.changeActive('c-1', 'gestor', false);
      // guarda só as do cursinho; a troca é no escopo do cursinho (fica a de plataforma)
      expect(repository.inativar).toHaveBeenCalledWith(
        {},
        expect.objectContaining({ cursinhoId: 'cursinho-A' }),
        ['r-prof', 'r-mon'],
      );

      repository.findOneParaAtivacao.mockResolvedValue(
        colaborador({
          actived: false,
          rolesBeforeInactive: [funcaoProfessor, monitor],
          user: {
            id: 'u-1',
            firstName: 'A',
            lastName: 'L',
            roles: [plataforma],
          },
        }),
      );
      const r = await service.changeActive('c-1', 'gestor', true);
      expect(repository.reativar).toHaveBeenLastCalledWith(
        {},
        expect.anything(),
        ['r-prof', 'r-mon'],
      );
      expect(r.funcaoRestaurada).toBe(true);
      expect(logPartnerRepository.create).toHaveBeenLastCalledWith(
        expect.objectContaining({
          description:
            'Colaborador Ana Lima reativado com as funções "Monitor", "Professor"',
        }),
      );
    });

    it('⚠️ 066/07c: renomear uma guardada (a principal por nome deixa de ser a coluna) não perde a lista', async () => {
      const zelador = { ...funcaoProfessor, id: 'r-mon', name: 'Zelador' };
      repository.findOneParaAtivacao.mockResolvedValue(
        colaborador({
          actived: false,
          rolesBeforeInactive: [funcaoProfessor, zelador],
          user: { id: 'u-1', firstName: 'A', lastName: 'L', roles: [] },
        }),
      );
      await service.changeActive('c-1', 'gestor', true);
      expect(repository.reativar).toHaveBeenCalledWith({}, expect.anything(), [
        'r-prof',
        'r-mon',
      ]);
    });

    it('066/07c: clique duplo — outro pedido igual já inativou → devolve o estado, sem gravar nem log', async () => {
      repository.findOneParaAtivacao
        .mockResolvedValueOnce(colaborador())
        .mockResolvedValueOnce(colaborador({ actived: false }));
      const r = await service.changeActive('c-1', 'gestor', false);
      expect(r.actived).toBe(false);
      expect(repository.inativar).not.toHaveBeenCalled();
      expect(logPartnerRepository.create).not.toHaveBeenCalled();
    });

    it('⚠️ 066/07c: excluído entre a leitura e a trava → 409, sem gravar', async () => {
      repository.findOneParaAtivacao
        .mockResolvedValueOnce(colaborador())
        .mockResolvedValueOnce(null);
      const e = await erro(service.changeActive('c-1', 'gestor', false));
      expect(e.getStatus()).toBe(409);
      expect(repository.inativar).not.toHaveBeenCalled();
    });

    describe('ativa em outro cursinho (077/02)', () => {
      beforeEach(() =>
        repository.findOneParaAtivacao.mockResolvedValue(
          colaborador({ actived: false }),
        ),
      );

      it('⚠️ reativar → 409, sem gravar nem log', async () => {
        repository.vinculosDoUsuario.mockResolvedValue([
          { id: 'c-1', cursinhoId: 'cursinho-A', ativo: false },
          { id: 'c-2', cursinhoId: 'cursinho-B', ativo: true },
        ]);
        const e = await erro(service.changeActive('c-1', 'gestor', true));
        expect(e.getStatus()).toBe(409);
        // 077/03: com o código e o nome, para a tela avisar
        expect(e.getResponse()).toEqual({
          code: 'ACTIVE_IN_ANOTHER_PREP_COURSE',
          prepCourseName: 'Cursinho B',
          message:
            'Esta pessoa já é colaboradora ativa em outro cursinho: Cursinho B.',
        });
        expect(repository.reativar).not.toHaveBeenCalled();
        expect(logPartnerRepository.create).not.toHaveBeenCalled();
      });

      it('o índice recusou (vínculo gravado sem a trava) → o mesmo 409', async () => {
        repository.reativar.mockRejectedValue({ code: 'ER_DUP_ENTRY' });
        const e = await erro(service.changeActive('c-1', 'gestor', true));
        expect(e.getStatus()).toBe(409);
        expect((e.getResponse() as any).prepCourseName).toBe('Cursinho B');
      });

      it('o outro vínculo sumiu antes de ler o nome: mensagem sem ele', async () => {
        repository.reativar.mockRejectedValue({ code: 'ER_DUP_ENTRY' });
        repository.nomeDoOutroCursinhoAtivo.mockResolvedValue(null);
        const e = await erro(service.changeActive('c-1', 'gestor', true));
        expect(e.message).toBe(
          'Esta pessoa já é colaboradora ativa de outro cursinho.',
        );
      });

      it('inativa também no outro: reativa', async () => {
        repository.vinculosDoUsuario.mockResolvedValue([
          { id: 'c-1', cursinhoId: 'cursinho-A', ativo: false },
          { id: 'c-2', cursinhoId: 'cursinho-B', ativo: false },
        ]);
        const r = await service.changeActive('c-1', 'gestor', true);
        expect(r.actived).toBe(true);
      });
    });

    it('⚠️ 077/04: o alvo virou representante entre a leitura e a trava → 403, sem gravar', async () => {
      repository.findOneParaAtivacao.mockResolvedValue(colaborador());
      repository.representanteDoCursinho
        .mockResolvedValueOnce('rep')
        .mockResolvedValueOnce('u-1');
      const e = await erro(service.changeActive('c-1', 'gestor', false));
      expect(e.getStatus()).toBe(403);
      expect(repository.inativar).not.toHaveBeenCalled();
    });

    it('⚠️ 066/07c: o alvo virou admin entre a leitura e a trava → quem não é admin recebe 403, sem gravar', async () => {
      quemPedeNaoAdmin();
      repository.findOneParaAtivacao
        .mockResolvedValueOnce(colaborador())
        .mockResolvedValueOnce(
          colaborador({
            user: {
              id: 'u-1',
              firstName: 'A',
              lastName: 'L',
              roles: [funcaoProfessor, funcaoAdmin],
            },
          }),
        );
      const e = await erro(service.changeActive('c-1', 'gestor', false));
      expect(e.getStatus()).toBe(403);
      expect(repository.inativar).not.toHaveBeenCalled();
    });

    it('⚠️ 066/07c: não-admin não reativa quem tem UMA guardada de admin (não a principal)', async () => {
      quemPedeNaoAdmin();
      repository.findOneParaAtivacao.mockResolvedValue(
        colaborador({
          actived: false,
          rolesBeforeInactive: [
            { ...funcaoProfessor, name: 'A-Professor' },
            { ...funcaoAdmin, name: 'Z-Coordenação' },
          ],
          user: { id: 'u-1', firstName: 'A', lastName: 'L', roles: [] },
        }),
      );
      const e = await erro(service.changeActive('c-1', 'gestor', true));
      expect(e.getStatus()).toBe(403);
    });

    it('descrição de colaborador de outro cursinho → 404, sem gravar', async () => {
      repository.findOneBy.mockResolvedValue({ id: 'c-1', description: '' });
      repository.cursinhoDoColaborador.mockResolvedValue('cursinho-B');
      const e = await erro(service.changeDescription('c-1', 'gestor', 'x'));
      expect(e.getStatus()).toBe(404);
      expect(repository.atualizarCampos).not.toHaveBeenCalled();
    });
  });

  describe('excluir (tickets/040, card 04)', () => {
    const funcaoProfessor = {
      id: 'r-prof',
      name: 'Professor',
      gerenciarPermissoesCursinho: false,
      // 066/07c: o que se guarda são as funções DESTE cursinho
      partnerPrepCourse: { id: 'cursinho-A' },
    };
    const funcaoAdmin = {
      ...funcaoProfessor,
      id: 'r-admin',
      gerenciarPermissoesCursinho: true,
    };
    const colaborador = (over: Record<string, unknown> = {}): any => ({
      id: 'c-1',
      actived: true,
      partnerPrepCourse: { id: 'cursinho-A' },
      // tickets/074 06: o nome do log é o do colaborador, não o da conta
      firstName: 'Ana',
      lastName: 'Lima',
      user: {
        id: 'u-1',
        firstName: 'Conta',
        lastName: 'Outra',
        roles: [funcaoProfessor],
      },
      ...over,
    });
    const repo = () => repository as any;
    const status = async (p: Promise<unknown>) => {
      try {
        await p;
      } catch (e) {
        return (e as HttpException).getStatus();
      }
      throw new Error('não lançou');
    };

    beforeEach(() => {
      repo().excluir = jest.fn(async (e: any) => !!e.roleId);
      repo().representanteDoCursinho = jest.fn().mockResolvedValue('rep');
      (roleRepository as any).findRecommended = jest
        .fn()
        .mockResolvedValue([{ id: 'r-revisor', name: 'Revisor' }]);
      roleRepository.findOneBy.mockImplementation(async (w: any) =>
        w.name === 'aluno'
          ? { id: 'r-aluno', name: 'aluno' }
          : { id: w.id, name: 'Revisor' },
      );
      repository.findOneParaAtivacao.mockResolvedValue(colaborador());
    });

    it('066/05a: sem perfil recomendado: sai sem perfil, guarda a função atual e quem excluiu', async () => {
      const r = await service.excluir('c-1', 'gestor');
      // o client monta a mensagem com `role.name`: nunca `null`
      expect(r.role).toEqual({ id: null, name: 'Sem perfil' });
      expect(repo().excluir).toHaveBeenCalledWith({
        collaboratorId: 'c-1',
        userId: 'u-1',
        cursinhoId: 'cursinho-A',
        roleId: null,
        funcoesAnterioresIds: ['r-prof'],
        excluidoPorId: 'gestor',
      });
      expect(cache.del).toHaveBeenCalled();
      expect(logPartnerRepository.create).toHaveBeenCalled();
    });

    it('com perfil recomendado: recebe o perfil', async () => {
      const r = await service.excluir('c-1', 'gestor', 'r-revisor');
      expect(r.role.id).toBe('r-revisor');
      expect(repo().excluir).toHaveBeenCalledWith(
        expect.objectContaining({ roleId: 'r-revisor' }),
      );
    });

    it('⚠️ 077/02: perfil não concedido (ativa em outro): a resposta e o log dizem sem perfil', async () => {
      repo().excluir.mockResolvedValue(false);
      const r = await service.excluir('c-1', 'gestor', 'r-revisor');
      expect(r.role).toEqual({ id: null, name: 'Sem perfil' });
      expect(logPartnerRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          description: expect.stringContaining('sem perfil depois da saída'),
        }),
      );
    });

    it('perfil fora dos recomendados → 400, sem excluir', async () => {
      expect(await status(service.excluir('c-1', 'gestor', 'r-admin'))).toBe(
        400,
      );
      expect(repo().excluir).not.toHaveBeenCalled();
    });

    it('⚠️ 066/07c: inativo com [A-Professor, Z-admin] guardadas — não-admin 403; admin guarda as duas', async () => {
      const aProf = { ...funcaoProfessor, name: 'A-Professor' };
      const zAdmin = { ...funcaoAdmin, name: 'Z-Coordenação' };
      const inativo = () =>
        colaborador({
          actived: false,
          rolesBeforeInactive: [aProf, zAdmin],
          user: { id: 'u-1', firstName: 'A', lastName: 'L', roles: [] },
        });
      userRepository.findOneBy.mockResolvedValueOnce({
        id: 'gestor',
        roles: [{ gerenciarPermissoesCursinho: false }],
      });
      repository.findOneParaAtivacao.mockResolvedValue(inativo());
      const e = await status(service.excluir('c-1', 'gestor'));
      expect(e).toBe(403);
      expect(repo().excluir).not.toHaveBeenCalled();

      await service.excluir('c-1', 'gestor');
      expect(repo().excluir).toHaveBeenCalledWith(
        expect.objectContaining({
          funcoesAnterioresIds: ['r-prof', 'r-admin'],
        }),
      );
    });

    it('inativo: a função guardada é a de antes da inativação', async () => {
      repository.findOneParaAtivacao.mockResolvedValue(
        colaborador({
          actived: false,
          rolesBeforeInactive: [funcaoProfessor],
          user: {
            id: 'u-1',
            firstName: 'A',
            lastName: 'L',
            roles: [{ id: 'r-aluno' }],
          },
        }),
      );
      await service.excluir('c-1', 'gestor');
      expect(repo().excluir).toHaveBeenCalledWith(
        expect.objectContaining({ funcoesAnterioresIds: ['r-prof'] }),
      );
    });

    it.each([
      [
        'de outro cursinho (ou já excluído) → 404',
        { partnerPrepCourse: { id: 'cursinho-B' } },
        404,
      ],
      [
        'a si mesmo → 403',
        { user: { id: 'gestor', roles: [funcaoProfessor] } },
        403,
      ],
      [
        'o representante → 403',
        { user: { id: 'rep', roles: [funcaoProfessor] } },
        403,
      ],
    ])('%s', async (_, over, esperado) => {
      repository.findOneParaAtivacao.mockResolvedValue(colaborador(over));
      expect(await status(service.excluir('c-1', 'gestor'))).toBe(esperado);
      expect(repo().excluir).not.toHaveBeenCalled();
    });

    it('não encontrado → 404', async () => {
      repository.findOneParaAtivacao.mockResolvedValue(null);
      expect(await status(service.excluir('x', 'gestor'))).toBe(404);
    });

    it('admin do cursinho só sai por outro admin', async () => {
      repository.findOneParaAtivacao.mockResolvedValue(
        colaborador({ user: { id: 'u-1', roles: [funcaoAdmin] } }),
      );
      userRepository.findOneBy.mockResolvedValue({
        id: 'gestor',
        roles: [{ gerenciarPermissoesCursinho: false }],
      });
      expect(await status(service.excluir('c-1', 'gestor'))).toBe(403);
    });
  });

  describe('ex-membros (tickets/040, card 05)', () => {
    it('lista do cursinho de quem pede, com nome social e sem contato', async () => {
      (repository as any).findExMembros = jest.fn().mockResolvedValue([
        [
          {
            id: 'c-1',
            photo: 'collaborators/x.webp',
            createdAt: new Date('2025-01-01'),
            deletedAt: new Date('2026-06-01'),
            firstName: 'Caio',
            lastName: 'Lima',
            socialName: 'Cai',
            useSocialName: true,
            phone: '11900000000',
            rolesBeforeInactive: [{ id: 'r-prof', name: 'Professor' }],
            roleGiven: { name: 'Revisor' },
            excludedBy: { id: 'gestor' },
          },
        ],
        1,
      ]);

      (repository as any).nomesNoCursinho = jest
        .fn()
        .mockResolvedValue(new Map([['gestor', 'Gestor G']]));

      const r = await service.getExMembros('gestor', 1, 25);

      expect((repository as any).nomesNoCursinho).toHaveBeenCalledWith(
        ['gestor'],
        'cursinho-A',
      );

      expect((repository as any).findExMembros).toHaveBeenCalledWith(
        'cursinho-A',
        1,
        25,
      );
      expect(r.totalItems).toBe(1);
      expect(r.data[0]).toEqual({
        id: 'c-1',
        nome: 'Cai Lima',
        foto: 'collaborators/x.webp',
        entrada: new Date('2025-01-01'),
        saida: new Date('2026-06-01'),
        funcoesQueTinha: ['Professor'],
        funcaoDada: 'Revisor',
        excluidoPor: 'Gestor G',
      });
    });
  });

  describe('frentes do colaborador (tickets-documentacao, card 42)', () => {
    it('⚠️ 077/02: salvar as frentes limpa o dashboard do vínculo', async () => {
      const frentes = (service as any).collaboratorFrenteRepository;
      frentes.deleteByCollaboratorId = jest.fn();
      frentes.createMany = jest.fn();
      await service.updateFrentes('c-1', ['f1']);
      // por extenso: a mesma chave que o dashboard lê
      expect(cache.del).toHaveBeenCalledWith('dashboard:collab:c-1:cursinho-A');
    });

    it('do próprio cursinho: devolve as frentes', async () => {
      await expect(
        service.getEnrichedFrentes('c-1', 'gestor'),
      ).resolves.toEqual({ collaboratorId: 'c-1', frentes: [], materias: [] });
      expect(repository.cursinhoDoColaborador).toHaveBeenCalledWith('c-1');
    });

    it('de outro cursinho (ou inexistente): 404 sem ler nada', async () => {
      repository.cursinhoDoColaborador.mockResolvedValue('cursinho-B');
      await expect(
        service.getEnrichedFrentes('c-1', 'gestor'),
      ).rejects.toMatchObject({ status: 404 });
      repository.cursinhoDoColaborador.mockResolvedValue(null);
      await expect(
        service.getEnrichedFrentes('c-x', 'gestor'),
      ).rejects.toMatchObject({ status: 404 });
      expect(
        collaboratorFrenteRepository.findByCollaboratorId,
      ).not.toHaveBeenCalled();
    });
  });
});
