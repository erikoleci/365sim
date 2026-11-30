import { describe, it, expect, afterEach } from 'vitest';
import { decideScorerLeg, sameNameTokens, isScorerMarketName, playerScorerOffered } from '../server/playerScorer.js';
import { getBetBlockReason, describeMarket, hidePlayerOdds } from '../server/marketRules.js';

const g = (player, team = 'home', detail = '') => ({ team, player, detail });

describe('player names', () => {
  it('"Diks, Kevin" is "Kevin Diks"; accents and case are ignored', () => {
    expect(sameNameTokens('Diks, Kevin', 'Kevin Diks')).toBe(true);
    expect(sameNameTokens('Dorgeles, Nene', 'nene dorgelès')).toBe(true);
    expect(sameNameTokens('Van Dijk, Virgil', 'Virgil van Dijk')).toBe(true);
  });
  it('different players, or a single word, never match', () => {
    expect(sameNameTokens('Diks, Kevin', 'Kevin Diaz')).toBe(false);
    expect(sameNameTokens('Salah', 'Mohamed Salah')).toBe(false);
    expect(sameNameTokens('M. Salah', 'Mohamed Salah')).toBe(false);
  });
});

describe('decideScorerLeg', () => {
  it('a goal with the name is NOT paid automatically (own goals look the same): left to the admin', () => {
    expect(decideScorerLeg('Diks, Kevin', [g('Kevin Diks'), g('')], 2, 0)).toBeNull();
  });
  it('WON automatically only when PLAYER_SCORER_AUTO_WIN is on', () => {
    expect(decideScorerLeg('Diks, Kevin', [g('Kevin Diks'), g('')], 2, 0, { autoWin: true })).toBe('WON');
    expect(decideScorerLeg('Diks, Kevin', [g('Kevin Diks (a.g.)')], 1, 0, { autoWin: true })).toBeNull();
  });
  it('LOST only when every goal is logged with a name and none is his', () => {
    expect(decideScorerLeg('Salah, Mohamed', [g('Kevin Diks'), g('Eren Dinkci', 'away')], 1, 1)).toBe('LOST');
  });
  it('0-0 and no goal logged: LOST', () => { expect(decideScorerLeg('Salah, Mohamed', [], 0, 0)).toBe('LOST'); });
  it('stays open (null) when a goal is missing from the log or has no name', () => {
    expect(decideScorerLeg('Salah, Mohamed', [g('Kevin Diks')], 1, 1)).toBeNull();
    expect(decideScorerLeg('Salah, Mohamed', [g('Kevin Diks'), g('')], 1, 1)).toBeNull();
    expect(decideScorerLeg('Salah, Mohamed', [g('Kevin Diks')], 2, 0)).toBeNull();
  });
  it('a score with no goal rows at all is never LOST', () => { expect(decideScorerLeg('Salah, Mohamed', [], 1, 0)).toBeNull(); });
  it('an own goal that matches the name is left to the admin', () => {
    expect(decideScorerLeg('Diks, Kevin', [g('Kevin Diks (OG)')], 1, 0)).toBeNull();
    expect(decideScorerLeg('Diks, Kevin', [g('Kevin Diks (a.g.)')], 1, 0)).toBeNull();
    expect(decideScorerLeg('Diks, Kevin', [g('Kevin Diks', 'home', 'own goal')], 1, 0)).toBeNull();
  });
  it('an unusable score is never decided', () => { expect(decideScorerLeg('Diks, Kevin', [g('Kevin Diks')], NaN, 0)).toBeNull(); });
});

describe('the market is offered only for the chosen leagues and only before kick-off', () => {
  const now = Date.parse('2026-11-29T12:00:00Z');
  const row = (league, startIso) => ({ id: 'l365-1', league, start_time: startIso, home_team: 'Liverpool', away_team: 'Everton', status: 'UPCOMING' });
  const market = { id: 'shenon_gol_lojtari_m9067', name: 'Shenon Gol Lojtari' };
  const prev = process.env.PLAYER_SCORER_LEAGUES;
  afterEach(() => { if (prev === undefined) delete process.env.PLAYER_SCORER_LEAGUES; else process.env.PLAYER_SCORER_LEAGUES = prev; });

  it('recognises the provider market name', () => { expect(isScorerMarketName('Shenon Gol Lojtari')).toBe(true); expect(isScorerMarketName('Goli i Parë')).toBe(false); });
  it('off by default: refused', () => {
    delete process.env.PLAYER_SCORER_LEAGUES;
    expect(getBetBlockReason(row('l365_england__england_premier_league', '2026-11-29T15:00:00Z'), market, 'Salah, Mohamed', now)).toBe('NO_PLAYER_DATA');
  });
  it('a listed league, before kick-off: accepted; another league: refused', () => {
    process.env.PLAYER_SCORER_LEAGUES = 'l365_england__england_premier_league';
    expect(getBetBlockReason(row('l365_england__england_premier_league', '2026-11-29T15:00:00Z'), market, 'Salah, Mohamed', now)).toBeNull();
    expect(getBetBlockReason(row('l365_england__england_premier_league_2', '2026-11-29T15:00:00Z'), market, 'Salah, Mohamed', now)).toBe('NO_PLAYER_DATA');
  });
  it('after kick-off the market is closed again', () => {
    process.env.PLAYER_SCORER_LEAGUES = 'l365_england__england_premier_league';
    const r = { ...row('l365_england__england_premier_league', '2026-11-29T11:00:00Z'), status: 'LIVE', live_home_score: 0, live_away_score: 0, live_minute: '60' };
    expect(getBetBlockReason(r, market, 'Salah, Mohamed', now)).not.toBeNull();
    expect(playerScorerOffered(r, now)).toBe(false);
  });
  it('other player markets stay refused even for a listed league', () => {
    process.env.PLAYER_SCORER_LEAGUES = 'l365_england__england_premier_league';
    expect(getBetBlockReason(row('l365_england__england_premier_league', '2026-11-29T15:00:00Z'), { id: 'x', name: 'Lojtari i Ndeshjes' }, 'Salah, Mohamed', now)).toBeTruthy();
  });
  it('the coverage report knows a rule exists for it', () => { expect(describeMarket('shenon_gol_lojtari_m9067', 'Shenon Gol Lojtari').autoSettles).toBe(true); });
});

describe('the board keeps "Shenon Gol Lojtari" where it is offered (30.11: it was hidden by hidePlayerOdds)', () => {
  const prev = process.env.PLAYER_SCORER_LEAGUES;
  afterEach(() => { if (prev === undefined) delete process.env.PLAYER_SCORER_LEAGUES; else process.env.PLAYER_SCORER_LEAGUES = prev; });
  const markets = [
    { name: 'Rezultat Final', options: [{ id: 'HOME', name: '1' }] },
    { name: 'Shenon Gol Lojtari', options: [{ id: 'a', name: 'Salah, Mohamed' }] },
    { name: 'Shënuesi i golit', options: [{ id: 'a', name: 'Mbappe' }] },
  ];
  const row = (league, start) => ({ league, start_time: start });
  const future = new Date(Date.now() + 36e5).toISOString();
  it('listed league, before kick-off: kept; the other player market stays hidden', () => {
    process.env.PLAYER_SCORER_LEAGUES = 'l365_england__premier_league';
    expect(hidePlayerOdds(markets, 'A', 'B', row('l365_england__premier_league', future)).map((m) => m.name)).toEqual(['Rezultat Final', 'Shenon Gol Lojtari']);
  });
  it('other league, started match, or no row: hidden as before', () => {
    process.env.PLAYER_SCORER_LEAGUES = 'l365_england__premier_league';
    const past = new Date(Date.now() - 36e5).toISOString();
    expect(hidePlayerOdds(markets, 'A', 'B', row('l365_spain__laliga', future)).map((m) => m.name)).toEqual(['Rezultat Final']);
    expect(hidePlayerOdds(markets, 'A', 'B', row('l365_england__premier_league', past)).map((m) => m.name)).toEqual(['Rezultat Final']);
    expect(hidePlayerOdds(markets, 'A', 'B').map((m) => m.name)).toEqual(['Rezultat Final']);
  });
});
