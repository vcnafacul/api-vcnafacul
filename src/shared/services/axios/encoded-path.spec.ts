import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

/** tickets/082: todo valor no caminho de uma URL dos serviços vai codificado. */
const SRC = join(__dirname, '..', '..', '..');
const files = (readdirSync(SRC, { recursive: true }) as string[]).filter(
  (f) => f.endsWith('.ts') && !f.endsWith('spec.ts'),
);

/** Já codificados, ou o começo da query. */
const SAFE =
  /^(encodeURIComponent\(|seg\(|this\.seg\(|consulta\(|(qs|partes\.length) \?|params$)/;

/** O template sem as crases, com cada `${valor}` trocado por `\0`. */
function parseTemplate(source: string, start: number) {
  const values: string[] = [];
  let text = '';
  let i = start;
  while (i < source.length && source[i] !== '`') {
    if (source[i] !== '$' || source[i + 1] !== '{') {
      text += source[i++];
      continue;
    }
    const from = (i += 2);
    for (let depth = 1; depth > 0; i++) {
      if (source[i] === '{') depth++;
      if (source[i] === '}') depth--;
    }
    values.push(source.slice(from, i - 1).trim());
    text += '\0';
  }
  return { text, values };
}

const rawValues = (source: string) => [
  ...[...source.matchAll(/`(?=\/?v1\/|\$\{BASE\}\/)/g)].flatMap(({ index }) => {
    const { text, values } = parseTemplate(source, index + 1);
    const inPath = text.split('?')[0].split('\0').length - 1;
    return values
      .slice(0, inPath)
      .filter((value) => value !== 'BASE' && !SAFE.test(value));
  }),
  ...[...source.matchAll(/['"`]\/?v1\/[^'"`\n]*['"`]\s*\+\s*(\w+)/g)].map(
    ([, value]) => value,
  ),
];

describe('caminho das URLs dos serviços', () => {
  it.each([
    ['`v1/a/${id}/b?x=${y}`', ['id']],
    ['`/v1/a/${id}`', ['id']],
    ['`${BASE}/a/${id}`', ['id']],
    ["'v1/a/' + id", ['id']],
    ['`v1/a/${encodeURIComponent(x?.y)}/${id}`', ['id']],
    ['`v1/a/${encodeURIComponent(id)}?x=${y}`', []],
  ])('%s → %j', (source, expected) => {
    expect(rawValues(source)).toEqual(expected);
  });

  it('nenhum valor cru', () => {
    const found = files.flatMap((f) =>
      rawValues(readFileSync(join(SRC, f), 'utf8')).map((v) => `${f}: ${v}`),
    );
    expect(found).toEqual([]);
  });
});
