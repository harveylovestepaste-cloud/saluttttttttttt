export function frenchVoice(): SpeechSynthesisVoice | undefined {
  const voices = speechSynthesis.getVoices().filter((v) => v.lang.replace('_', '-').startsWith('fr') && v.localService);
  return voices.find((v) => v.lang.replace('_', '-') === 'fr-FR') ?? voices[0];
}

/** Call from a tap: iOS only allows speech after the user has triggered it once. */
export function primeSpeech() {
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(' ');
  u.volume = 0;
  speechSynthesis.speak(u);
}

export function say(text: string, onStart?: () => void): Promise<boolean> {
  return new Promise((resolve) => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'fr-FR';
    const voice = frenchVoice();
    if (voice) u.voice = voice;
    u.rate = 0.95;
    let started = false;
    const giveUp = window.setTimeout(() => !started && resolve(false), 8000);
    u.onstart = () => {
      started = true;
      onStart?.();
    };
    u.onend = () => {
      clearTimeout(giveUp);
      resolve(started);
    };
    u.onerror = () => {
      clearTimeout(giveUp);
      resolve(false);
    };
    speechSynthesis.speak(u);
  });
}
