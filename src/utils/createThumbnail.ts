// ⚠️ `require`, não `import sharp from`: sem `esModuleInterop` o import vira
// `sharp_1.default`, que não existe, e toda chamada falha em execução.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const sharp = require('sharp');

const LADO_MAXIMO_DA_LOGO = 600;

// `rotate()` sem ângulo aplica a orientação da foto, que se perde na conversão.
export async function createThumbnail(fileBuffer: Buffer): Promise<Buffer> {
  return sharp(fileBuffer)
    .rotate()
    .resize(128, 128)
    .webp({ quality: 10 })
    .toBuffer();
}

/**
 * ⚠️ A declaração de matrícula (pdfmake) só lê PNG e JPEG: uma logo guardada em
 * WebP, GIF ou SVG derrubaria a declaração de todo o cursinho.
 */
export async function logoToPng(fileBuffer: Buffer): Promise<Buffer> {
  return sharp(fileBuffer)
    .rotate()
    .resize({
      width: LADO_MAXIMO_DA_LOGO,
      height: LADO_MAXIMO_DA_LOGO,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .png()
    .toBuffer();
}
