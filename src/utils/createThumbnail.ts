// ⚠️ `require`, não `import sharp from`: sem `esModuleInterop` o import vira
// `sharp_1.default`, que não existe, e toda chamada falha em execução.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const sharp = require('sharp');

export async function createThumbnail(fileBuffer: Buffer): Promise<Buffer> {
  return sharp(fileBuffer).resize(128, 128).webp({ quality: 10 }).toBuffer();
}
