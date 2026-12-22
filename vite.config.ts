import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, relative } from 'node:path';

/** Self-host the ONNX Runtime files and write the service worker precache list. */
function offlineShell(): Plugin {
  return {
    name: 'offline-shell',
    apply: 'build',
    closeBundle() {
      // Vite emits a second copy of the runtime that is never requested (wasmPaths points at ort/).
      for (const f of readdirSync('dist/assets')) if (f.endsWith('.wasm')) rmSync(join('dist/assets', f));
      mkdirSync('dist/ort', { recursive: true });
      for (const f of ['ort-wasm-simd-threaded.asyncify.mjs', 'ort-wasm-simd-threaded.asyncify.wasm']) {
        copyFileSync(join('node_modules/onnxruntime-web/dist', f), join('dist/ort', f));
      }
      const walk = (d: string): string[] =>
        readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
      const files = walk('dist').map((f) => relative('dist', f).replaceAll('\\', '/')).filter((f) => f !== 'sw.js');
      const hash = createHash('sha256');
      for (const f of files) hash.update(f).update(readFileSync(join('dist', f)));
      const sw = readFileSync('dist/sw.js', 'utf8')
        .replace('__VERSION__', hash.digest('hex').slice(0, 12))
        .replace('__FILES__', JSON.stringify(['./', ...files]));
      writeFileSync('dist/sw.js', sw);
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), offlineShell()],
  worker: { format: 'es' },
  build: { target: 'es2022' },
});
