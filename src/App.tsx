import { useEffect, useRef, useState } from 'react';
import { loudness, record, type Recording } from './lib/audio';
import { Client } from './lib/client';
import { addExchange, allExchanges, type Exchange } from './lib/db';
import { MODELS, spec, type ModelId } from './lib/models';
import { buildMessages, takeSentences, type Turn } from './lib/prompt';
import { LIMITS, nextToTry, passes, pickModel } from './lib/selection';
import * as state from './lib/state';
import { MODEL_CACHE, completedSize, weightsName } from './lib/storage';
import { frenchVoice, primeSpeech, say } from './lib/tts';
import AsrWorker from './workers/asr.worker?worker';
import LlmWorker from './workers/llm.worker?worker';

const llm = new Client(() => new LlmWorker());
const asr = new Client(() => new AsrWorker());
const session = new Date().toISOString();
const crash = state.recoverCrash();
window.addEventListener('pagehide', state.clearBusy);

type Phase = 'setup' | 'loading' | 'ready' | 'recording' | 'thinking';
const secs = (ms: number) => `${(ms / 1000).toFixed(2)} s`;
const mb = (n: number) => `${Math.round(n / 1e6)} MB`;

export default function App() {
  const [gpu, setGpu] = useState<{ webgpu: boolean; f16: boolean } | null>(null);
  const [results, setResults] = useState(state.getResults);
  const [choice, setChoice] = useState<ModelId | 'auto'>('auto');
  const [loaded, setLoaded] = useState<ModelId | null>(null);
  const [phase, setPhase] = useState<Phase>('setup');
  const [status, setStatus] = useState('');
  const [error, setError] = useState(
    crash ? `The app closed while the ${spec(crash.model).label} model was busy (${crash.stage}). It is now marked as too large for this device.` : '',
  );
  const [history, setHistory] = useState<Turn[]>([]);
  const [live, setLive] = useState('');
  const [log, setLog] = useState<Exchange[]>([]);
  const [info, setInfo] = useState<Record<string, string>>({});
  const [check, setCheck] = useState<string[]>([]);
  const rec = useRef<Recording | null>(null);

  const webgpu = !!gpu?.webgpu && gpu.f16;
  const device = webgpu ? 'webgpu' : 'wasm';
  const model = choice === 'auto' ? pickModel(results, webgpu) : choice;
  const run = log.filter((e) => e.session === session);
  const note = (k: string, v: string) => setInfo((i) => ({ ...i, [k]: v }));

  useEffect(() => {
    (async () => {
      const adapter = await (navigator as any).gpu?.requestAdapter().catch(() => null);
      setGpu({ webgpu: !!adapter, f16: !!adapter?.features.has('shader-f16') });
      setLog(await allExchanges().catch(() => []));
    })();
    speechSynthesis.getVoices();
  }, []);

  async function refreshInfo() {
    const est = await navigator.storage.estimate();
    note('Storage used', `${mb(est.usage ?? 0)} of ${mb(est.quota ?? 0)}`);
    note('Storage protected', String(await navigator.storage.persisted?.()));
  }

  async function load() {
    setError('');
    setPhase('loading');
    let wake: any;
    try {
      primeSpeech();
      wake = await (navigator as any).wakeLock?.request('screen').catch(() => null);
      await navigator.storage.persist?.();
      if (loaded && loaded !== model) llm.stop();

      setStatus('Loading speech recognition…');
      await loadAsr();

      state.markBusy(model, 'load');
      setStatus(`Loading ${spec(model).label}…`);
      const r = await llm.call<any>({ type: 'load', base: document.baseURI, model, device }, (m) => {
        if (m.type === 'progress') setStatus(`Downloading ${spec(model).label}: ${mb(m.loaded)} / ${mb(m.total)}`);
        if (m.type === 'status') setStatus(m.text);
      }, [], 180_000);
      state.setFiles(`${model}-${device}`, r.files);
      note('Model download', secs(r.downloadMs));
      note('Model start', secs(r.loadMs));

      // Benchmark on the same kind of prompt a real turn uses.
      setStatus('Measuring speed on this device…');
      state.markBusy(model, 'generate');
      const b = await llm.call<any>({
        type: 'generate', messages: buildMessages([], 'Bonjour ! Comment ça va ?'), maxNewTokens: 40,
      });
      state.clearBusy();
      const bench = { firstTokenMs: b.firstTokenMs, tokensPerSec: b.tokensPerSec };
      setResults(state.setResult(model, { bench, crashed: false, error: undefined }));
      note('Benchmark', `first token ${secs(b.firstTokenMs)}, ${b.tokensPerSec.toFixed(1)} tokens/s, ${passes(bench) ? 'pass' : 'too slow'}`);
      setLoaded(model);
      setStatus('');
      setPhase('ready');
    } catch (e: any) {
      state.clearBusy();
      llm.stop();
      asr.stop();
      // A lost connection says nothing about the model, so only remember other failures.
      if (navigator.onLine && !/download|storage|space|quota/i.test(e.message)) setResults(state.setResult(model, { error: e.message }));
      setLoaded(null);
      setError(e.message);
      setStatus('');
      setPhase('setup');
    } finally {
      wake?.release();
      refreshInfo();
    }
  }

  async function loadAsr() {
    const r = await asr.call<any>({ type: 'load', base: document.baseURI }, (m) => {
      if (m.type === 'progress') setStatus(`Speech recognition: ${mb(m.loaded)} / ${mb(m.total)}`);
    });
    state.setFiles('asr', r.files);
    note('Speech model', `Whisper tiny (${r.variant}, CPU)`);
  }

  async function startTurn() {
    setError('');
    primeSpeech();
    try {
      rec.current = await record(() => finishTurn());
      setPhase('recording');
    } catch (e: any) {
      setError(`Microphone unavailable: ${e.message}`);
    }
  }

  async function finishTurn() {
    const r = rec.current;
    if (!r || !loaded) return;
    rec.current = null;
    setPhase('thinking');
    setLive('');
    const stopped = performance.now();
    // Larger models cannot spare the memory, so speech recognition is released during generation.
    const release = loaded !== 'tiny';
    try {
      const audio = await r.stop();
      const audioSec = audio.length / 16000;
      if (audioSec < 0.4 || loudness(audio) < 0.005) throw new Error('I did not hear anything. Try again, closer to the microphone.');
      if (!asr.alive) {
        setStatus('Reloading speech recognition…');
        await loadAsr();
      }
      setStatus('Transcribing…');
      const heard = await asr.call<any>({ type: 'transcribe', audio }, undefined, [audio.buffer]);
      if (release) asr.stop();
      if (!heard.text) throw new Error('Nothing was transcribed. Try again.');
      setHistory((h) => [...h, { role: 'user', content: heard.text }]);

      setStatus('Thinking…');
      state.markBusy(loaded, 'generate');
      let buffer = '';
      let toSpeechMs: number | null = null;
      const speech: Promise<boolean>[] = [];
      const speak = (s: string) => speech.push(say(s, () => (toSpeechMs ??= performance.now() - stopped)));
      const g = await llm.call<any>(
        { type: 'generate', messages: buildMessages(history, heard.text), maxNewTokens: 80 },
        (m) => {
          if (m.type !== 'token') return;
          setLive((t) => t + m.piece);
          const { ready, rest } = takeSentences(buffer + m.piece);
          buffer = rest;
          ready.forEach(speak);
        },
        [],
        45_000,
      );
      state.clearBusy();
      if (buffer.trim()) speak(buffer.trim());
      setHistory((h) => [...h, { role: 'assistant', content: g.text }]);
      setLive('');
      setStatus('Speaking…');
      const spoke = (await Promise.all(speech)).every(Boolean);
      if (!spoke) setError('The reply could not be read aloud. Check the ringer volume and the French voice.');

      const entry: Exchange = {
        session, at: Date.now(), model: loaded, device, online: navigator.onLine,
        heard: heard.text, reply: g.text, audioSec, asrMs: heard.ms, firstTokenMs: g.firstTokenMs,
        genMs: g.totalMs, tokensPerSec: g.tokensPerSec, promptTokens: g.promptTokens, toSpeechMs,
      };
      await addExchange(entry);
      setLog((l) => [...l, entry]);
    } catch (e: any) {
      state.clearBusy();
      setError(e.message);
      if (/memory|crash|device|buffer|response/i.test(e.message)) {
        llm.stop();
        asr.stop();
        setResults(state.setResult(loaded, { crashed: true }));
        setLoaded(null);
        setStatus('');
        setPhase('setup');
        return;
      }
    }
    setStatus('');
    setPhase('ready');
  }

  async function offlineCheck() {
    const lines: string[] = [];
    const line = (ok: boolean, text: string) => lines.push(`${ok ? '✅' : '❌'} ${text}`);
    line(!!navigator.serviceWorker?.controller, 'App shell is served by the service worker');
    const s = spec(model);
    const file = s.dataFile[device];
    line(!!file && (await completedSize(weightsName(s.repo, s.revision, file))) !== null, `${s.label} weights are saved`);
    const cache = await caches.open(MODEL_CACHE);
    for (const [key, label] of [[`${model}-${device}`, s.label], ['asr', 'Whisper']]) {
      const files = state.getFiles()[key] ?? [];
      let missing = 0;
      for (const f of files) if (!(await cache.match(f))) missing++;
      line(files.length > 0 && !missing, `${label} files cached (${files.length - missing}/${files.length})`);
    }
    line(!!frenchVoice(), 'An on-device French voice is installed');
    lines.push('Final proof: turn on Airplane Mode, close the app, reopen it and finish one exchange.');
    setCheck(lines);
  }

  function release() {
    llm.stop();
    asr.stop();
    setLoaded(null);
    setPhase('setup');
  }

  const report = () =>
    JSON.stringify(
      {
        userAgent: navigator.userAgent,
        standalone: matchMedia('(display-mode: standalone)').matches,
        gpu, info, results,
        exchanges: run.map(({ heard: _h, reply: _r, session: _s, ...m }) => m),
      },
      null, 1,
    );

  const busy = phase === 'loading' || phase === 'thinking';
  const next = nextToTry(results, webgpu);
  const offline = run.filter((e) => !e.online).length;

  return (
    <main>
      <h1>Parle <small>feasibility test</small></h1>
      {!matchMedia('(display-mode: standalone)').matches && (
        <p className="card">On iPhone: tap Share, then “Add to Home Screen”, and do the download from that icon. It keeps its own storage.</p>
      )}

      <section className="card">
        <label>
          Model
          <select value={choice} disabled={busy || phase === 'recording'} onChange={(e) => { setChoice(e.target.value as any); release(); }}>
            <option value="auto">Automatic ({spec(pickModel(results, webgpu)).label})</option>
            {MODELS.map((m) => (
              <option key={m.id} value={m.id} disabled={!webgpu && !m.dtype.wasm}>
                {m.label}, {m.approxMB} MB{results[m.id]?.crashed ? ' (crashed before)' : ''}
              </option>
            ))}
          </select>
        </label>
        <p className="muted">{spec(model).note}</p>
        {gpu && !webgpu && <p className="warn">This browser has no WebGPU with 16-bit support, which every language model here needs. On iPhone, update to iOS 26 or later.</p>}
        {loaded !== model ? (
          <button disabled={!gpu || !webgpu || busy} onClick={load}>Download and start</button>
        ) : (
          <button className="secondary" disabled={busy || phase === 'recording'} onClick={release}>Release memory</button>
        )}
        {next && phase === 'ready' && (
          <button className="secondary" onClick={() => { release(); setChoice(next); }}>
            This model passed. Try {spec(next).label} next
          </button>
        )}
      </section>

      {status && <p role="status" className="status">{status}</p>}
      {error && <p role="alert" className="warn card">{error}</p>}

      <section className="chat">
        {history.map((t, i) => <p key={i} className={t.role} lang="fr">{t.content}</p>)}
        {live && <p className="assistant" lang="fr">{live}</p>}
      </section>

      {phase === 'recording' && <button className="talk stop" onClick={finishTurn}>Stop</button>}
      {phase === 'ready' && loaded && <button className="talk" onClick={startTurn}>Speak French</button>}

      <section className="card">
        <h2>Ten-exchange test: {Math.min(run.length, 10)}/10 {run.length >= 10 ? '✅' : ''}</h2>
        <p className="muted">
          Offline exchanges: {offline}. Targets: first token under {secs(LIMITS.firstTokenMs)}, at least {LIMITS.tokensPerSec} tokens/s.
        </p>
        <div className="scroll">
          <table>
            <thead><tr><th>#</th><th>Speech→text</th><th>First token</th><th>Tok/s</th><th>Until voice</th><th>Net</th></tr></thead>
            <tbody>
              {run.map((e, i) => (
                <tr key={e.at}>
                  <td>{i + 1}</td><td>{secs(e.asrMs)}</td><td>{secs(e.firstTokenMs)}</td><td>{e.tokensPerSec.toFixed(1)}</td>
                  <td>{e.toSpeechMs === null ? 'none' : secs(e.toSpeechMs)}</td><td>{e.online ? 'on' : 'off'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card">
        <h2>Diagnostics</h2>
        <dl>
          <dt>WebGPU</dt><dd>{gpu ? (gpu.webgpu ? (gpu.f16 ? 'yes, 16-bit' : 'yes, no 16-bit') : 'no') : 'checking'}</dd>
          <dt>French voice</dt><dd>{frenchVoice()?.name ?? 'none found yet'}</dd>
          <dt>Saved exchanges</dt><dd>{log.length}</dd>
          {Object.entries(info).map(([k, v]) => <div key={k} className="pair"><dt>{k}</dt><dd>{v}</dd></div>)}
        </dl>
        <button className="secondary" disabled={busy} onClick={offlineCheck}>Check offline readiness</button>
        {check.map((c) => <p key={c}>{c}</p>)}
        <button className="secondary" onClick={() => navigator.clipboard.writeText(report()).then(() => setStatus('Report copied.'))}>
          Copy test report
        </button>
        <button className="secondary" disabled={busy} onClick={() => { state.clearResults(); setResults({}); setError(''); }}>
          Forget model results
        </button>
      </section>
    </main>
  );
}
