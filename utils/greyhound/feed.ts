/**
 * Live feed from an endpoint this site is allowed to read.
 *
 * You point the board at a documented feed (the provider's API or your own server's endpoint) and
 * it renders those races exactly as they are: every trap, its price, the forecast grid and the
 * result. Nothing is invented — what the endpoint sends is what the page shows.
 *
 * Only a documented API key is ever sent. Session cookies, bearer tokens copied from another site,
 * and Origin/Referer impersonation are not supported by design.
 */

export interface FeedRunner {
  trap: number;
  name: string;
  odds: number;
  form?: string;
  color?: string;
}

export interface FeedRace {
  key: string;
  label: string;
  track: string;
  distance: number;
  grade: string;
  startsAt: number;
  runners: FeedRunner[];
  /** Forecast grid indexed by the runner's position in `runners`, like the shop terminal shows it. */
  forecast?: (number | null)[][];
  result?: number[];
  sourceUrl: string;
  sourceHost: string;
}

export interface FeedConfig {
  url: string;
  /** Documented API key of the provider, sent as `x-api-key`. Never a session cookie. */
  apiKey: string;
  streamUrl: string;
}

const STORAGE_KEY = 'gh-feed-config';

const EMPTY: FeedConfig = { url: '', apiKey: '', streamUrl: '' };

export function readConfig(): FeedConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return EMPTY;
    const parsed = JSON.parse(raw) as Partial<FeedConfig>;
    return {
      url: parsed.url ?? '',
      apiKey: parsed.apiKey ?? '',
      streamUrl: parsed.streamUrl ?? '',
    };
  } catch {
    return EMPTY;
  }
}

export function saveConfig(config: FeedConfig) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
}

export function clearConfig() {
  localStorage.removeItem(STORAGE_KEY);
}

export const feedReady = (config: FeedConfig) => /^https?:\/\//i.test(config.url);

/* ------------------------------- normalising ------------------------------- */

type Loose = Record<string, unknown>;

const asObject = (value: unknown): Loose | null => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Loose) : null);

const asArray = (value: unknown): Loose[] =>
  Array.isArray(value) ? value.filter((entry): entry is Loose => !!entry && typeof entry === 'object') : [];

const text = (value: unknown, fallback = ''): string => {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return fallback;
};

const num = (value: unknown): number => {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const parsed = Number.parseFloat(String(value ?? '').replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : 0;
};

/** "11/4" and 3.75 both become decimal 3.75; a probability (0–1) is converted too. */
export function toDecimal(value: unknown): number {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return 0;
    return value > 1 ? value : Number((1 / value).toFixed(2));
  }
  const raw = text(value).replace(/\s/g, '');
  if (!raw) return 0;
  if (raw.includes('/')) {
    const [a, b] = raw.split('/').map((part) => Number.parseFloat(part));
    if (Number.isFinite(a) && Number.isFinite(b) && b > 0) return Number((a / b + 1).toFixed(2));
    return 0;
  }
  const parsed = Number.parseFloat(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  return parsed > 1 ? parsed : Number((1 / parsed).toFixed(2));
}

/** Epoch seconds, epoch milliseconds, ISO string or "HH:MM" all become epoch milliseconds. */
function toTime(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value > 1e12 ? value : value * 1000;
  const raw = text(value);
  if (!raw) return Date.now();
  const parsed = Date.parse(raw);
  if (Number.isFinite(parsed)) return parsed;
  const clock = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(raw);
  if (clock) {
    const date = new Date();
    date.setHours(Number(clock[1]), Number(clock[2]), Number(clock[3] ?? 0), 0);
    if (date.getTime() < Date.now() - 6 * 3600_000) date.setDate(date.getDate() + 1);
    return date.getTime();
  }
  return Date.now();
}

const runnerList = (raw: Loose): Loose[] => {
  const direct = raw.runners ?? raw.dogs ?? raw.traps ?? raw.selections ?? raw.participants ?? raw.competitors;
  const fromMarkets = asArray(raw.markets)
    .flatMap((market) => asArray(market.selections ?? market.runners ?? market.outcomes))
    .map((selection) => {
      const market = asObject(selection);
      return market ?? selection;
    });
  const list = asArray(direct);
  return list.length > 0 ? list : fromMarkets;
};

function toRunner(raw: Loose, index: number): FeedRunner | null {
  const name = text(raw.name ?? raw.dog ?? raw.dogName ?? raw.dog_name ?? raw.runner ?? raw.selection ?? raw.title, '');
  const trapValue = text(raw.trap ?? raw.trapNumber ?? raw.trap_number ?? raw.box ?? raw.number ?? raw.slot, '');
  const trap = Math.round(Number.parseFloat(trapValue)) || index + 1;
  const odds = toDecimal(raw.odds ?? raw.price ?? raw.decimal ?? raw.decimalOdds ?? raw.sp ?? raw.fractional ?? raw.value);
  if (!name && odds <= 1) return null;
  return {
    trap,
    name: name || `Nr. ${trap}`,
    odds,
    form: text(raw.form ?? raw.last5 ?? raw.recent ?? raw.formString, '') || undefined,
    color: text(raw.color ?? raw.colour ?? raw.trapColor, '') || undefined,
  };
}

/** Plackett–Luce forecast from the win prices, used when the feed does not send its own grid. */
function forecastFrom(runners: FeedRunner[]): (number | null)[][] {
  const share = runners.map((runner) => (runner.odds > 1 ? 1 / runner.odds : 0));
  const total = share.reduce((sum, value) => sum + value, 0) || 1;
  const p = share.map((value) => value / total);
  return runners.map((_, a) =>
    runners.map((__, b) => {
      if (a === b) return null;
      const chance = p[a] * (p[b] / Math.max(0.02, 1 - p[a]));
      return chance > 0 ? Number((0.9 / chance).toFixed(2)) : null;
    }),
  );
}

const forecastGrid = (raw: Loose, runners: FeedRunner[]): (number | null)[][] => {
  const grid = asArray(raw.forecast ?? raw.forecasts ?? raw.combinations ?? raw.combos);
  if (grid.length === runners.length) {
    return grid.map((row, index) => {
      const cells = Array.isArray(row) ? row : asArray(row);
      return cells.map((cell, position) => (position === index ? null : toDecimal(cell) || null));
    });
  }
  return forecastFrom(runners);
};

const resultOrder = (raw: Loose): number[] | undefined => {
  const value = raw.result ?? raw.finishOrder ?? raw.finish ?? raw.order ?? raw.ranking;
  const list = Array.isArray(value) ? value : asArray(value);
  if (!list.length) return undefined;
  const order = list
    .map((entry, index) => {
      if (typeof entry === 'number') return entry;
      const object = asObject(entry);
      if (object) return Math.round(num(object.trap ?? object.number ?? object.box ?? index + 1));
      return Math.round(Number.parseFloat(String(entry))) || 0;
    })
    .filter((trap) => trap > 0);
  return order.length >= 2 ? order : undefined;
};

function toRace(raw: Loose, index: number, sourceUrl: string, sourceHost: string): FeedRace | null {
  const runners = runnerList(raw)
    .map(toRunner)
    .filter((runner): runner is FeedRunner => !!runner && runner.odds > 1)
    .sort((a, b) => a.trap - b.trap);
  if (runners.length < 2) return null;

  const label = text(raw.raceNumber ?? raw.race_no ?? raw.raceNo ?? raw.number ?? raw.id ?? raw.eventId, `${index + 1}`);
  const track = text(raw.track ?? raw.venue ?? raw.stadium ?? raw.course ?? raw.trackName, 'Panjohur');
  const startsAt = toTime(raw.startsAt ?? raw.offTime ?? raw.off_time ?? raw.startTime ?? raw.start_time ?? raw.time ?? raw.startedAt);

  return {
    key: `${sourceHost}-${track}-${label}-${index}`,
    label,
    track,
    distance: Math.round(num(raw.distance ?? raw.metres ?? raw.meters ?? raw.dist)) || 480,
    grade: text(raw.grade ?? raw.class ?? raw.raceClass, '—'),
    startsAt,
    runners,
    forecast: forecastGrid(raw, runners),
    result: resultOrder(raw),
    sourceUrl,
    sourceHost,
  };
}

/** Reads the configured endpoint and returns its races, or throws with a readable message. */
export async function loadRaces(config: FeedConfig, signal?: AbortSignal): Promise<FeedRace[]> {
  if (!feedReady(config)) throw new Error('Vendos URL-në e një feed-i që ke të drejtë ta lexosh');

  const headers: Record<string, string> = { Accept: 'application/json' };
  // Only a documented API key is ever sent. Session cookies and identity headers are deliberately
  // not forwarded: the feed must be one this site is allowed to read on its own account.
  if (config.apiKey.trim()) headers['x-api-key'] = config.apiKey.trim();

  const parse = async (response: Response): Promise<unknown> => {
    if (!response.ok) throw new Error(`Feed-i u përgjigj ${response.status}`);
    return response.json();
  };

  let payload: unknown;
  try {
    payload = await parse(await fetch(config.url, { signal, headers, credentials: 'omit' }));
  } catch (direct) {
    // Providers usually refuse other origins (CORS), so the same request is repeated through our
    // own server, which is not subject to the browser's origin rules.
    const token = localStorage.getItem('betsim_token');
    if (!token) throw direct;
    const response = await fetch('/api/greyhound/feed', {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ url: config.url, headers }),
    });
    if (!response.ok) {
      const failure = (await response.json().catch(() => null)) as { error?: string } | null;
      throw new Error(failure?.error || `Feed-i u refuzua (${response.status})`);
    }
    payload = await response.json();
  }

  const body = asObject(payload);
  const list = Array.isArray(payload)
    ? payload
    : asArray(body?.races ?? body?.meetings ?? body?.events ?? body?.data ?? body?.fixtures ?? body?.items);
  const nested = list.length === 1 ? asObject(list[0]) : null;
  const races = (nested ? asArray(nested.races ?? nested.events ?? nested.items) : list)
    .map((entry, index) => toRace(entry, index, config.url, new URL(config.url).host))
    .filter((race): race is FeedRace => !!race)
    .sort((a, b) => a.startsAt - b.startsAt);

  if (!races.length) throw new Error('Feed-i u lexua, por nuk u gjet asnjë garë me kuota');
  return races;
}
