/**
 * Optional live feed.
 *
 * The board runs on its own race card by default. If `VITE_GREYHOUND_FEED_URL` points at a JSON
 * endpoint you are licensed to read, the same board renders those meetings and prices instead.
 * The feed is read defensively: any shape we cannot read leaves the local card in place.
 */
import { fractional, winMarket } from './odds';
import type { Race, Runner } from './types';

const FEED_URL = (import.meta.env.VITE_GREYHOUND_FEED_URL as string | undefined)?.trim();

type Loose = Record<string, unknown>;

const asArray = (value: unknown): Loose[] =>
  Array.isArray(value) ? value.filter((entry): entry is Loose => !!entry && typeof entry === 'object') : [];

const text = (value: unknown, fallback = ''): string =>
  typeof value === 'string' && value.trim() ? value.trim() : fallback;

const num = (value: unknown): number => {
  const parsed = typeof value === 'number' ? value : Number.parseFloat(String(value ?? ''));
  return Number.isFinite(parsed) ? parsed : 0;
};

/** "11/4" and 2.75 both become 3.75 (decimal). */
function toDecimal(value: unknown): number {
  if (typeof value === 'number') return value > 1 ? value : value > 0 ? 1 / value : 0;
  const raw = String(value ?? '').trim();
  if (!raw) return 0;
  if (raw.includes('/')) {
    const [a, b] = raw.split('/').map((part) => Number.parseFloat(part));
    if (Number.isFinite(a) && Number.isFinite(b) && b > 0) return Number((a / b + 1).toFixed(2));
    return 0;
  }
  const parsed = Number.parseFloat(raw);
  return Number.isFinite(parsed) && parsed > 1 ? parsed : 0;
}

/** Accepts epoch seconds/milliseconds or an ISO string. */
function toTime(value: unknown): number {
  if (typeof value === 'number') return value > 1e12 ? value : value * 1000;
  const parsed = Date.parse(String(value ?? ''));
  return Number.isFinite(parsed) ? parsed : Date.now();
}

function toRunner(raw: Loose, index: number): Runner | null {
  const name = text(raw.name ?? raw.dog ?? raw.dog_name ?? raw.runner);
  if (!name) return null;
  const odds = toDecimal(raw.odds ?? raw.price ?? raw.decimal ?? raw.sp);
  const form = text(raw.form ?? raw.last5 ?? raw.recent);
  return {
    trap: Math.round(num(raw.trap ?? raw.trap_number ?? raw.box ?? index + 1)) || index + 1,
    name,
    form,
    odds: odds > 1 ? odds : 0,
    fractional: odds > 1 ? fractional(odds) : '—',
    strength: odds > 1 ? 1 / odds : 0.5,
  };
}

function toRace(raw: Loose, index: number): Race | null {
  const runners = asArray(raw.runners ?? raw.dogs ?? raw.traps)
    .map(toRunner)
    .filter((runner): runner is Runner => !!runner)
    .sort((a, b) => a.trap - b.trap);

  if (runners.length < 2) return null;

  // A feed that ships only some prices still gets a consistent book: fill any missing price from
  // the field's shape instead of showing an empty cell.
  const strengths = runners.map((runner) => runner.strength);
  const fallback = winMarket(strengths);
  const complete = runners.map((runner, position) => {
    if (runner.odds > 1) return runner;
    const odds = fallback[position];
    return { ...runner, odds, fractional: fractional(odds) };
  });

  const track = text(raw.track ?? raw.venue ?? raw.stadium, 'Panjohur');
  const startsAt = toTime(raw.startsAt ?? raw.off_time ?? raw.offTime ?? raw.time ?? raw.start);
  const result = asArray(raw.result).map((entry) => Math.round(num(entry.trap ?? entry)));
  const settled = result.length >= 2;

  return {
    id: text(raw.id ?? raw.race_id, `${track}-${index}`),
    track,
    distance: Math.round(num(raw.distance ?? raw.metres ?? raw.dist)) || 480,
    grade: text(raw.grade ?? raw.class, '—'),
    startsAt,
    status: settled ? 'result' : startsAt > Date.now() ? 'upcoming' : 'live',
    elapsed: settled ? 1 : 0,
    runners: complete,
    positions: settled ? result : complete.map((runner) => runner.trap),
    result: settled ? result : undefined,
    settledAt: settled ? Date.now() : undefined,
    source: 'feed',
  };
}

/** Reads the configured feed. Resolves `null` when there is no feed, or it cannot be read. */
export async function loadFeedRaces(signal?: AbortSignal): Promise<Race[] | null> {
  if (!FEED_URL) return null;
  try {
    const response = await fetch(FEED_URL, { signal, headers: { Accept: 'application/json' } });
    if (!response.ok) return null;
    const payload = (await response.json()) as unknown;
    const list = Array.isArray(payload)
      ? payload
      : asArray((payload as Loose).races ?? (payload as Loose).meetings ?? (payload as Loose).data);
    const races = asArray(list)
      .map(toRace)
      .filter((race): race is Race => !!race)
      .sort((a, b) => a.startsAt - b.startsAt);
    return races.length > 0 ? races : null;
  } catch {
    return null;
  }
}

export const feedConfigured = () => !!FEED_URL;
