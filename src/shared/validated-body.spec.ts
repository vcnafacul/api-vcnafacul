import 'reflect-metadata';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { defaultMetadataStorage } from 'class-transformer/cjs/storage';
import { getMetadataStorage, ValidationTypes } from 'class-validator';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum';

/**
 * tickets/081: todo corpo é uma classe, com o tipo de cada campo validado.
 */

/**
 * Repasses ao ms-simulado e ao vcnafacul-form. No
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

/** Os validadores que conferem o tipo. O `*Exist` só consulta o banco. */
const TYPE_VALIDATORS =
  /^(isString|isBoolean|isNumber|isInt|isEnum|isIn|isUuid|isEmail|isUrl|isDateString|isIso8601|isDate|isObject|isMongoId|isNumberString|isPositive|min|max|minLength|maxLength|matches|equals)$/i;

/** Campos da classe, e das classes aninhadas, sem o tipo conferido. */
function untypedFields(type: { name: string }, seen = new Set()): string[] {
  if (seen.has(type)) return [];
  seen.add(type);
  const fields = new Map<
    string,
    { typed: boolean; each: boolean; list: boolean; nested: boolean }
  >();
  getMetadataStorage()
    .getTargetValidationMetadatas(type as never, '', false, false)
    .forEach((m) => {
      const f = fields.get(m.propertyName) ?? {
        typed: false,
        each: false,
        list: false,
        nested: false,
      };
      fields.set(m.propertyName, {
        typed: f.typed || TYPE_VALIDATORS.test(m.name ?? ''),
        each: f.each || m.each,
        list: f.list || m.name === 'isArray',
        nested: f.nested || m.type === ValidationTypes.NESTED_VALIDATION,
      });
    });
  return [...fields].flatMap(([name, { typed, each, list, nested }]) => {
    if (!nested)
      return typed && (!each || list) ? [] : [`${type.name}.${name}`];
    const child = defaultMetadataStorage
      .findTypeMetadata(type as never, name)
      ?.typeFunction();
    return child
      ? untypedFields(child as { name: string }, seen)
      : [`${type.name}.${name}`];
  });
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
    expect(types.flatMap((t) => untypedFields(t)).sort()).toEqual([]);
  });

  it('nenhum controller lê req.body direto', () => {
    const direct = files.filter((f) =>
      /\breq\.body\b/.test(readFileSync(f, 'utf8')),
    );
    expect(direct).toEqual([]);
  });
});
