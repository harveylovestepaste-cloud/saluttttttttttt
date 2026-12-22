export interface Turn { role: 'user' | 'assistant'; content: string }
export interface Msg { role: 'system' | 'user' | 'assistant'; content: string }

export const SYSTEM =
  'Tu es une tutrice de français patiente. Réponds uniquement en français simple, ' +
  'en une ou deux phrases courtes, puis pose une question.';

/**
 * Short prompts on purpose: a single prefill of roughly 900 tokens has been reported to crash
 * Safari's GPU process on iPhone. 1200 characters of history stays well below that.
 */
export function buildMessages(history: Turn[], userText: string, maxChars = 1200): Msg[] {
  const latest = userText.slice(0, 400);
  const kept: Turn[] = [];
  let used = latest.length;
  for (let i = history.length - 2; i >= 0; i -= 2) {
    const pair = history.slice(i, i + 2);
    const size = pair.reduce((n, t) => n + t.content.length, 0);
    if (used + size > maxChars) break;
    kept.unshift(...pair);
    used += size;
  }
  return [{ role: 'system', content: SYSTEM }, ...kept, { role: 'user', content: latest }];
}

/** Split off finished sentences so speech can start before generation ends. */
export function takeSentences(buffer: string): { ready: string[]; rest: string } {
  const ready: string[] = [];
  let rest = buffer;
  for (let m; (m = rest.match(/^\s*([\s\S]*?[.!?…]+)(?=\s)/)); ) {
    ready.push(m[1].trim());
    rest = rest.slice(m[0].length);
  }
  return { ready, rest };
}
