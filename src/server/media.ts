import { randomUUID } from 'node:crypto';
import { mkdir, copyFile, readFile, writeFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
export const MAX_STORED_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_INPUT_PIXELS = 50_000_000;
const MAX_STORED_DIMENSION = 2400;
// Leave room for multipart overhead on PHP deployments with a 2 MiB upload budget.
export const OMC_IMAGE_BYTES = 2_000_000;

export async function encodeOmcImage(bytes: Buffer, mimeType = 'image/png'): Promise<{ bytes: Buffer; mimeType: string }> {
  if (bytes.length <= OMC_IMAGE_BYTES && (mimeType === 'image/png' || mimeType === 'image/jpeg')) {
    return { bytes, mimeType };
  }

  for (const dimension of [2400, 1800, 1200, 800]) {
    const encoded = await sharp(bytes)
      .resize({ width: dimension, height: dimension, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 85, mozjpeg: true })
      .toBuffer();
    if (encoded.length <= OMC_IMAGE_BYTES) return { bytes: encoded, mimeType: 'image/jpeg' };
  }
  throw new InvalidImage('Das Bild konnte für den OMC-Export nicht ausreichend verkleinert werden.');
}

export class InvalidImage extends Error {}
export class PrivateMedia {
  constructor(readonly root:string){}
  private path(key:string){if(!/^[a-f0-9-]{36}\.(png|jpg)$/.test(key))throw new InvalidImage('Ungültiges Bild.');return join(this.root,key);}
  async write(input:Buffer){
    if(input.length>MAX_IMAGE_BYTES)throw new InvalidImage('Ein Bild darf höchstens 20 MB groß sein.');
    const raster=input.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) || input.subarray(0,3).equals(Buffer.from([255,216,255])) || ['GIF87a','GIF89a'].includes(input.subarray(0,6).toString()) || (input.subarray(0,4).toString()==='RIFF'&&input.subarray(8,12).toString()==='WEBP');
    if(!raster)throw new InvalidImage('Bitte ein PNG-, JPEG-, GIF- oder WebP-Bild verwenden.');
    const sharpOptions = { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' as const };
    let format: string | undefined;
    try {
      const metadata = await sharp(input, sharpOptions).metadata();
      format = metadata.format;
      if (!['png', 'jpeg', 'gif', 'webp'].includes(format ?? '')) throw new Error('format');
    } catch {
      throw new InvalidImage('Bitte ein gültiges PNG-, JPEG-, GIF- oder WebP-Bild verwenden (höchstens 50 Megapixel).');
    }

    const encodeJpeg = async (): Promise<Buffer> => {
      for (const dimension of [MAX_STORED_DIMENSION, 1800, 1200]) {
        let encoded: Buffer;
        try {
          encoded = await sharp(input, sharpOptions)
            .rotate()
            .resize({ width: dimension, height: dimension, fit: 'inside', withoutEnlargement: true })
            .flatten({ background: '#ffffff' })
            .jpeg({ quality: 88, mozjpeg: true })
            .toBuffer();
        } catch {
          throw new InvalidImage('Bitte ein gültiges PNG-, JPEG-, GIF- oder WebP-Bild verwenden (höchstens 50 Megapixel).');
        }
        if (encoded.length <= MAX_STORED_IMAGE_BYTES) return encoded;
      }
      throw new InvalidImage('Das verarbeitete Bild ist zu groß. Bitte ein kleineres Bild verwenden.');
    };

    let ext: 'png' | 'jpg' = 'png';
    let mimeType: 'image/png' | 'image/jpeg' = 'image/png';
    let output: Buffer;

    if (format === 'jpeg') {
      ext = 'jpg';
      mimeType = 'image/jpeg';
      output = await encodeJpeg();
    } else {
      let png: Buffer;
      try {
        // Decode and re-encode rather than trusting the filename/MIME header. EXIF
        // and active payloads are discarded; keep bytes out of collaborative state.
        png = await sharp(input, sharpOptions)
          .rotate()
          .resize({ width: MAX_STORED_DIMENSION, height: MAX_STORED_DIMENSION, fit: 'inside', withoutEnlargement: true })
          .png()
          .toBuffer();
      } catch {
        throw new InvalidImage('Bitte ein gültiges PNG-, JPEG-, GIF- oder WebP-Bild verwenden (höchstens 50 Megapixel).');
      }
      if (png.length <= MAX_STORED_IMAGE_BYTES) {
        output = png;
      } else {
        ext = 'jpg';
        mimeType = 'image/jpeg';
        output = await encodeJpeg();
      }
    }
    const storageKey=`${randomUUID()}.${ext}`;
    await mkdir(this.root,{recursive:true,mode:0o700});await writeFile(this.path(storageKey),output,{flag:'wx',mode:0o600});
    return {storageKey,mimeType,sizeBytes:output.length};
  }
  async duplicate(key:string){
    const target=randomUUID()+key.slice(-4);
    await copyFile(this.path(key),this.path(target));
    return target;
  }
  async read(key:string){return readFile(this.path(key));}
  async discard(key:string){await unlink(this.path(key)).catch(()=>{});}
}
