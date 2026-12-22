import { env } from '@huggingface/transformers';
import { MODEL_CACHE } from './storage';

/** Shared Transformers.js setup: cache, offline behaviour, self-hosted runtime. */
export function configure(base: string, onFile: (url: string) => void) {
  env.allowLocalModels = false;
  env.useBrowserCache = false;
  env.useWasmCache = false; // the service worker already holds the runtime
  env.useCustomCache = true;
  env.customCache = {
    async match(key: string) {
      const hit = await (await caches.open(MODEL_CACHE)).match(key);
      if (hit) onFile(key);
      return hit;
    },
    async put(key: string, response: Response) {
      await (await caches.open(MODEL_CACHE)).put(key, response);
      onFile(key);
    },
  };
  env.fetch = async (input: string | URL, init?: RequestInit) => {
    try {
      return await fetch(input, init);
    } catch (e) {
      // Offline: let optional files read as "not found". Required files still raise an error.
      if (!navigator.onLine) return new Response(null, { status: 404 });
      throw e;
    }
  };
  const wasm = env.backends.onnx.wasm!;
  wasm.wasmPaths = {
    mjs: new URL('ort/ort-wasm-simd-threaded.asyncify.mjs', base).href,
    wasm: new URL('ort/ort-wasm-simd-threaded.asyncify.wasm', base).href,
  };
  wasm.numThreads = 1; // GitHub Pages cannot send the headers that threads need
}
