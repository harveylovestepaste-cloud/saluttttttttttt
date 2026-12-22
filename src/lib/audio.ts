export interface Recording { stop(): Promise<Float32Array>; cancel(): void }

export async function record(onAutoStop: () => void, maxMs = 20_000): Promise<Recording> {
  setAudioSession('play-and-record');
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
  });
  const rec = new MediaRecorder(stream);
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => chunks.push(e.data);
  rec.start();
  const timer = window.setTimeout(onAutoStop, maxMs);
  const release = () => {
    clearTimeout(timer);
    stream.getTracks().forEach((t) => t.stop()); // turns the microphone off between turns
    setAudioSession('playback');
  };
  return {
    stop: () =>
      new Promise((resolve, reject) => {
        rec.onstop = async () => {
          release();
          try {
            const data = await new Blob(chunks, { type: rec.mimeType }).arrayBuffer();
            const ctx = new OfflineAudioContext(1, 1, 16000);
            resolve((await ctx.decodeAudioData(data)).getChannelData(0).slice());
          } catch (e) {
            reject(e);
          }
        };
        rec.stop();
      }),
    cancel: () => {
      rec.onstop = null;
      if (rec.state !== 'inactive') rec.stop();
      release();
    },
  };
}

function setAudioSession(type: 'playback' | 'play-and-record') {
  const session = (navigator as any).audioSession;
  if (session) session.type = type;
}

export const loudness = (a: Float32Array) => Math.sqrt(a.reduce((s, x) => s + x * x, 0) / (a.length || 1));
