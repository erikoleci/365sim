import { describe, it, expect, vi, beforeEach } from 'vitest';
const db = { events: [], match: { id: 'l365-1', home_team: 'Bayern', away_team: 'PSG', start_time: new Date(Date.now() - 3600e3).toISOString(), status: 'LIVE' } };
vi.mock('../server/db.js', () => {
  const query = async (sql, p = []) => {
    if (/FROM matches_cache/.test(sql)) return { rows: [db.match] };
    if (/SELECT id, team, player, detail FROM match_events/.test(sql)) return { rows: db.events.filter((x) => x.type === p[1]).map((x) => ({ ...x })) };
    if (/SELECT id, team, type, player, minute FROM match_events/.test(sql)) return { rows: db.events.filter((x) => /CARD/.test(x.type)).map((x) => ({ ...x })) };
    if (/UPDATE match_events SET player/.test(sql)) { db.events.find((x) => x.id === p[0]).player = p[1]; return { rows: [] }; }
    return { rows: [] };
  };
  return { pool: { query }, default: { query } };
});
const { runFlashscore, __resetForTests } = await import('../server/flashscore.js');

const list = () => ({ competitions: [{ competition: { name: 'UCL' }, matches: [{ id: 'fs1', start_time: db.match.start_time, home: { name: 'Bayern' }, away: { name: 'PSG' }, home_score: 0, away_score: 0 }] }] });
const mk = (incidents) => async (url) => ({ ok: true, json: async () => (url.includes('/matches/summary') ? { periods: [{ period: '2nd Half', incidents }] } : list()) });
const card = (min, type, name, team = 'home') => ({ team, minute: `${min}'`, minute_number: min, type, player: { name } });
const ev = (id, type, minute, extra = {}) => ({ id, type, team: 'home', player: null, minute, detail: '1', half: 2, ...extra });

describe('Flashscore: card names and second yellows', () => {
  beforeEach(() => { db.events = []; __resetForTests(); process.env.FLASHSCORE_URL = 'http://fs:8000'; });

  it('names the cards and marks a red that Flashscore shows as a second yellow', async () => {
    db.events.push(ev(1, 'YELLOW_CARD', 62), ev(2, 'RED_CARD', 84));
    await runFlashscore({ fetchImpl: mk([card(62, 'Yellow Card', 'Comuzzo P.'), card(84, 'Yellow/Red Card', 'Comuzzo P.')]) });
    expect(db.events[0].player).toBe('Comuzzo P.');
    expect(db.events[1].player).toBe('Comuzzo P. (2nd yellow)');
  });
  it('a straight red gets the name and no mark', async () => {
    db.events.push(ev(1, 'RED_CARD', 84));
    await runFlashscore({ fetchImpl: mk([card(84, 'Red Card', 'Silva T.')]) });
    expect(db.events[0].player).toBe('Silva T.');
  });
  it('a card the provider missed does not shift the others (linked by minute, nothing added)', async () => {
    db.events.push(ev(1, 'YELLOW_CARD', 63, { detail: '2' }));
    await runFlashscore({ fetchImpl: mk([card(62, 'Yellow Card', 'Comuzzo P.'), card(63, 'Yellow Card', 'Abate I.')]) });
    expect(db.events).toHaveLength(1);
    expect(db.events[0].player).toBe('Abate I.');
  });
  it('keeps a name the provider already wrote and only adds the mark', async () => {
    db.events.push(ev(1, 'YELLOW_CARD', 62, { player: 'Pietro Comuzzo' }), ev(2, 'RED_CARD', 84, { player: 'Pietro Comuzzo' }));
    await runFlashscore({ fetchImpl: mk([card(62, 'Yellow Card', 'Comuzzo P.'), card(84, 'Yellow/Red Card', 'Comuzzo P.')]) });
    expect(db.events[0].player).toBe('Pietro Comuzzo');
    expect(db.events[1].player).toBe('Pietro Comuzzo (2nd yellow)');
  });
  it('a card more than a minute away is not linked', async () => {
    db.events.push(ev(1, 'YELLOW_CARD', 62));
    await runFlashscore({ fetchImpl: mk([card(70, 'Yellow Card', 'Other P.')]) });
    expect(db.events[0].player).toBeNull();
  });
});
