import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
export const MAX_IMAGE_BYTES=8*1024*1024;
// Leave room for multipart overhead on PHP deployments with a 2 MiB upload budget.
export const OMC_IMAGE_BYTES = 2_000_000;

export async function encodeOmcImage(png: Buffer): Promise<{ bytes: Buffer; mimeType: string }> {
  if (png.length <= OMC_IMAGE_BYTES) return { bytes: png, mimeType: 'image/png' };

  for (const dimension of [2400, 1800, 1200, 800]) {
    const bytes = await sharp(png)
      .resize({ width: dimension, height: dimension, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 85, mozjpeg: true })
      .toBuffer();
    if (bytes.length <= OMC_IMAGE_BYTES) return { bytes, mimeType: 'image/jpeg' };
  }
  throw new InvalidImage('Das Bild konnte für den OMC-Export nicht ausreichend verkleinert werden.');
}

export class InvalidImage extends Error {}
export class PrivateMedia {
  constructor(readonly root:string){}
  private path(key:string){if(!/^[a-f0-9-]{36}\.png$/.test(key))throw new InvalidImage('Ungültiges Bild.');return join(this.root,key);}
  async write(input:Buffer){
    if(input.length>MAX_IMAGE_BYTES)throw new InvalidImage('Ein Bild darf höchstens 8 MB groß sein.');
    const raster=input.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) || input.subarray(0,3).equals(Buffer.from([255,216,255])) || ['GIF87a','GIF89a'].includes(input.subarray(0,6).toString()) || (input.subarray(0,4).toString()==='RIFF'&&input.subarray(8,12).toString()==='WEBP');
    if(!raster)throw new InvalidImage('Bitte ein PNG-, JPEG-, GIF- oder WebP-Bild verwenden.');
    let output:Buffer;
    try {
      const image=sharp(input,{limitInputPixels:24_000_000,failOn:'warning'}),metadata=await image.metadata();
      if(!['png','jpeg','gif','webp'].includes(metadata.format??''))throw new Error('format');
      // Decode and re-encode rather than trusting the filename/MIME header. EXIF
      // and active payloads are discarded; keep bytes out of collaborative state.
      output=await image.rotate().resize({width:2400,height:2400,fit:'inside',withoutEnlargement:true}).png().toBuffer();
    }catch{throw new InvalidImage('Bitte ein gültiges PNG-, JPEG-, GIF- oder WebP-Bild verwenden (höchstens 24 Megapixel).');}
    if(output.length>MAX_IMAGE_BYTES)throw new InvalidImage('Das verarbeitete Bild ist zu groß. Bitte ein kleineres Bild verwenden.');
    const storageKey=`${randomUUID()}.png`;
    await mkdir(this.root,{recursive:true,mode:0o700});await writeFile(this.path(storageKey),output,{flag:'wx',mode:0o600});
    return {storageKey,mimeType:'image/png',sizeBytes:output.length};
  }
  async read(key:string){return readFile(this.path(key));}
  async discard(key:string){await unlink(this.path(key)).catch(()=>{});}
}
