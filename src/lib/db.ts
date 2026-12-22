export interface Exchange {
  id?: number;
  session: string;
  at: number;
  model: string;
  device: string;
  online: boolean;
  heard: string;
  reply: string;
  audioSec: number;
  asrMs: number;
  firstTokenMs: number;
  genMs: number;
  tokensPerSec: number;
  promptTokens: number;
  toSpeechMs: number | null;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('parle', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('exchanges', { keyPath: 'id', autoIncrement: true });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction('exchanges', mode);
    const req = run(t.objectStore('exchanges'));
    t.oncomplete = () => {
      db.close();
      resolve(req.result);
    };
    t.onerror = () => reject(t.error);
  });
}

export const addExchange = (e: Exchange) => tx('readwrite', (s) => s.add(e));
export const allExchanges = () => tx<Exchange[]>('readonly', (s) => s.getAll());
