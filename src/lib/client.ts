/** Promise wrapper around a worker. Terminating it releases the model it holds. */
export class Client {
  private reject: ((e: Error) => void) | null = null;
  private worker: Worker | null = null;
  constructor(private make: () => Worker) {}

  get alive() {
    return this.worker !== null;
  }

  call<T>(message: unknown, onEvent?: (m: any) => void, transfer: Transferable[] = [], timeoutMs = 120_000): Promise<T> {
    const worker = (this.worker ??= this.make());
    return new Promise<T>((resolve, reject) => {
      let timer: number;
      // A crashed GPU process can leave a call hanging forever, so give up after silence.
      const arm = () => {
        clearTimeout(timer);
        timer = window.setTimeout(() => fail(new Error('No response. The model may have run out of memory.')), timeoutMs);
      };
      const fail = (e: Error) => {
        clearTimeout(timer);
        this.reject = null; // otherwise stop() rejects first and hides the real error
        this.stop();
        reject(e);
      };
      this.reject = fail;
      worker.onmessage = (e) => {
        arm();
        const m = e.data;
        if (m.type === 'error') fail(new Error(m.message));
        else if (m.type === 'ready' || m.type === 'done') {
          clearTimeout(timer);
          this.reject = null;
          resolve(m as T);
        } else onEvent?.(m);
      };
      worker.onerror = (e) => fail(new Error(e.message || 'The worker crashed.'));
      arm();
      worker.postMessage(message, transfer);
    });
  }

  stop() {
    this.worker?.terminate();
    this.worker = null;
    const r = this.reject;
    this.reject = null;
    r?.(new Error('Released.'));
  }
}
