import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { copyFileSync, createReadStream, existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const OCR_ASSETS: Record<string, { source: string; contentType: string }> = {
  'worker.min.js': {
    source: 'node_modules/tesseract.js/dist/worker.min.js',
    contentType: 'application/javascript; charset=utf-8',
  },
  'tesseract-core-lstm.wasm.js': {
    source: 'node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js',
    contentType: 'application/javascript; charset=utf-8',
  },
  'tesseract-core-simd-lstm.wasm.js': {
    source: 'node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js',
    contentType: 'application/javascript; charset=utf-8',
  },
  'tesseract-core-relaxedsimd-lstm.wasm.js': {
    source: 'node_modules/tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js',
    contentType: 'application/javascript; charset=utf-8',
  },
  'deu.traineddata.gz': {
    source: 'node_modules/@tesseract.js-data/deu/4.0.0_best_int/deu.traineddata.gz',
    contentType: 'application/gzip',
  },
};

function ocrAssetsPlugin(): Plugin {
  return {
    name: 'examsync-ocr-assets',
    configureServer(server) {
      server.middlewares.use('/ocr', (req, res, next) => {
        const name = (req.url ?? '').split('?', 1)[0]?.replace(/^\/+/, '');
        const entry = name ? OCR_ASSETS[name] : undefined;
        if (!entry) return next();
        const filePath = resolve(entry.source);
        if (!existsSync(filePath)) return next();
        res.setHeader('Content-Type', entry.contentType);
        res.setHeader('Cache-Control', 'public, max-age=86400');
        createReadStream(filePath).pipe(res);
      });
    },
    writeBundle(options) {
      const outDir = resolve(options.dir ?? 'dist/client', 'ocr');
      mkdirSync(outDir, { recursive: true });
      for (const [name, entry] of Object.entries(OCR_ASSETS)) {
        const src = resolve(entry.source);
        if (existsSync(src)) copyFileSync(src, resolve(outDir, name));
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), ocrAssetsPlugin()],
  build: { outDir: 'dist/client' },
  server: {
    host: '127.0.0.1',
    proxy: {
      '/api': 'http://127.0.0.1:3000',
      '/collaboration': { target: 'ws://127.0.0.1:3000', ws: true },
    },
  },
});
