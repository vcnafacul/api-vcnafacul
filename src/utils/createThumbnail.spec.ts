import { createThumbnail, logoToPng } from './createThumbnail';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const sharp = require('sharp');

const imagem = (
  formato: string,
  width = 300,
  height = 200,
  orientation?: number,
): Promise<Buffer> => {
  const base = sharp({
    create: { width, height, channels: 3, background: 'red' },
  });
  return (orientation ? base.withMetadata({ orientation }) : base)
    .toFormat(formato)
    .toBuffer();
};

const medidas = async (buffer: Buffer) => {
  const { format, width, height } = await sharp(buffer).metadata();
  return { format, width, height };
};

// ⚠️ Sem mock do sharp: com mock, o import errado passava nos testes.
describe('createThumbnail', () => {
  it.each(['png', 'jpeg', 'webp', 'gif'])(
    '%s vira miniatura 128x128 em webp',
    async (formato) => {
      expect(
        await medidas(await createThumbnail(await imagem(formato))),
      ).toEqual({ format: 'webp', width: 128, height: 128 });
    },
  );

  it('recusa bytes que não são imagem', async () => {
    await expect(createThumbnail(Buffer.from('não é imagem'))).rejects.toThrow(
      /unsupported image format/,
    );
  });
});

describe('logoToPng', () => {
  it.each(['png', 'jpeg', 'webp', 'gif'])(
    '⚠️ %s vira PNG, sem ampliar a imagem pequena',
    async (formato) => {
      expect(await medidas(await logoToPng(await imagem(formato)))).toEqual({
        format: 'png',
        width: 300,
        height: 200,
      });
    },
  );

  it('SVG vira PNG', async () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="50" height="40"><rect width="50" height="40"/></svg>';
    expect((await medidas(await logoToPng(Buffer.from(svg)))).format).toBe(
      'png',
    );
  });

  it('imagem grande diminui para caber em 600, sem cortar', async () => {
    expect(
      await medidas(await logoToPng(await imagem('jpeg', 2400, 1200))),
    ).toEqual({ format: 'png', width: 600, height: 300 });
  });

  it('foto deitada pela orientação do celular sai em pé', async () => {
    expect(
      await medidas(await logoToPng(await imagem('jpeg', 300, 200, 6))),
    ).toEqual({ format: 'png', width: 200, height: 300 });
  });
});
