// "Slots Live": demo tables of the lobby where the site itself plays, so visitors see the slots move. Every table is marked `demo` and
// the lobby shows that mark. The rounds are real rounds of the real engine with the same win chance and RTP the visitor gets
// himself, so what he watches is what the games do. No wallet is touched and nothing is written to casino_rounds.
import { randomInt } from 'crypto';
import { ALL_SLOTS, playAnySlot } from './slots/all.js';
import { getProfile, getCalibration, drawProfiled, outcomeScale, slotKey } from './casinoProfiles.js';

export const LIVE_TABLES = 8;
export const TABLE_GAMES = ALL_SLOTS.filter((g) => !g.draft && (g.reels ?? 5) <= 5 && (g.model ? g.refit && g.shape?.every((h) => h === 3) : (g.rows ?? 3) === 3));
const NAMES = ['Luna', 'Max', 'Nora', 'Leo', 'Mira', 'Tom', 'Sara', 'Ben', 'Dea', 'Kai', 'Ema', 'Rio'];
const STAKES = { ALL: [10, 20, 50, 100, 200, 500], EUR: [0.2, 0.5, 1, 2, 5] };
const pick = (a) => a[randomInt(a.length)];
const randFloat = () => randomInt(0, 1_000_000_000) / 1_000_000_000;
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const halls = new Map(); // site + currency -> tables; made when somebody looks, so nothing runs in the background

async function play(t, site, taken, now) {
  if (!t.game || t.left <= 0) { const free = TABLE_GAMES.filter((g) => !taken.has(g.id)); t.game = pick(free); t.left = 6 + randomInt(10); t.stake = pick(STAKES[t.currency]); }
  const game = t.game; const profile = await getProfile(slotKey(game.id), site); const cal = getCalibration(slotKey(game.id));
  const { round } = drawProfiled({ profile, cal, drawOnce: () => playAnySlot(game, (n) => randomInt(n)), multiplierOf: (x) => x.totalMultiplier, randFloat });
  const spins = (round.spins ?? round.frames).filter((f) => f.grid && !f.grid.some((l) => l.includes('Q'))); const best = spins.reduce((a, s) => (s.win > a.win ? s : a), spins[0]);
  const multiplier = Math.min(round.totalMultiplier * outcomeScale(profile, cal), profile.maxWinMultiplier);
  t.left -= 1; t.round += 1; t.next = now + 5000 + randomInt(5000);
  t.shown = { table: t.table, demo: true, player: t.player, game: game.id, name: game.name, currency: t.currency, stake: t.stake, round: t.round, grid: best.grid, payout: round2(t.stake * multiplier), multiplier: round2(multiplier) };
}

export async function liveTables(site, currency, now = Date.now()) {
  const key = `${site ?? ''}|${currency}`;
  let hall = halls.get(key);
  if (!hall) {
    const first = randomInt(NAMES.length);
    hall = Array.from({ length: LIVE_TABLES }, (_, i) => ({ table: i + 1, player: NAMES[(first + i) % NAMES.length], currency, round: randomInt(1000), left: 0, next: 0 }));
    halls.set(key, hall);
  }
  for (const t of hall) if (now >= t.next) { t.next = now + 5000; await play(t, site, new Set(hall.map((x) => x.game?.id)), now); }
  return hall.filter((t) => t.shown).map((t) => t.shown);
}
