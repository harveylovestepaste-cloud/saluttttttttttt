import { MODELS, type ModelId } from './models';

export interface Bench { firstTokenMs: number; tokensPerSec: number }
export type Results = Partial<Record<ModelId, { bench?: Bench; crashed?: boolean; error?: string }>>;

export const LIMITS = { firstTokenMs: 3000, tokensPerSec: 10 };

export const passes = (b: Bench) => b.firstTokenMs <= LIMITS.firstTokenMs && b.tokensPerSec >= LIMITS.tokensPerSec;

const usable = (r: Results, id: ModelId, webgpu: boolean) =>
  !r[id]?.crashed && !r[id]?.error && (webgpu || MODELS.find((m) => m.id === id)!.dtype.wasm !== null);

/** Largest model that has actually passed on this device; otherwise the smallest. */
export function pickModel(results: Results, webgpu: boolean): ModelId {
  const passed = MODELS.filter((m) => usable(results, m.id, webgpu) && results[m.id]?.bench && passes(results[m.id]!.bench!));
  return passed.length ? passed[passed.length - 1].id : 'tiny';
}

/** The next size worth trying, only after the current one passed. */
export function nextToTry(results: Results, webgpu: boolean): ModelId | null {
  const cur = pickModel(results, webgpu);
  const b = results[cur]?.bench;
  if (!b || !passes(b)) return null;
  const next = MODELS[MODELS.findIndex((m) => m.id === cur) + 1];
  return next && usable(results, next.id, webgpu) && !results[next.id]?.bench ? next.id : null;
}
