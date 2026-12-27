import 'reflect-metadata';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { getMetadataStorage, ValidationTypes } from 'class-validator';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum';

/**
 * tickets/081: todo corpo é uma classe, com o tipo de cada campo validado.
 */

/**
 * Repasses ao ms-simulado e ao vcnafacul-form, que validam o corpo. No
 * `FrontendErrors`, quem limpa é o serviço.
 * ⚠️ Rota nova não entra aqui: crie o DTO.
 */
const EXCEPTIONS = [
  'AdminFormController.createGlobalForm',
  'AdminFormController.createQuestion',
  'AdminFormController.createSection',
  'AdminFormController.reorderQuestions',
  'AdminFormController.updateQuestion',
  'AdminFormController.updateSection',
  'FrontendErrorsController.capture',
  'MateriaProxyController.create',
  'MateriaProxyController.update',
  'QuestaoController.createQuestion',
  'QuestaoController.definirProvaBase',
  'QuestaoController.novaVersao',
  'QuestaoController.questoesUpdate',
  'QuestaoController.updateClassificacao',
  'QuestaoController.updateContent',
  'QuestionFormController.createQuestionForm',
  'QuestionFormController.updateQuestionForm',
  'RuleFormController.createRule',
  'RuleFormController.updateRule',
  'RuleSetFormController.addRule',
  'RuleSetFormController.createRuleSet',
  'RuleSetFormController.ranking',
  'RuleSetFormController.removeRule',
  'RuleSetFormController.updateRuleSet',
  'SectionFormController.createSectionForm',
  'SectionFormController.reorderQuestionsSectionForm',
  'SectionFormController.updateSectionForm',
  'SubjectProxyController.changeOrder',
  'SubjectProxyController.create',
  'SubjectProxyController.updateFromBody',
];

const SRC = join(__dirname, '..');
const files = (readdirSync(SRC, { recursive: true }) as string[])
  .filter((f) => f.endsWith('.controller.ts'))
  .map((f) => join(SRC, f));

const isValidated = (type: unknown) =>
  typeof type === 'function' &&
  getMetadataStorage().getTargetValidationMetadatas(type, '', false, false)
    .length > 0;

/** Não dizem o tipo do campo. O `@ValidateIf` e o `@IsOptional` são condição. */
const NOT_A_TYPE = ['isNotEmpty', 'isDefined'];

/** Campos da classe sem nenhum validador que confira o tipo. */
function untypedFields(type: { name: string }): string[] {
  const fields = new Map<string, boolean>();
  getMetadataStorage()
    .getTargetValidationMetadatas(type as never, '', false, false)
    .forEach((m) => {
      const checksType =
        m.type !== ValidationTypes.CONDITIONAL_VALIDATION &&
        !NOT_A_TYPE.includes(m.name ?? '');
      fields.set(m.propertyName, fields.get(m.propertyName) || checksType);
    });
  return [...fields].filter(([, ok]) => !ok).map(([f]) => `${type.name}.${f}`);
}

function bodyTypes(file: string): { name: string }[] {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  return Object.values(require(file))
    .filter((c): c is { prototype: object } => typeof c === 'function')
    .flatMap((c) =>
      Object.getOwnPropertyNames(c.prototype).flatMap((method) => {
        const args = Reflect.getMetadata(ROUTE_ARGS_METADATA, c, method) ?? {};
        const types =
          Reflect.getMetadata('design:paramtypes', c.prototype, method) ?? [];
        return Object.entries<{ index: number }>(args)
          .filter(([key]) => key.startsWith(`${RouteParamtypes.BODY}:`))
          .map(([, { index }]) => types[index])
          .filter(isValidated);
      }),
    );
}

function unvalidatedBodies(file: string): string[] {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const controllers = Object.values(require(file)).filter(
    (c): c is { name: string; prototype: object } => typeof c === 'function',
  );
  return controllers.flatMap((c) =>
    Object.getOwnPropertyNames(c.prototype)
      .filter((method) => {
        const args = Reflect.getMetadata(ROUTE_ARGS_METADATA, c, method) ?? {};
        const types =
          Reflect.getMetadata('design:paramtypes', c.prototype, method) ?? [];
        return Object.entries<{ index: number; data?: unknown }>(args).some(
          ([key, { index, data }]) =>
            key.startsWith(`${RouteParamtypes.BODY}:`) &&
            (data !== undefined || !isValidated(types[index])),
        );
      })
      .map((method) => `${c.name}.${method}`),
  );
}

describe('corpo das rotas', () => {
  it('todo @Body() é uma classe com class-validator, fora os repasses', () => {
    expect(files.length).toBeGreaterThan(40);
    expect(files.flatMap(unvalidatedBodies).sort()).toEqual(EXCEPTIONS);
  });

  it('todo campo de corpo tem o tipo validado', () => {
    const types = [...new Set(files.flatMap(bodyTypes))];
    expect(types.length).toBeGreaterThan(40);
    expect(types.flatMap(untypedFields).sort()).toEqual([]);
  });

  it('nenhum controller lê req.body direto', () => {
    const direct = files.filter((f) =>
      /\breq\.body\b/.test(readFileSync(f, 'utf8')),
    );
    expect(direct).toEqual([]);
  });
});
