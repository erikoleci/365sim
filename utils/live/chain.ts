/**
 * The order the terminal resolves data in.
 *
 * 1. LondonPro365 — the real fixture feed this app already runs on (fixtures, live clock, score,
 *    1X2 and whatever corner/card lines it sends). Its value always wins.
 * 2. 1-3plus.org — the second provider: fills what LondonPro365 did not send (a missing market for a
 *    match, a competition the feed skipped). It never overwrites a LondonPro365 value.
 * 3. 1xBet — fills the corner and card prices that are still empty after 1-3plus.
 * 4. 365Scores — verification only: status, minute and a league label that is still missing.
 * 5. Local model — the last step; it only produces a value when every real source left the field
 *    empty, and the cell is marked "model" on screen.
 */

export type SourceId = 'london365' | '3plus' | 'xbet' | 'scores365' | 'model';

export interface SourceSpec {
  id: SourceId;
  label: string;
  /** What this source is allowed to do in the chain. */
  role: string;
  /** What it contributes, in one line, for the status strip. */
  provides: string;
  /** Whose value wins when two sources have one. */
  order: number;
}

export const SOURCE_ORDER: SourceSpec[] = [
  {
    id: 'london365',
    label: 'LondonPro365',
    role: 'burim kryesor',
    provides: 'ndeshje, live, 1X2, kënde/kartonë kur i ka',
    order: 1,
  },
  {
    id: '3plus',
    label: '1-3plus.org',
    role: 'plotëson mungesat',
    provides: 'tregjet e munguara, ligat që kryesori nuk i sjell',
    order: 2,
  },
  {
    id: 'xbet',
    label: '1xBet',
    role: 'plotëson koeficientët',
    provides: 'kënde e kartonë që mbeten bosh',
    order: 3,
  },
  {
    id: 'scores365',
    label: '365Scores',
    role: 'verifikon rezultatin',
    provides: 'status, minutë, etiketë lige',
    order: 4,
  },
  {
    id: 'model',
    label: 'Model vendas',
    role: 'plotësim i fundit',
    provides: 'vetëm fushat bosh, kurrë mbi të dhëna reale',
    order: 5,
  },
];

/** Endpoint the platform exposes for the LondonPro365 board (fixtures + prices merged server-side). */
export const PRIMARY_ENDPOINT = '/api/matches';

/**
 * Second provider. Point `VITE_3PLUS_FEED_URL` at the 1-3+ board endpoint to read it directly; their
 * public routes expose none (`/backend/api/*` answers 404), so when the variable is empty this step
 * is skipped and recorded as "pa feed", never filled with invented values.
 */
export const SECONDARY_FEED_URL = String(
  ((import.meta as any).env ?? {}).VITE_3PLUS_FEED_URL || '',
).trim();

export const sourceLabel = (id: SourceId) => SOURCE_ORDER.find((source) => source.id === id)?.label ?? id;

/** One-line description of the chain, used in the status strip and the docs. */
export const CHAIN_SUMMARY = SOURCE_ORDER.map((source) => `${source.label} (${source.role})`).join(' → ');

/** Whether a step may write a field: later steps only fill holes, they never win a conflict. */
export const mayFill = (target: SourceId, filledBy: SourceId) =>
  (SOURCE_ORDER.find((source) => source.id === target)?.order ?? 99) >
  (SOURCE_ORDER.find((source) => source.id === filledBy)?.order ?? 0);
