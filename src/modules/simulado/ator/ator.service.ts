import { Injectable } from '@nestjs/common';
import { UserService } from 'src/modules/user/user.service';
import { CursinhoResolverService } from '../prova/cursinho/cursinho-resolver.service';
import { Ator } from './ator';
import { tem } from 'src/modules/role/permissoes-efetivas';
import { Permissions } from 'src/modules/role/permissions/permissions';

@Injectable()
export class AtorService {
  constructor(
    private readonly userService: UserService,
    private readonly cursinhoResolver: CursinhoResolverService,
  ) {}

  /** O ator a partir do id do JWT (`req.user.id`). */
  async resolver(userId: string): Promise<Ator> {
    const [user, cursinhoId] = await Promise.all([
      this.userService.findOneBy({ id: userId }),
      this.cursinhoResolver.resolveCursinhoIdOuNull(userId),
    ]);
    // tickets/066: vale se algum perfil dá a permissão.
    const roles = user?.roles;
    return {
      userId,
      cursinhoId,
      admin:
        tem(roles, Permissions.criarQuestao) ||
        tem(roles, Permissions.validarQuestao),
      editorCursinho: tem(roles, Permissions.editarQuestoesCursinho),
      validadorProjeto: tem(roles, Permissions.validarQuestao),
      validadorCursinho: tem(roles, Permissions.validarQuestoesCursinho),
    };
  }
}
