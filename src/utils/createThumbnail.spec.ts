import { createThumbnail } from './createThumbnail';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const sharp = require('sharp');

describe('createThumbnail', () => {
  it.each(['png', 'jpeg', 'webp'])(
    '⚠️ gera a miniatura 128x128 em webp de um %s de verdade (sem mock do sharp)',
    async (formato) => {
      const imagem = await sharp({
        create: { width: 300, height: 200, channels: 3, background: 'red' },
      })
        .toFormat(formato)
        .toBuffer();

      const { format, width, height } = await sharp(
        await createThumbnail(imagem),
      ).metadata();

      expect({ format, width, height }).toEqual({
        format: 'webp',
        width: 128,
        height: 128,
      });
    },
  );

  it('recusa bytes que não são imagem', async () => {
    await expect(createThumbnail(Buffer.from('não é imagem'))).rejects.toThrow(
      /unsupported image format/,
    );
  });
});
