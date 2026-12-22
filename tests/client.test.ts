import { expect, it, vi } from 'vitest';
import { Client } from '../src/lib/client';

it('reports the worker error, not "Released."', async () => {
  vi.stubGlobal('window', globalThis);
  const worker = {
    onmessage: null as any,
    terminate() {},
    postMessage() {
      queueMicrotask(() => this.onmessage({ data: { type: 'error', message: 'real cause' } }));
    },
  };
  await expect(new Client(() => worker as unknown as Worker).call({})).rejects.toThrow('real cause');
  vi.unstubAllGlobals();
});
