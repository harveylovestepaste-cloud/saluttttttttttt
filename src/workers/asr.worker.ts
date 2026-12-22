import { pipeline } from '@huggingface/transformers';
import { configure } from '../lib/env';
import { ASR_REPO } from '../lib/models';

export type AsrIn =
  | { type: 'load'; base: string }
  | { type: 'transcribe'; audio: Float32Array };

let asr: any;
let variant = '';
const files = new Set<string>();
const post = (m: unknown) => self.postMessage(m);
const run = (audio: Float32Array) => asr(audio, { language: 'french', task: 'transcribe' });

async function load(base: string) {
  configure(base, (u) => files.add(u));
  const options = [
    { name: 'q8', dtype: 'q8' as const },
    { name: 'fp32/q4', dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' } as const },
  ];
  let failure: unknown;
  for (const o of options) {
    try {
      // Runs on the CPU (WebAssembly) so the GPU memory stays free for the language model.
      asr = await pipeline('automatic-speech-recognition', ASR_REPO, {
        device: 'wasm',
        dtype: o.dtype,
        progress_callback: (p: any) => {
          if (p.status === 'progress_total') post({ type: 'progress', loaded: p.loaded, total: p.total });
        },
      });
      await run(new Float32Array(16000)); // warm-up also catches unsupported quantization
      variant = o.name;
      post({ type: 'ready', variant, files: [...files] });
      return;
    } catch (e) {
      failure = e;
      await asr?.dispose?.();
    }
  }
  throw failure;
}

self.onmessage = async (e: MessageEvent<AsrIn>) => {
  try {
    if (e.data.type === 'load') await load(e.data.base);
    else {
      const t0 = performance.now();
      const out = await run(e.data.audio);
      post({ type: 'done', text: String(out.text).trim(), ms: performance.now() - t0 });
    }
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
