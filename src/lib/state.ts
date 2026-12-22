import type { ModelId } from './models';
import type { Results } from './selection';

const read = <T>(k: string, d: T): T => {
  try {
    return JSON.parse(localStorage.getItem(k) ?? '') as T;
  } catch {
    return d;
  }
};
const write = (k: string, v: unknown) => {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {
    /* private browsing */
  }
};

export const getResults = () => read<Results>('results', {});
export const setResult = (id: ModelId, patch: NonNullable<Results[ModelId]>) => {
  const r = getResults();
  r[id] = { ...r[id], ...patch };
  write('results', r);
  return r;
};
export const clearResults = () => write('results', {});

export const getFiles = () => read<Record<string, string[]>>('files', {});
export const setFiles = (key: string, files: string[]) => write('files', { ...getFiles(), [key]: files });

/** Crash guard: a marker that survives only if the page died while the model was busy. */
export const markBusy = (model: ModelId, stage: 'load' | 'generate') => write('busy', { model, stage });
export const clearBusy = () => localStorage.removeItem('busy');
export function recoverCrash(): { model: ModelId; stage: string } | null {
  const busy = read<{ model: ModelId; stage: string } | null>('busy', null);
  if (!busy) return null;
  clearBusy();
  setResult(busy.model, { crashed: true });
  return busy;
}
