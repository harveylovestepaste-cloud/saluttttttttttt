/** Small files go to Cache Storage; large weights go to private file storage (OPFS). */
export const MODEL_CACHE = 'models-v1';

export const weightsName = (repo: string, revision: string, file: string) =>
  `${repo}@${revision}@${file}`.replace(/[^\w.@-]/g, '_');

export const weightsUrl = (repo: string, revision: string, file: string) =>
  `https://huggingface.co/${repo}/resolve/${revision}/onnx/${file}`;

const dir = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('weights', { create: true });

export async function completedSize(name: string): Promise<number | null> {
  try {
    const d = await dir();
    const expected = Number(await (await (await d.getFileHandle(`${name}.ok`)).getFile()).text());
    const actual = (await (await d.getFileHandle(name)).getFile()).size;
    return expected > 0 && actual === expected ? actual : null;
  } catch {
    return null;
  }
}

/** Worker only. Streams to disk so the file is never held in memory; resumes a partial file. */
export async function downloadWeights(url: string, name: string, onProgress: (loaded: number, total: number) => void) {
  if ((await completedSize(name)) !== null) return;
  const d = await dir();
  const handle = await (await d.getFileHandle(name, { create: true })).createSyncAccessHandle();
  try {
    let at = handle.getSize();
    let res = await fetch(url, at > 0 ? { headers: { Range: `bytes=${at}-` } } : undefined);
    if (at > 0 && res.status !== 206) {
      // Server ignored the range or the partial file is unusable: start over.
      at = 0;
      handle.truncate(0);
      if (res.status !== 200) res = await fetch(url);
    }
    if (!res.ok || !res.body) throw new Error(`Download failed (${res.status}) for ${url}`);
    const total = at + Number(res.headers.get('content-length') ?? 0);
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (handle.write(value, { at }) !== value.byteLength) throw new Error('Storage is full.');
      at += value.byteLength;
      onProgress(at, total);
    }
    handle.flush();
    if (total > 0 && at !== total) throw new Error(`Download incomplete: ${at} of ${total} bytes. Tap again to resume.`);
    const marker = await (await d.getFileHandle(`${name}.ok`, { create: true })).createSyncAccessHandle();
    marker.truncate(0);
    marker.write(new TextEncoder().encode(String(at)), { at: 0 });
    marker.flush();
    marker.close();
  } finally {
    handle.close();
  }
}

/**
 * A Uint8Array stand-in that reads byte ranges from disk on demand, so the weights are not
 * copied into page memory as one block. It relies on how ONNX Runtime Web reads external data
 * (subarray, one slice at a time), which is an internal detail: keep the version pinned.
 * Technique from huggingface/transformers.js issue #1827.
 */
export function lazyBytes(handle: { getSize(): number; read(b: Uint8Array, o: { at: number }): number }): Uint8Array {
  const size = handle.getSize();
  let scratch = new ArrayBuffer(0);
  const data = new Uint8Array(0);
  Object.defineProperties(data, {
    byteLength: { get: () => size },
    length: { get: () => size },
    subarray: {
      value(begin = 0, end = size) {
        const length = end - begin;
        if (scratch.byteLength < length) scratch = new ArrayBuffer(length);
        const slice = new Uint8Array(scratch, 0, length);
        handle.read(slice, { at: begin });
        return slice;
      },
    },
  });
  return data;
}

export async function openWeights(name: string) {
  const d = await dir();
  return (await d.getFileHandle(name)).createSyncAccessHandle();
}

/** Delete weights from builds the app no longer uses, so they do not fill up the phone. */
export async function pruneWeights(keep: string[]) {
  const d = await dir();
  const wanted = new Set(keep.flatMap((n) => [n, `${n}.ok`]));
  const stale: string[] = [];
  for await (const name of (d as any).keys()) if (!wanted.has(name)) stale.push(name);
  for (const name of stale) await d.removeEntry(name);
}
