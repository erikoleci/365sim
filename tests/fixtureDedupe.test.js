import { describe, it, expect } from 'vitest';
import { dedupeMatches, sameFixture, sameTeam, teamQualifier } from '../server/fixtureDedupe.js';

const START = '2026-10-10T14:00:00.000Z';
const opt = (n) => Array.from({ length: n }, (_, i) => ({ id: 'o' + i, odds: 2 }));
const base = (o) => ({ startTime: START, status: 'LIVE', markets: [], ...o });

// The same real fixture under two provider ids: the pre-match catalogue record (many markets,
// no live data, shown LIVE only because kickoff has passed) and the in-play record (live data).
const catalogue = base({
  id: 'l365-5122706', homeTeam: 'Chelsea', awayTeam: 'Bournemouth',
  markets: [{ options: opt(40) }],
  currentMinute: '72', currentMinuteEstimated: true, // wall-clock guess, no provider data
});
const inplay = base({
  id: 'l365-5200421', homeTeam: 'Chelsea', awayTeam: 'Bournemouth',
  markets: [{ options: opt(3) }],
  liveHomeScore: 5, liveAwayScore: 1, currentMinute: '75:39', currentMinuteUpdatedAt: 1791646491714, liveStatus: '3',
});

describe('dedupeMatches - same fixture under two provider ids', () => {
  it('keeps the richer odds but takes score/minute/status from the record that has real live data', () => {
    const [m] = dedupeMatches([catalogue, inplay]);
    expect(m.id).toBe('l365-5122706');
    expect(m.liveHomeScore).toBe(5);
    expect(m.liveAwayScore).toBe(1);
    expect(m.currentMinute).toBe('75:39');
    expect(m.currentMinuteEstimated).toBeUndefined();
    expect(m.currentMinuteUpdatedAt).toBe(1791646491714);
    expect(m.liveStatus).toBe('3');
    expect(m.liveSourceId).toBe('l365-5200421');
  });

  it('gives the same result whichever order the rows arrive in', () => {
    const [a] = dedupeMatches([inplay, catalogue]);
    const [b] = dedupeMatches([catalogue, inplay]);
    expect(a).toEqual(b);
  });

  it('a real provider 0-0 is live data (not treated as missing) and beats an empty duplicate', () => {
    const zero = { ...inplay, liveHomeScore: 0, liveAwayScore: 0 };
    const [m] = dedupeMatches([catalogue, zero]);
    expect(m.liveHomeScore).toBe(0);
    expect(m.liveAwayScore).toBe(0);
  });

  it('never mixes the home score of one record with the away score of another', () => {
    const half = { ...catalogue, liveHomeScore: 2 }; // lone half-score on the empty record
    const [m] = dedupeMatches([half, inplay]);
    expect([m.liveHomeScore, m.liveAwayScore]).toEqual([5, 1]);
  });

  it('leaves a single record untouched (no liveSourceId)', () => {
    const [m] = dedupeMatches([inplay]);
    expect(m.liveSourceId).toBeUndefined();
    expect(m.liveHomeScore).toBe(5);
  });

  it('reports the merged ids so they can be logged', () => {
    const seen = [];
    dedupeMatches([catalogue, inplay], (ids, kept, src) => seen.push({ ids: ids.sort(), kept, src }));
    expect(seen).toEqual([{ ids: ['l365-5122706', 'l365-5200421'], kept: 'l365-5122706', src: 'l365-5200421' }]);
  });
});

describe('dedupeMatches - locked pre-match odds must not hide the live prices', () => {
  const locked = (n) => Array.from({ length: n }, (_, i) => ({ id: 'o' + i, odds: 1, suspended: true }));
  it('keeps the in-play record (open prices) over a pre-match record whose prices are all locked', () => {
    const pre = base({ id: 'l365-5253660', homeTeam: 'Gamba Osaka', awayTeam: 'Buriram United', markets: [{ options: locked(3) }] });
    const live = base({ id: 'l365-5257837', homeTeam: 'Gamba Osaka', awayTeam: 'Buriram United', markets: [{ options: opt(3) }],
      liveHomeScore: 0, liveAwayScore: 1, currentMinute: '45:00', currentMinuteUpdatedAt: 1793184598082, liveStatus: 'HT' });
    for (const order of [[pre, live], [live, pre]]) {
      const [m] = dedupeMatches(order);
      expect(m.id).toBe('l365-5257837');
      expect(m.markets[0].options.every((o) => !o.suspended)).toBe(true);
      expect(m.liveHomeScore).toBe(0);
    }
  });
});

describe('fixture identity - similar team names must not merge different fixtures', () => {
  it("a men's match is not merged with the women's / youth / reserve match of the same clubs", () => {
    const men = base({ id: 'l365-1', homeTeam: 'Chelsea', awayTeam: 'Bournemouth', liveHomeScore: 5, liveAwayScore: 1 });
    const women = base({ id: 'l365-2', homeTeam: 'Chelsea W', awayTeam: 'Bournemouth W', liveHomeScore: 0, liveAwayScore: 0 });
    const u21 = base({ id: 'l365-3', homeTeam: 'Chelsea U21', awayTeam: 'Bournemouth U21', liveHomeScore: 1, liveAwayScore: 1 });
    const res = dedupeMatches([men, women, u21]);
    expect(res.map((m) => m.id).sort()).toEqual(['l365-1', 'l365-2', 'l365-3']);
    expect(res.find((m) => m.id === 'l365-1').liveHomeScore).toBe(5);
  });

  it('qualifiers are detected', () => {
    expect(teamQualifier('Chelsea')).toBe('');
    expect(teamQualifier('Chelsea W')).toBe('w');
    expect(teamQualifier('Chelsea Women')).toBe('women');
    expect(teamQualifier('Chelsea U21')).toBe('u21');
    expect(teamQualifier('Chelsea U 21')).toBe('u21');
  });

  it('still matches harmless naming differences and swapped home/away', () => {
    expect(sameFixture({ homeTeam: 'Chelsea FC', awayTeam: 'AFC Bournemouth' }, { homeTeam: 'Chelsea', awayTeam: 'Bournemouth' })).toBe(true);
    expect(sameFixture({ homeTeam: 'Bournemouth', awayTeam: 'Chelsea' }, { homeTeam: 'Chelsea', awayTeam: 'Bournemouth' })).toBe(true);
  });

  it('different fixtures at the same time stay separate', () => {
    const a = base({ id: 'l365-1', homeTeam: 'Ipswich Town', awayTeam: 'Fulham FC' });
    const b = base({ id: 'l365-2', homeTeam: 'Sunderland AFC', awayTeam: 'Brighton Hove Albion' });
    expect(dedupeMatches([a, b])).toHaveLength(2);
  });

  it('the same pairing far apart in time (3h+) is a different fixture', () => {
    const a = base({ id: 'l365-1', homeTeam: 'Chelsea', awayTeam: 'Bournemouth' });
    const b = base({ id: 'l365-2', homeTeam: 'Chelsea', awayTeam: 'Bournemouth', startTime: '2026-10-11T14:00:00.000Z' });
    expect(dedupeMatches([a, b])).toHaveLength(2);
  });
});

describe('abbreviated club names are the same fixture (the duplicate Liverpool-Man City on the live list)', () => {
  const opt2 = (n) => Array.from({ length: n }, (_, i) => ({ id: 'o' + i, odds: 2 }));
  const ghost = { id: 'l365-ghost', homeTeam: 'Liverpool FC', awayTeam: 'Manchester City', startTime: '2026-10-11T15:45:00.000Z', status: 'LIVE', markets: [{ options: opt2(30) }], currentMinute: '60', currentMinuteEstimated: true, liveHomeScore: 0, liveAwayScore: 0 };
  const real = { id: 'l365-real', homeTeam: 'Liverpool', awayTeam: 'Man City', startTime: '2026-10-11T15:45:00.000Z', status: 'LIVE', markets: [{ options: opt2(3) }], currentMinute: '58:49', currentMinuteUpdatedAt: 1791646491714, liveHomeScore: 1, liveAwayScore: 0, liveStatus: '2' };

  it('merges "Liverpool FC v Manchester City" with "Liverpool v Man City" and keeps the real clock/score', () => {
    const res = dedupeMatches([ghost, real]);
    expect(res).toHaveLength(1);
    expect(res[0]).toMatchObject({ currentMinute: '58:49', liveHomeScore: 1, liveAwayScore: 0, liveSourceId: 'l365-real' });
    expect(res[0].currentMinuteEstimated).toBeUndefined();
  });
  it('knows common abbreviations', () => {
    expect(sameFixture({ homeTeam: 'Man Utd', awayTeam: 'Tottenham' }, { homeTeam: 'Manchester United', awayTeam: 'Tottenham Hotspur' })).toBe(true);
    expect(sameFixture({ homeTeam: 'Nottm Forest', awayTeam: 'Wolves' }, { homeTeam: 'Nottingham Forest', awayTeam: 'Wolverhampton Wanderers' })).toBe(true);
  });
  it('but never merges different clubs that share a word', () => {
    expect(sameFixture({ homeTeam: 'Man City', awayTeam: 'Arsenal' }, { homeTeam: 'Man Utd', awayTeam: 'Arsenal' })).toBe(false);
    expect(sameFixture({ homeTeam: 'Sheffield Utd', awayTeam: 'Leeds' }, { homeTeam: 'Sheffield Wed', awayTeam: 'Leeds' })).toBe(false);
    expect(sameFixture({ homeTeam: 'Real Madrid', awayTeam: 'Getafe' }, { homeTeam: 'Real Betis', awayTeam: 'Getafe' })).toBe(false);
    expect(sameFixture({ homeTeam: 'AC Milan', awayTeam: 'Roma' }, { homeTeam: 'Inter Milan', awayTeam: 'Roma' })).toBe(false);
  });
});

describe('dedupeMatches - the final score travels with the FINISHED status', () => {
  it('a merged match that took FINISHED from the in-play twin also takes its final score', () => {
    const cat = base({ id: 'l365-1', homeTeam: 'FC Alverca SAD', awayTeam: 'Casa Pia Lisbon', status: 'UPCOMING', markets: [{ options: opt(40) }] });
    const twin = base({ id: 'l365-2', homeTeam: 'Alverca', awayTeam: 'Casa Pia', status: 'FINISHED', markets: [{ options: opt(3) }], score: { home: 1, away: 1 }, liveHomeScore: 1, liveAwayScore: 1 });
    const [m] = dedupeMatches([cat, twin]);
    expect(m.status).toBe('FINISHED');
    expect(m.score).toMatchObject({ home: 1, away: 1 });
  });
  it('does not invent a score when no record has one', () => {
    const cat = base({ id: 'l365-1', homeTeam: 'Chelsea', awayTeam: 'Bournemouth', status: 'UPCOMING', markets: [{ options: opt(40) }] });
    const twin = base({ id: 'l365-2', homeTeam: 'Chelsea', awayTeam: 'Bournemouth', status: 'FINISHED', markets: [{ options: opt(3) }] });
    expect(dedupeMatches([cat, twin])[0].score).toBeUndefined();
  });
});

describe('club written with and without its legal prefix (SSC Napoli / Napoli)', () => {
  it('is one fixture: the live record without odds and the half-time record with odds merge into one row', () => {
    const live = base({ id: 'l365-1', homeTeam: 'SSC Napoli', awayTeam: 'Torino FC', markets: [], liveHomeScore: 0, liveAwayScore: 0, currentMinute: '45:59', currentMinuteUpdatedAt: 1791646491714, liveStatus: '3' });
    const withOdds = base({ id: 'l365-2', homeTeam: 'Napoli', awayTeam: 'Torino', markets: [{ options: opt(30) }] });
    const merged = dedupeMatches([live, withOdds]);
    expect(merged).toHaveLength(1);
    expect(merged[0].markets[0].options).toHaveLength(30);
  });
  it('AS Monaco / Monaco, AJ Auxerre / Auxerre, RC Strasbourg / Strasbourg, AS Roma / Roma are the same club', () => {
    for (const [a, b] of [['AS Monaco', 'Monaco'], ['AJ Auxerre', 'Auxerre'], ['RC Strasbourg', 'Strasbourg'], ['AS Roma', 'Roma'], ['SS Lazio', 'Lazio']]) {
      expect(sameFixture({ homeTeam: a, awayTeam: 'Brest' }, { homeTeam: b, awayTeam: 'Brest' })).toBe(true);
    }
  });
  it('SCU Torreense / Torreense and SL Benfica / Benfica are the same fixture (Portugal Cup, two league names)', () => {
    expect(sameFixture({ homeTeam: 'Torreense', awayTeam: 'Benfica' }, { homeTeam: 'SCU Torreense', awayTeam: 'SL Benfica' })).toBe(true);
  });
  it('a prefix does not merge two different clubs (Sporting Braga vs SL Benfica stays apart from Benfica Castelo Branco)', () => {
    expect(sameFixture({ homeTeam: 'SL Benfica', awayTeam: 'Braga' }, { homeTeam: 'Benfica Castelo Branco', awayTeam: 'Braga' })).toBe(false);
  });
  it('different clubs stay different', () => {
    for (const [a, b] of [['AS Roma', 'Lazio'], ['Napoli', 'AS Roma'], ['Inter', 'AS Monaco'], ['SSC Napoli', 'Torino']]) {
      expect(sameFixture({ homeTeam: a, awayTeam: 'X Team' }, { homeTeam: b, awayTeam: 'X Team' })).toBe(false);
    }
  });
  it('a youth or women side is still not the senior side', () => {
    expect(sameFixture({ homeTeam: 'AS Roma W', awayTeam: 'Brest' }, { homeTeam: 'Roma', awayTeam: 'Brest' })).toBe(false);
  });
});

import { displayClubName } from '../server/fixtureDedupe.js';
describe('displayClubName: the player sees the club without its legal prefix', () => {
  it('SSC Napoli -> Napoli, SL Benfica -> Benfica, SCU Torreense -> Torreense', () => {
    expect(displayClubName('SSC Napoli')).toBe('Napoli');
    expect(displayClubName('SL Benfica')).toBe('Benfica');
    expect(displayClubName('Real Betis Seville')).toBe('Real Betis');
    expect(displayClubName('SCU Torreense')).toBe('Torreense');
    expect(displayClubName('AS Roma')).toBe('Roma');
  });
  it('leaves other names alone (no prefix, short remainder, a number)', () => {
    for (const n of ['Napoli', 'Manchester City', 'Arsenal FC', 'AS Io', 'SV 07 Elversberg', 'Benfica B', '']) expect(displayClubName(n), n).toBe(n);
  });
});

describe('a club written as its initials by one feed (PSG / Paris Saint-Germain)', () => {
  it('PSG - Roma and Paris Saint-Germain - AS Roma are one fixture', () => {
    expect(sameFixture({ homeTeam: 'PSG', awayTeam: 'Roma' }, { homeTeam: 'Paris Saint-Germain', awayTeam: 'AS Roma' })).toBe(true);
  });
  it('does not join unrelated names (PSG v Paris FC, PSV v Paris Saint-Germain, two-word names)', () => {
    expect(sameFixture({ homeTeam: 'PSG', awayTeam: 'Roma' }, { homeTeam: 'Paris FC', awayTeam: 'AS Roma' })).toBe(false);
    expect(sameFixture({ homeTeam: 'PSV', awayTeam: 'Roma' }, { homeTeam: 'Paris Saint-Germain', awayTeam: 'AS Roma' })).toBe(false);
    expect(sameFixture({ homeTeam: 'RBL', awayTeam: 'Roma' }, { homeTeam: 'RB Leipzig', awayTeam: 'AS Roma' })).toBe(false);
  });
});

describe('a legal tag after the name (Lille / Lille OSC)', () => {
  it('Lille - Bayern Munich and Lille OSC - Bayern Munich are one fixture', () => {
    expect(sameFixture({ homeTeam: 'Lille', awayTeam: 'Bayern Munich' }, { homeTeam: 'Lille OSC', awayTeam: 'Bayern Munich' })).toBe(true);
    expect(sameFixture({ homeTeam: 'Hertha', awayTeam: 'Bayern Munich' }, { homeTeam: 'Hertha BSC', awayTeam: 'Bayern Munich' })).toBe(true);
  });
  it('does not join different clubs', () => {
    expect(sameFixture({ homeTeam: 'Lille', awayTeam: 'Bayern Munich' }, { homeTeam: 'Lille Metropole', awayTeam: 'Bayern Munich' })).toBe(false);
    expect(sameFixture({ homeTeam: 'Lille U19', awayTeam: 'Bayern Munich U19' }, { homeTeam: 'Lille OSC', awayTeam: 'Bayern Munich' })).toBe(false);
  });
});

describe('same kick-off, one side the same club, the other side a related name (loose join)', () => {
  const mk = (id, h, a, t = '2026-11-25T20:00:00Z') => ({ id, startTime: t, status: 'LIVE', homeTeam: h, awayTeam: a, markets: [{ options: [{ odds: 2 }] }] });
  it('joins Man Utd / Manchester United, Lille / Lille Metropole and PSG when the other side is the same', () => {
    expect(dedupeMatches([mk('a', 'Sporting', 'Man Utd'), mk('b', 'Sporting CP', 'Manchester United')]).length).toBe(1);
    expect(dedupeMatches([mk('a', 'Lille OSC', 'Bayern Munich'), mk('b', 'Lille Metropole', 'Bayern Munich')]).length).toBe(1);
  });
  it('keeps apart: different kick-off, unrelated other side, women / youth sides', () => {
    expect(dedupeMatches([mk('a', 'Lille', 'Bayern Munich'), mk('b', 'Lille', 'Bayern Munich', '2026-11-26T04:30:00Z')]).length).toBe(2);
    expect(dedupeMatches([mk('a', 'Lille', 'Bayern Munich'), mk('b', 'Lille', 'Nantes')]).length).toBe(2);
    expect(dedupeMatches([mk('a', 'Lille', 'Bayern Munich'), mk('b', 'Lille (W)', 'Bayern Munich (W)')]).length).toBe(2);
    expect(dedupeMatches([mk('a', 'Lille', 'Bayern Munich'), mk('b', 'Lille U19', 'Bayern Munich U19')]).length).toBe(2);
  });
});

describe('qualifier lost in the team names but kept in the league (women U19)', () => {
  const mk = (id, h, a, league, t = '2026-11-26T10:00:00Z') => ({ id, startTime: t, status: 'LIVE', homeTeam: h, awayTeam: a, league, markets: [{ options: [{ odds: 2 }] }] });
  it('joins Serbia U19 (W) with Serbia when both leagues are women U19', () => {
    const r = dedupeMatches([
      mk('a', 'Serbia', 'Azerbaijan', 'l365_international-youth__u19_european_championship_women_qualification'),
      mk('b', 'Serbia U19 (W)', 'Azerbaijan U19 (W)', 'l365_other__u19_euro_championship_qual_women'),
    ]);
    expect(r.length).toBe(1);
  });
  it('keeps the senior national match apart when its league has no qualifier', () => {
    const r = dedupeMatches([
      mk('a', 'Serbia', 'Azerbaijan', 'l365_international__world_cup_qualification'),
      mk('b', 'Serbia U19 (W)', 'Azerbaijan U19 (W)', 'l365_other__u19_euro_championship_qual_women'),
    ]);
    expect(r.length).toBe(2);
  });
  it('different kick-off stays apart', () => {
    const r = dedupeMatches([
      mk('a', 'Serbia', 'Azerbaijan', 'x_u19_women_q'),
      mk('b', 'Serbia U19 (W)', 'Azerbaijan U19 (W)', 'y_u19_women_q', '2026-11-26T14:00:00Z'),
    ]);
    expect(r.length).toBe(2);
  });
});

describe('spelling variants on both sides (fuzzy join, real feed day)', () => {
  const mk = (id, h, a, t = '2026-11-26T10:00:00Z') => ({ id, startTime: t, status: 'LIVE', homeTeam: h, awayTeam: a, markets: [{ options: [{ odds: 2 }] }] });
  it('joins Shortan Guzor - Olympic Mobiuz with PFC Shurtan - Olimpik Mobiuz', () => {
    expect(dedupeMatches([mk('a', 'Shortan Guzor', 'Olympic Mobiuz'), mk('b', 'PFC Shurtan', 'Olimpik Mobiuz')]).length).toBe(1);
  });
  it('keeps apart the different matches the real feed day had at the same time', () => {
    const pairs = [
      [['Yadanarbon FC U20', 'Ayeyawady Utd U20'], ['Myawady FC U20', 'Yangon City U20']],
      [['Persiba Bantul', 'Persinga Ngawi'], ['Persekabpas', 'PSN Ngada']],
      [['Donggala United', 'Persikutim United'], ['Gresik United', 'Persibangga Purbalingga']],
      [['Jong Ajax Amsterdam', 'Heracles Almelo'], ['Jong FC Utrecht', 'Almere City FC']],
      [['Hapoel Acre FC', 'Maccabi Herzliya'], ['Maccabi Achi Nazareth FC', 'MS Football Hapoel Kiryat Yam']],
    ];
    for (const [x, y] of pairs) expect(dedupeMatches([mk('a', x[0], x[1]), mk('b', y[0], y[1])]).length).toBe(2);
  });
});

describe('short name + city against the full name with the city in its other form', () => {
  it('KuPS Kuopio is Kuopion Palloseura, and the two records of the match merge', async () => {
    const { sameTeam, dedupeMatches } = await import('../server/fixtureDedupe.js');
    expect(sameTeam('KuPS Kuopio', 'Kuopion Palloseura')).toBe(true);
    expect(sameTeam('Kuopion Palloseura', 'KuPS Kuopio')).toBe(true);
    const t = '2026-11-26T20:00:00.000Z';
    expect(dedupeMatches([
      { id: 'l365-5297277', homeTeam: 'SC Braga', awayTeam: 'Kuopion Palloseura', startTime: t, status: 'UPCOMING', markets: [] },
      { id: 'l365-5345110', homeTeam: 'Braga', awayTeam: 'KuPS Kuopio', startTime: t, status: 'FINISHED', markets: [] },
    ])).toHaveLength(1);
  });
  it('does not join different clubs', async () => {
    const { sameTeam } = await import('../server/fixtureDedupe.js');
    expect(sameTeam('KuPS Kuopio', 'Kuopion Kalpa')).toBe(false);
    expect(sameTeam('HJK Helsinki', 'Kuopion Palloseura')).toBe(false);
    expect(sameTeam('Inter Turku', 'Internazionale Milano')).toBe(false);
  });
});

describe('legal tags and spellings that kept two records of one match apart (Hajduk - Truidense, 2026-11-26)', () => {
  it('HNK Hajduk Split = Hajduk Split and St. Truidense VV = Sint-Truidense, and the two records merge', async () => {
    const { sameTeam, dedupeMatches } = await import('../server/fixtureDedupe.js');
    expect(sameTeam('HNK Hajduk Split', 'Hajduk Split')).toBe(true);
    expect(sameTeam('St. Truidense VV', 'Sint-Truidense')).toBe(true);
    const t = '2026-11-26T20:00:00.000Z';
    expect(dedupeMatches([
      { id: 'l365-5297280', homeTeam: 'HNK Hajduk Split', awayTeam: 'St. Truidense VV', startTime: t, status: 'UPCOMING', markets: [] },
      { id: 'l365-5345118', homeTeam: 'Hajduk Split', awayTeam: 'Sint-Truidense', startTime: t, status: 'FINISHED', markets: [] },
    ])).toHaveLength(1);
  });
  it('does not join different clubs that share a tag', async () => {
    const { sameTeam } = await import('../server/fixtureDedupe.js');
    expect(sameTeam('NK Celje', 'NK Maribor')).toBe(false);
    expect(sameTeam('HNK Rijeka', 'HNK Hajduk Split')).toBe(false);
    expect(sameTeam('Sint-Truidense', 'KRC Genk')).toBe(false);
    expect(sameTeam('VV Dongen', 'VV Gemert')).toBe(false);
  });
});

import { sameTeam as sameTeamCalcio } from '../server/fixtureDedupe.js';
describe('Calcio suffix and Juventus display (28.11: Frosinone Calcio - Parma Calcio listed next to Frosinone - Parma)', () => {
  it('"Parma Calcio" and "Parma" are one club, "Frosinone Calcio" and "Frosinone" too', () => {
    expect(sameTeamCalcio('Parma Calcio', 'Parma')).toBe(true);
    expect(sameTeamCalcio('Frosinone Calcio', 'Frosinone')).toBe(true);
  });
  it('different clubs stay different', () => {
    expect(sameTeamCalcio('Parma Calcio', 'Palermo')).toBe(false);
    expect(sameTeamCalcio('Frosinone Calcio', 'Parma Calcio')).toBe(false);
  });
  it('the player sees Juventus, Frosinone and Parma without the extra word', () => {
    expect(displayClubName('Juventus Turin')).toBe('Juventus');
    expect(displayClubName('Frosinone Calcio')).toBe('Frosinone');
    expect(displayClubName('Parma Calcio')).toBe('Parma');
    expect(displayClubName('Juventus')).toBe('Juventus');
    expect(displayClubName('Inter Milan')).toBe('Inter');
    expect(displayClubName('Internazionale')).toBe('Inter');
    expect(displayClubName('AC Milan')).toBe('AC Milan');
    expect(displayClubName('Napoli')).toBe('Napoli');
  });
});

describe('Hungarian pair written differently by the two feeds (15.12)', () => {
  it('Ferencvarosi Budapest - Puskas Akademia FC Felcsut is Ferencvarosi TC - Puskas Academy', () => {
    expect(sameTeam('Ferencvarosi Budapest', 'Ferencvarosi TC')).toBe(true);
    expect(sameTeam('Puskas Akademia FC Felcsut', 'Puskas Academy')).toBe(true);
    expect(sameFixture({ homeTeam: 'Ferencvarosi Budapest', awayTeam: 'Puskas Akademia FC Felcsut' }, { homeTeam: 'Ferencvarosi TC', awayTeam: 'Puskas Academy' })).toBe(true);
  });
  it('other clubs of the city stay apart', () => {
    expect(sameTeam('Ferencvarosi TC', 'MTK Budapest')).toBe(false);
    expect(sameTeam('Honved Budapest', 'Ujpest')).toBe(false);
  });
});

describe('same kick-off, both clubs share their first distinctive word', () => {
  it('joins the two records even when the endings differ', async () => {
    const { sameFixtureFuzzy } = await import('../server/fixtureDedupe.js');
    expect(sameFixtureFuzzy({ homeTeam: 'Ferencvarosi Pest', awayTeam: 'Puskas Akademia Felcsut Town' }, { homeTeam: 'Ferencvarosi Hungary', awayTeam: 'Puskas Academy' })).toBe(true);
  });
  it('generic first words and different clubs never join', async () => {
    const { sameFixtureFuzzy } = await import('../server/fixtureDedupe.js');
    expect(sameFixtureFuzzy({ homeTeam: 'Real Madrid', awayTeam: 'Real Betis' }, { homeTeam: 'Real Sociedad', awayTeam: 'Real Oviedo' })).toBe(false);
    expect(sameFixtureFuzzy({ homeTeam: 'Manchester City', awayTeam: 'Arsenal' }, { homeTeam: 'Manchester United', awayTeam: 'Chelsea' })).toBe(false);
  });
});
