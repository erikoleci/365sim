import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { guessLite } from '../utils/liteMode.ts';

const setup = ({ search = '', cores = 8, memory = 8, saveData = false, reduce = false, saved = null } = {}) => {
  const store = saved === null ? {} : { casinoLite2: saved };
  vi.stubGlobal('window', { location: { search }, matchMedia: () => ({ matches: reduce }) });
  vi.stubGlobal('navigator', { hardwareConcurrency: cores, deviceMemory: memory, connection: { saveData } });
  vi.stubGlobal('localStorage', { getItem: (k) => (k in store ? store[k] : null), setItem: () => {} });
};
afterEach(() => vi.unstubAllGlobals());

describe('lite casino mode', () => {
  it('a strong phone stays in the full look', () => { setup(); expect(guessLite()).toBe(false); });
  it('few cores, little memory, data saver or reduced motion switch it on', () => {
    setup({ cores: 4 }); expect(guessLite()).toBe(true);
    setup({ memory: 2 }); expect(guessLite()).toBe(true);
    setup({ saveData: true }); expect(guessLite()).toBe(true);
    setup({ reduce: true }); expect(guessLite()).toBe(true);
  });
  it('a measured result is remembered and wins over the guess', () => {
    setup({ cores: 4, saved: '0' }); expect(guessLite()).toBe(false);
    setup({ saved: '1' }); expect(guessLite()).toBe(true);
  });
  it('?lite=1 / ?lite=0 force it either way', () => {
    setup({ search: '?lite=1' }); expect(guessLite()).toBe(true);
    setup({ search: '?lite=0', cores: 2 }); expect(guessLite()).toBe(false);
  });
});
