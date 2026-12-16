/**
 * The order the terminal resolves data in.
 *
 * Everything starts from the 1-3+ platform: its fixture list already arrives merged server-side
 * (LondonPro365 for fixtures/live, 1xBet for the corner and card prices that are missing, 365Scores
 * for verification), so one read gives the same board the site shows. Each later step may only fill
 * what is still empty — never overwrite a real value.
 *
 * A direct feed from 1-3plus.org can be wired with `VITE_3PLUS_FEED_URL`; their public routes do not
 * expose one (`/backend/api/*` answers 404), so the platform endpoint stays the first source.
 */

export type SourceId = '3plus' | 'xbet' | 'scores365' | 'model';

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
    id: '3plus',
    label: '1-3plus.org',
    role: 'burim kryesor',
    provides: 'ndeshje, liga, koeficientë live',
    order: 1,
  },
  {
    id: 'xbet',
    label: '1xBet',
    role: 'plotëson koeficientët',
    provides: 'kënde e kartonë që mungojnë',
    order: 2,
  },
  {
    id: 'scores365',
    label: '365Scores',
    role: 'verifikon rezultatin',
    provides: 'status, minutë, liga që mungojnë',
    order: 3,
  },
  {
    id: 'model',
    label: 'Model vendas',
    role: 'plotësim i fundit',
    provides: 'vetëm fushat bosh, kurrë mbi të dhëna reale',
    order: 4,
  },
];

/** Endpoint the platform exposes for the 1-3+ board (fixtures + prices merged server-side). */
export const PRIMARY_ENDPOINT = '/api/matches';

/** Optional direct feed, when a contracted 1-3+ endpoint is available. */
export const DIRECT_FEED_URL = String(
  ((import.meta as any).env ?? {}).VITE_3PLUS_FEED_URL || '',
).trim();

export const sourceLabel = (id: SourceId) => SOURCE_ORDER.find((source) => source.id === id)?.label ?? id;

/** One-line description of the chain, used in the status strip and the docs. */
export const CHAIN_SUMMARY = SOURCE_ORDER.map((source) => `${source.label} (${source.role})`).join(' → ');

/** Whether a competition/field may be taken from the given step without touching a filled value. */
export const mayFill = (target: SourceId, filledBy: SourceId) =>
  (SOURCE_ORDER.find((source) => source.id === target)?.order ?? 99) >
  (SOURCE_ORDER.find((source) => source.id === filledBy)?.order ?? 0);
