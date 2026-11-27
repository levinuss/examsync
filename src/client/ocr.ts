import type { Worker } from 'tesseract.js';
import { cleanOcrText } from './ocr-parser.js';

export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface OcrProgress {
  status: string;
  progress: number;
}

let workerPromise: Promise<Worker> | null = null;
let activeProgressListener: ((progress: OcrProgress) => void) | null = null;

function formatStatus(status: string): string {
  if (status.includes('loading tesseract')) return 'OCR-Engine wird geladen …';
  if (status.includes('loading language')) return 'Deutsches Sprachmodell wird geladen …';
  if (status.includes('initializing')) return 'Texterkennung wird vorbereitet …';
  if (status.includes('recognizing')) return 'Text wird erkannt …';
  return 'Texterkennung läuft …';
}

async function getWorker(): Promise<Worker> {
  if (!workerPromise) {
    workerPromise = (async () => {
      const { createWorker, OEM } = await import('tesseract.js');
      return createWorker('deu', OEM.LSTM_ONLY, {
        workerPath: '/ocr/worker.min.js',
        corePath: '/ocr',
        langPath: '/ocr',
        workerBlobURL: false,
        logger(message) {
          if (!activeProgressListener) return;
          activeProgressListener({
            status: formatStatus(message.status ?? ''),
            progress: typeof message.progress === 'number' ? Math.round(message.progress * 100) : 0,
          });
        },
      });
    })().catch(error => {
      workerPromise = null;
      throw error;
    });
  }
  return workerPromise;
}

function loadImageElement(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Das Bogenfoto konnte nicht gelesen werden.')); };
    img.src = url;
  });
}

export async function prepareImageForOcr(blob: Blob, rotation: number, crop: CropRect | null): Promise<Blob> {
  const normalizedRotation = ((rotation % 360) + 360) % 360;
  if (normalizedRotation === 0 && !crop) return blob;

  const img = await loadImageElement(blob);
  const rotatedCanvas = document.createElement('canvas');
  const swap = normalizedRotation === 90 || normalizedRotation === 270;
  rotatedCanvas.width = swap ? img.naturalHeight : img.naturalWidth;
  rotatedCanvas.height = swap ? img.naturalWidth : img.naturalHeight;
  const rctx = rotatedCanvas.getContext('2d');
  if (!rctx) return blob;

  rctx.translate(rotatedCanvas.width / 2, rotatedCanvas.height / 2);
  rctx.rotate((normalizedRotation * Math.PI) / 180);
  rctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);

  let outputCanvas = rotatedCanvas;
  if (crop && crop.width > 0.01 && crop.height > 0.01) {
    const sx = Math.max(0, Math.round(crop.x * rotatedCanvas.width));
    const sy = Math.max(0, Math.round(crop.y * rotatedCanvas.height));
    const sw = Math.max(1, Math.min(rotatedCanvas.width - sx, Math.round(crop.width * rotatedCanvas.width)));
    const sh = Math.max(1, Math.min(rotatedCanvas.height - sy, Math.round(crop.height * rotatedCanvas.height)));
    outputCanvas = document.createElement('canvas');
    outputCanvas.width = sw;
    outputCanvas.height = sh;
    const cctx = outputCanvas.getContext('2d');
    if (cctx) cctx.drawImage(rotatedCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
  }

  return new Promise((resolve, reject) => {
    outputCanvas.toBlob(result => {
      if (result) resolve(result);
      else reject(new Error('Der Bildausschnitt konnte nicht vorbereitet werden.'));
    }, 'image/png');
  });
}

export async function recognizeGermanText(
  blob: Blob,
  options: { rotation?: number; crop?: CropRect | null; onProgress?: (progress: OcrProgress) => void } = {},
): Promise<string> {
  const prepared = await prepareImageForOcr(blob, options.rotation ?? 0, options.crop ?? null);
  activeProgressListener = options.onProgress ?? null;
  try {
    const worker = await getWorker();
    const { data } = await worker.recognize(prepared);
    return cleanOcrText(data.text ?? '');
  } finally {
    activeProgressListener = null;
  }
}
