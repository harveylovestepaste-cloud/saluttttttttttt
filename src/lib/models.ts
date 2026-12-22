export type ModelId = 'tiny' | 'standard' | 'large';

export interface ModelSpec {
  id: ModelId;
  label: string;
  repo: string;
  revision: string;
  /** Weights file under onnx/, downloaded to private file storage in pieces. */
  dataFile: Record<'webgpu' | 'wasm', string | null>;
  dtype: Record<'webgpu' | 'wasm', 'q4f16' | 'q8' | null>;
  approxMB: number;
  note: string;
}

export const MODELS: ModelSpec[] = [
  {
    id: 'tiny', label: 'LFM2.5 350M', repo: 'LiquidAI/LFM2.5-350M-ONNX', revision: 'main',
    dataFile: { webgpu: 'model_q4f16.onnx_data', wasm: 'model_quantized.onnx_data' },
    dtype: { webgpu: 'q4f16', wasm: 'q8' }, approxMB: 255,
    note: 'Smallest fallback. Expect weak French grammar.',
  },
  {
    id: 'standard', label: 'LFM2.5 1.2B', repo: 'LiquidAI/LFM2.5-1.2B-Instruct-ONNX', revision: 'main',
    dataFile: { webgpu: 'model_q4f16.onnx_data', wasm: null },
    dtype: { webgpu: 'q4f16', wasm: null }, approxMB: 760,
    note: 'Lists French as a supported language. Best chance of fitting.',
  },
  {
    id: 'large', label: 'Qwen3 1.7B (experimental)', repo: 'sunxanadu/Qwen3-1.7B-ONNX-web',
    revision: 'faf6f7aafaf8b0e80954ae165d83059cf865854e',
    dataFile: { webgpu: 'model_q4f16.onnx_data', wasm: null },
    dtype: { webgpu: 'q4f16', wasm: null }, approxMB: 1140,
    note: 'Likely to exceed the iPhone tab memory limit. Test it last.',
  },
];

export const ASR_REPO = 'onnx-community/whisper-tiny';

export const spec = (id: ModelId) => MODELS.find((m) => m.id === id)!;
