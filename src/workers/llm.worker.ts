import {
  AutoModelForCausalLM, AutoTokenizer, InterruptableStoppingCriteria, TextStreamer,
} from '@huggingface/transformers';
import { configure } from '../lib/env';
import { MODELS, spec, type ModelId } from '../lib/models';
import type { Msg } from '../lib/prompt';
import { downloadWeights, lazyBytes, openWeights, pruneWeights, weightsName, weightsUrl } from '../lib/storage';

export type LlmIn =
  | { type: 'load'; base: string; model: ModelId; device: 'webgpu' | 'wasm' }
  | { type: 'generate'; messages: Msg[]; maxNewTokens: number }
  | { type: 'stop' };

let tokenizer: any;
let model: any;
let isQwen = false;
const stopper = new InterruptableStoppingCriteria();
const files = new Set<string>();
const post = (m: unknown) => self.postMessage(m);

async function load({ base, model: id, device }: Extract<LlmIn, { type: 'load' }>) {
  const s = spec(id);
  const dtype = s.dtype[device];
  const dataFile = s.dataFile[device];
  if (!dtype || !dataFile) throw new Error(`${s.label} needs WebGPU.`);
  isQwen = s.repo.includes('Qwen');
  configure(base, (u) => files.add(u));

  const t0 = performance.now();
  const name = weightsName(s.repo, s.revision, dataFile);
  let last = 0;
  await pruneWeights(
    MODELS.flatMap((m) =>
      Object.values(m.dataFile).flatMap((f) => (f ? [weightsName(m.repo, m.revision, f)] : [])),
    ),
  );
  await downloadWeights(weightsUrl(s.repo, s.revision, dataFile), name, (loaded, total) => {
    if (performance.now() - last > 200 || loaded === total) {
      last = performance.now();
      post({ type: 'progress', loaded, total });
    }
  });
  const downloadMs = performance.now() - t0;

  post({ type: 'status', text: 'Starting the model…' });
  const t1 = performance.now();
  tokenizer = await AutoTokenizer.from_pretrained(s.repo, { revision: s.revision });
  const handle = await openWeights(name);
  try {
    model = await AutoModelForCausalLM.from_pretrained(s.repo, {
      revision: s.revision,
      device,
      dtype,
      use_external_data_format: false,
      session_options: {
        externalData: [{ path: dataFile, data: lazyBytes(handle) }],
        // Constant folding can add hundreds of MB (onnxruntime issue #33793).
        extra: { 'optimization.disable_specified_optimizers': 'ConstantFolding' },
      },
    });
  } finally {
    handle.close();
  }
  post({ type: 'ready', downloadMs, loadMs: performance.now() - t1, files: [...files] });
}

async function generate({ messages, maxNewTokens }: Extract<LlmIn, { type: 'generate' }>) {
  const inputs = tokenizer.apply_chat_template(messages, {
    add_generation_prompt: true,
    return_dict: true,
    ...(isQwen ? { enable_thinking: false } : {}),
  });
  const promptTokens = inputs.input_ids.dims.at(-1);
  stopper.reset();
  const t0 = performance.now();
  let first = 0;
  let count = 0;
  let text = '';
  const streamer = new TextStreamer(tokenizer, {
    skip_prompt: true,
    skip_special_tokens: true,
    token_callback_function: () => {
      if (!count++) first = performance.now();
    },
    callback_function: (piece: string) => {
      text += piece;
      post({ type: 'token', piece });
    },
  });
  await model.generate({
    ...inputs,
    max_new_tokens: maxNewTokens,
    do_sample: true,
    temperature: 0.3,
    top_k: 50,
    repetition_penalty: 1.05,
    streamer,
    stopping_criteria: stopper,
  });
  const end = performance.now();
  post({
    type: 'done',
    text: text.trim(),
    promptTokens,
    tokens: count,
    firstTokenMs: (first || end) - t0,
    totalMs: end - t0,
    tokensPerSec: count > 1 ? (count - 1) / ((end - first) / 1000) : 0,
  });
}

self.onmessage = async (e: MessageEvent<LlmIn>) => {
  try {
    if (e.data.type === 'load') await load(e.data);
    else if (e.data.type === 'generate') await generate(e.data);
    else stopper.interrupt();
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
