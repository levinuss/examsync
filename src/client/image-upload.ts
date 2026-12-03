export const MAX_CLIENT_IMAGE_BYTES = 20 * 1024 * 1024;
export const CLIENT_COMPRESS_THRESHOLD_BYTES = 900 * 1024;
const TARGET_CLIENT_JPEG_BYTES = 1_800_000;
const MAX_CLIENT_DIMENSION = 2400;

/** Extracts image files from clipboard data, falling back to DataTransfer items. */
export function extractClipboardImages(data: DataTransfer | null | undefined): File[] {
  if (!data) return [];
  const direct = Array.from(data.files ?? []).filter(file => file.type.startsWith('image/'));
  if (direct.length > 0) return direct;
  const fromItems: File[] = [];
  for (const item of Array.from(data.items ?? [])) {
    if (item.kind === 'file' && item.type.startsWith('image/')) {
      const file = item.getAsFile();
      if (file) fromItems.push(file);
    }
  }
  return fromItems;
}

function replaceExtension(name: string, ext: string): string {
  const base = name.trim() ? name.replace(/\.[^/.]+$/, '') : 'image';
  return `${base || 'image'}.${ext}`;
}

function fitDimensions(width: number, height: number, maxDimension: number): { width: number; height: number } {
  if (width <= maxDimension && height <= maxDimension) return { width, height };
  const scale = maxDimension / Math.max(width, height);
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('Bild konnte nicht rechtzeitig geladen werden.'));
    }, 5000);
    const cleanup = () => {
      clearTimeout(timer);
      URL.revokeObjectURL(url);
    };
    img.onload = () => {
      cleanup();
      resolve(img);
    };
    img.onerror = () => {
      cleanup();
      reject(new Error('Bild konnte nicht geladen werden.'));
    };
    img.src = url;
  });
}

function renderToCanvas(
  source: CanvasImageSource,
  width: number,
  height: number,
  fillBackground?: string,
): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  if (fillBackground) {
    ctx.fillStyle = fillBackground;
    ctx.fillRect(0, 0, width, height);
  }
  ctx.drawImage(source, 0, 0, width, height);
  return { canvas, ctx };
}

function hasTransparentPixels(ctx: CanvasRenderingContext2D, width: number, height: number): boolean {
  if (typeof ctx.getImageData !== 'function') return false;
  const data = ctx.getImageData(0, 0, width, height).data;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i]! < 255) return true;
  }
  return false;
}

function canvasToBlob(canvas: HTMLCanvasElement, mimeType: string, quality?: number): Promise<Blob | null> {
  return new Promise(resolve => {
    if (typeof canvas.toBlob !== 'function') {
      resolve(null);
      return;
    }
    canvas.toBlob(blob => resolve(blob), mimeType, quality);
  });
}

async function encodeJpegCandidates(
  img: HTMLImageElement,
  naturalWidth: number,
  naturalHeight: number,
): Promise<Blob | null> {
  const attempts = [
    { maxDimension: MAX_CLIENT_DIMENSION, quality: 0.88 },
    { maxDimension: 1800, quality: 0.85 },
    { maxDimension: 1200, quality: 0.82 },
  ];
  let best: Blob | null = null;
  for (const { maxDimension, quality } of attempts) {
    const fitted = fitDimensions(naturalWidth, naturalHeight, maxDimension);
    const rendered = renderToCanvas(img, fitted.width, fitted.height, '#ffffff');
    if (!rendered) return best;
    const blob = await canvasToBlob(rendered.canvas, 'image/jpeg', quality);
    if (!blob) continue;
    if (!best || blob.size < best.size) best = blob;
    if (blob.size <= TARGET_CLIENT_JPEG_BYTES) return blob;
  }
  return best;
}

function toFileIfSmaller(blob: Blob | null, original: File, ext: string, mimeType: string): File | null {
  if (!blob) return null;
  if (blob.size < original.size || (original.size > MAX_CLIENT_IMAGE_BYTES && blob.size <= MAX_CLIENT_IMAGE_BYTES)) {
    return new File([blob], replaceExtension(original.name, ext), { type: mimeType });
  }
  return null;
}

/** Shrinks oversized or browser-inflated clipboard images before upload while keeping small or animated files untouched. */
export async function prepareImageForUpload(file: File): Promise<File> {
  if (file.size <= CLIENT_COMPRESS_THRESHOLD_BYTES || file.type === 'image/gif') return file;
  if (typeof document === 'undefined' || typeof Image === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return file;
  }

  try {
    if (!document.createElement('canvas').getContext('2d')) return file;
    const img = await loadImage(file);
    const naturalWidth = img.naturalWidth || img.width;
    const naturalHeight = img.naturalHeight || img.height;
    if (!naturalWidth || !naturalHeight) return file;

    const fitted = fitDimensions(naturalWidth, naturalHeight, MAX_CLIENT_DIMENSION);
    const rendered = renderToCanvas(img, fitted.width, fitted.height);
    if (!rendered) return file;

    const transparent = file.type !== 'image/jpeg' && hasTransparentPixels(rendered.ctx, fitted.width, fitted.height);
    if (!transparent) {
      const jpegBlob = await encodeJpegCandidates(img, naturalWidth, naturalHeight);
      return toFileIfSmaller(jpegBlob, file, 'jpg', 'image/jpeg') ?? file;
    }

    const pngBlob = await canvasToBlob(rendered.canvas, 'image/png');
    if (pngBlob && pngBlob.size <= MAX_CLIENT_IMAGE_BYTES) {
      return toFileIfSmaller(pngBlob, file, 'png', 'image/png') ?? file;
    }

    const webpBlob = await canvasToBlob(rendered.canvas, 'image/webp', 0.88);
    if (webpBlob && webpBlob.size <= MAX_CLIENT_IMAGE_BYTES) {
      return toFileIfSmaller(webpBlob, file, 'webp', 'image/webp') ?? file;
    }

    const fallbackJpeg = await encodeJpegCandidates(img, naturalWidth, naturalHeight);
    return toFileIfSmaller(fallbackJpeg, file, 'jpg', 'image/jpeg') ?? file;
  } catch {
    return file;
  }
}
