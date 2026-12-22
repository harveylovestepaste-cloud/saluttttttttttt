import { describe, expect, it } from 'vitest';
import { buildMessages, takeSentences, type Turn } from '../src/lib/prompt';
import { nextToTry, pickModel } from '../src/lib/selection';
import { lazyBytes } from '../src/lib/storage';

const good = { bench: { firstTokenMs: 900, tokensPerSec: 25 } };
const slow = { bench: { firstTokenMs: 9000, tokensPerSec: 2 } };

describe('automatic model selection', () => {
  it('starts small, then offers the next size after a pass', () => {
    expect(pickModel({}, true)).toBe('tiny');
    expect(nextToTry({}, true)).toBeNull();
    expect(nextToTry({ tiny: good }, true)).toBe('standard');
  });
  it('never picks a model that crashed or was too slow', () => {
    expect(pickModel({ tiny: good, standard: good, large: { ...good, crashed: true } }, true)).toBe('standard');
    expect(pickModel({ tiny: good, standard: slow }, true)).toBe('tiny');
    expect(nextToTry({ tiny: good, standard: slow }, true)).toBeNull();
  });
  it('only uses the small model without WebGPU', () => {
    expect(pickModel({ standard: good }, false)).toBe('tiny');
    expect(nextToTry({ tiny: good }, false)).toBeNull();
  });
});

describe('conversation', () => {
  it('keeps prompts short and keeps the latest turn', () => {
    const history: Turn[] = Array.from({ length: 40 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: 'x'.repeat(100) }));
    const msgs = buildMessages(history, 'Salut');
    expect(msgs.at(-1)!.content).toBe('Salut');
    expect(msgs.slice(1).reduce((n, m) => n + m.content.length, 0)).toBeLessThanOrEqual(1200);
    expect(msgs[1].role).toBe('user');
  });
  it('releases finished sentences only', () => {
    expect(takeSentences('Très bien ! Et toi ? Je')).toEqual({ ready: ['Très bien !', 'Et toi ?'], rest: ' Je' });
    expect(takeSentences('Il coûte 3.50').ready).toEqual([]);
  });
});

describe('lazy weights', () => {
  it('reads requested ranges from the file handle', () => {
    const disk = new Uint8Array([10, 11, 12, 13, 14, 15]);
    const data = lazyBytes({
      getSize: () => disk.length,
      read: (buf, { at }) => (buf.set(disk.subarray(at, at + buf.byteLength)), buf.byteLength),
    });
    expect(data.byteLength).toBe(6);
    expect([...data.subarray(2, 5)]).toEqual([12, 13, 14]);
    expect([...data.subarray(0, 2)]).toEqual([10, 11]);
  });
});
