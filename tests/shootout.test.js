import { describe, it, expect, beforeEach } from 'vitest';
import { applyShootoutCode, shootoutSnapshot, shootoutLegOutcome, isShootoutMarket, forgetShootout, restoreShootout } from '../server/shootout.js';

// Bologna - Palermo 15.12, the feed frames in order (Palermo first): 2-1 for Bologna.
const FRAMES = ['20021', '20009', '10021', '10008', '20021', '20009', '10021', '10009', '20021', '20009', '10021', '10008', '20021', '20008', '10021', '10009', '20021', '20009', '1021'];
const run = (id, frames = FRAMES) => frames.forEach((f) => applyShootoutCode(id, f));

describe('shootout tracker', () => {
  beforeEach(() => forgetShootout('m'));
  it('reads the real Bologna - Palermo frames: 2-1, 4 kicks for Bologna, 5 for Palermo', () => {
    run('m');
    expect(shootoutSnapshot('m')).toMatchObject({ homeScored: 2, awayScored: 1, homeTaken: 4, awayTaken: 5, ended: true });
  });
  it('a repeated result frame is not counted twice, and nothing counts after the end', () => {
    run('m', ['10021', '10008', '10008', '20021', '20009', '20009', '1021', '10021', '10008']);
    expect(shootoutSnapshot('m')).toMatchObject({ homeScored: 1, awayScored: 0, homeTaken: 1, awayTaken: 1, ended: true });
  });
  it('a result of the other side than the kick is ignored; unrelated codes change nothing', () => {
    expect(applyShootoutCode('m', '10021')).toBe(true);
    expect(applyShootoutCode('m', '20008')).toBe(false);
    expect(applyShootoutCode('m', '11004')).toBe(false);
    expect(shootoutSnapshot('m')).toBeNull();
  });
  it('restores from the database', () => {
    restoreShootout('m', { homeScored: 3, awayScored: 2, homeTaken: 5, awayTaken: 5, ended: true });
    expect(shootoutSnapshot('m')).toMatchObject({ homeScored: 3, awayScored: 2, homeTaken: 5, awayTaken: 5, ended: true });
  });
});

describe('shootout market settlement', () => {
  const snap = { homeScored: 2, awayScored: 1, homeTaken: 4, awayTaken: 5, ended: true };
  it('is recognised', () => {
    for (const n of ['Skuadra qe kualifikohet', 'Rezulat i Sakte me Penallti', 'Penallti Te Shenuara Total 7.5', 'Totali i Penalltive te Gjuajtura 9.5', 'Totali i Penalltive te Shenuara Pritesi 3.5', 'Totali i Penalltive te Shenuara Udhetuesi 3.5']) expect(isShootoutMarket(n)).toBe(true);
    expect(isShootoutMarket('Rezultat Final')).toBe(false);
  });
  it('to qualify = the shootout winner', () => {
    expect(shootoutLegOutcome('Skuadra qe kualifikohet', '1', snap)).toBe('WON');
    expect(shootoutLegOutcome('Skuadra qe kualifikohet', '2', snap)).toBe('LOST');
  });
  it('exact shootout score', () => {
    expect(shootoutLegOutcome('Rezulat i Sakte me Penallti', '2:1', snap)).toBe('WON');
    expect(shootoutLegOutcome('Rezulat i Sakte me Penallti', '1:2', snap)).toBe('LOST');
  });
  it('waits for the end of the shootout', () => {
    expect(shootoutLegOutcome('Skuadra qe kualifikohet', '1', { ...snap, ended: false })).toBeNull();
    expect(shootoutLegOutcome('Skuadra qe kualifikohet', '1', null)).toBeNull();
  });
  it('totals stay for the owner until SHOOTOUT_TOTALS_AUTO is on; then 1 = Over, 2 = Under, never a push', () => {
    expect(shootoutLegOutcome('Penallti Te Shenuara Total 2.5', '1', snap, { totalsAuto: false })).toBeNull();
    const on = { totalsAuto: true };
    expect(shootoutLegOutcome('Penallti Te Shenuara Total 2.5', '1', snap, on)).toBe('WON');  // 3 scored
    expect(shootoutLegOutcome('Penallti Te Shenuara Total 2.5', '2', snap, on)).toBe('LOST');
    expect(shootoutLegOutcome('Totali i Penalltive te Gjuajtura 9.5', '1', snap, on)).toBe('LOST'); // 9 taken
    expect(shootoutLegOutcome('Totali i Penalltive te Shenuara Pritesi 3.5', '2', snap, on)).toBe('WON'); // home 2
    expect(shootoutLegOutcome('Totali i Penalltive te Shenuara Udhetuesi 3.5', '1', snap, on)).toBe('LOST');
    expect(shootoutLegOutcome('Penallti Te Shenuara Total 3', '1', snap, on)).toBeNull(); // a whole line landing on the value
  });
});

import { markFullTime, clearFullTime, isOfferedShootoutMarket } from '../server/shootout.js';
import { getBetBlockReason } from '../server/marketRules.js';

describe('shootout markets in play', () => {
  const id = 'l365-so';
  const NOW = Date.now();
  const row = () => ({ id, home_team: 'Napoli', away_team: 'Fiorentina', status: 'LIVE', live_status: '2H', live_minute: '90:46', live_home_score: 1, live_away_score: 1, start_time: new Date(NOW - 130 * 60000).toISOString() });
  const block = (name, opt, now = NOW + 60000) => getBetBlockReason(row(), { id: 'm-' + name, name }, { id: opt, name: opt }, now);
  beforeEach(() => { forgetShootout(id); clearFullTime(id); delete process.env.SHOOTOUT_TOTALS_AUTO; });

  it('closed until the final whistle has been seen, open from then on, and everything else is over', () => {
    expect(block('Skuadra qe kualifikohet', '1')).toBe('SHOOTOUT_NOT_STARTED');
    markFullTime(id, 5400);
    expect(block('Skuadra qe kualifikohet', '1')).toBeNull();
    expect(block('Rezulat i Sakte me Penallti', '2:1')).toBeNull();
    expect(block('Rezultat Final', '1')).toBe('REGULAR_TIME_OVER');
    expect(block('Numri i Golave ne Ndeshje', 'Lart 2.5')).toBe('REGULAR_TIME_OVER');
  });
  it('totals are not offered until SHOOTOUT_TOTALS_AUTO=1', () => {
    markFullTime(id, 5400);
    expect(isOfferedShootoutMarket('Penallti Te Shenuara Total 7.5')).toBe(false);
    expect(block('Penallti Te Shenuara Total 7.5', '1')).toBe('NO_SETTLEMENT_RULE');
    process.env.SHOOTOUT_TOTALS_AUTO = '1';
    expect(block('Penallti Te Shenuara Total 7.5', '1')).toBeNull();
  });
  it('pauses a few seconds after every kick, closes a decided line and closes at the end', () => {
    markFullTime(id, 5400);
    ['20021', '20008', '10021', '10008'].forEach((c) => applyShootoutCode(id, c));
    expect(block('Rezulat i Sakte me Penallti', '2:1', Date.now() + 1000)).toBe('SHOOTOUT_PAUSE');
    expect(block('Rezulat i Sakte me Penallti', '2:1')).toBeNull();
    expect(block('Rezulat i Sakte me Penallti', '1:0')).toBe('OUTCOME_DECIDED'); // 1-1 already: 1:0 can no longer happen
    expect(block('Skuadra qe kualifikohet', '1')).toBeNull();
    applyShootoutCode(id, '1021');
    expect(block('Skuadra qe kualifikohet', '1')).toBe('MATCH_FINISHED');
  });
});

describe('a shootout "over" with no kick read settles nothing (l365-5403445, 18.12.2026)', () => {
  it('0-0 ended, no kicks: every shootout market stays open', async () => {
    const { shootoutLegOutcome } = await import('../server/shootout.js');
    const snap = { homeScored: 0, awayScored: 0, homeTaken: 0, awayTaken: 0, ended: true };
    for (const [m, o] of [['Rezulat i Sakte me Penallti', '0:0'], ['Rezulat i Sakte me Penallti', '4:3'], ['Skuadra qe kualifikohet', '1'], ['Penallti Te Shenuara Total 7.5', '1']]) {
      expect(shootoutLegOutcome(m, o, snap, { totalsAuto: true }), m + ' ' + o).toBeNull();
    }
  });
  it('a real 4-3 still settles', async () => {
    const { shootoutLegOutcome } = await import('../server/shootout.js');
    const snap = { homeScored: 4, awayScored: 3, homeTaken: 5, awayTaken: 5, ended: true };
    expect(shootoutLegOutcome('Rezulat i Sakte me Penallti', '4:3', snap)).toBe('WON');
    expect(shootoutLegOutcome('Skuadra qe kualifikohet', '2', snap)).toBe('LOST');
  });
});
