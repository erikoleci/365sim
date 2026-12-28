import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { galaxyRtp, scoreGalaxy, playGems, scoreGems, refillGems, rouletteReturn, POCKETS } from '../components/casino/fun/funMath.ts';
import { getCoins, setCoins, refillCoins, START_COINS } from '../components/casino/fun/coins.ts';
import { funFetch } from '../components/casino/fun/rush/funFetch.ts';

const call = async (url, body) => { const r = await funFetch(`/api/games/${url}`, { body: JSON.stringify({ lobbyId: 'fun', ...body }) }); return { ...(await r.json()), status: r.status }; };

describe('free games', () => {
  it('Galaxy Reels returns about 95% and scores ways', () => {
    expect(galaxyRtp()).toBeGreaterThan(0.93); expect(galaxyRtp()).toBeLessThan(0.97);
    expect(scoreGalaxy([[0, 0, 1], [0, 2, 3], [0, 4, 5], [6, 6, 6], [7, 7, 7]]).wins).toEqual([{ sym: 0, reels: 3, ways: 2, mult: 0.8 }]);
  });
  it('Gem Cascade returns about 95%', () => {
    let t = 0; const n = 100000; for (let i = 0; i < n; i += 1) t += playGems();
    expect(t / n).toBeGreaterThan(0.9); expect(t / n).toBeLessThan(1);
  }, 60000);
  it('Gem Cascade keeps five gems per column after a refill', () => {
    const g = Array.from({ length: 6 }, () => ['BLUE', 'RING', 'CROWN', 'GREEN', 'YELLOW']);
    const s = scoreGems(g); expect(s.cells).toHaveLength(30);
    expect(refillGems(g, s.cells).every((c) => c.length === 5)).toBe(true);
  });
  it('American roulette has 38 pockets and pays 36 for one number', () => {
    expect(POCKETS).toHaveLength(38); expect(rouletteReturn(['7'], '7')).toBe(36); expect(rouletteReturn(['7'], '8')).toBe(0);
  });
  it('one-shot games take the bet, pay the shown win and refuse a bet above the coins', async () => {
    const games = { 'limbo/play': { targetMultiplier: 2 }, 'diamonds/play': {}, 'slots/play': {}, 'dice/play': { rollUnder: 50 }, 'wheel/play': { risk: 'medium' }, 'plinko/play': { risk: 'medium' }, 'keno/play': { picks: [1, 2, 3, 4] }, 'baccarat/play': { side: 'player' }, 'crate-run/play': { difficulty: 'normal' } };
    for (const [url, extra] of Object.entries(games)) {
      refillCoins();
      const r = await call(url, { betCents: 100, ...extra });
      expect([url, r.status, r.error]).toEqual([url, 200, undefined]);
      expect([url, getCoins()]).toEqual([url, START_COINS - 100 + r.payoutCents]);
      setCoins(50);
      expect([url, (await call(url, { betCents: 100, ...extra })).status]).toEqual([url, 409]);
      expect(getCoins()).toBe(50);
    }
  });
  it('step games keep the round between calls', async () => {
    refillCoins();
    const c = await call('chicken/start', { betCents: 100, difficulty: 'easy' });
    expect(c.status).toBe(200); expect((await call('chicken/step', { betId: c.betId })).status).toBe(200);
    const m = await call('mines/start', { betCents: 100, minesCount: 3 }); expect([m.status, m.error]).toEqual([200, undefined]);
    const h = await call('hilo/start', { betCents: 100 }); expect(h.status).toBe(200);
    const t = await call('dragon-tower/start', { betCents: 100, difficulty: 'medium' }); expect(t.status).toBe(200);
    const b = await call('blackjack/start', { betCents: 100 }); expect(b.status).toBe(200);
  });
  it('never touches the real balance: no call to the 365sim API in the whole folder', () => {
    const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
    for (const f of walk('components/casino/fun').filter((x) => /\.tsx?$/.test(x))) {
      const s = fs.readFileSync(f, 'utf8');
      expect([f, /services\/api|onSetBalance|[^n]fetch\(["'`]/.test(s)]).toEqual([f, false]);
    }
  });
});
