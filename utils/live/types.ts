export type LiveStatus = 'scheduled' | 'live' | 'halftime' | 'finished';

/** Kept under the old name so the engine and the pages keep one vocabulary. */
export type MatchStatus = LiveStatus;

export type Side = 'home' | 'away';

export type EventKind =
  | 'goal'
  | 'yellow'
  | 'red'
  | 'corner'
  | 'kickoff'
  | 'halftime'
  | 'fulltime';

export interface Team {
  id: string;
  name: string;
  short: string;
  attack: number;
  defense: number;
  hue: number;
}

export interface SideStats {
  goals: number;
  corners: number;
  yellow: number;
  red: number;
  shots: number;
  onTarget: number;
  possession: number;
  xg: number;
}

export interface MatchEvent {
  id: string;
  minute: number;
  kind: EventKind;
  side: Side | 'none';
  player?: string;
  detail?: string;
}

export interface OddsBook {
  home: number;
  draw: number;
  away: number;
  over25: number;
  under25: number;
  bttsYes: number;
  bttsNo: number;
  nextHome: number;
  nextNone: number;
  nextAway: number;
  cornersLine: number;
  cornersOver: number;
  cornersUnder: number;
  cardsLine: number;
  cardsOver: number;
  cardsUnder: number;
}

export interface OddsPoint {
  minute: number;
  home: number;
  draw: number;
  away: number;
  over25: number;
  bttsYes: number;
  cornersOver: number;
  cardsOver: number;
}

/**
 * Where each displayed number came from. `filled` lists the fields provider 1 did not send and
 * provider 2 had to complete, so the interface can say so instead of passing a model value off as
 * a quote from the bookmaker.
 */
export interface MatchSources {
  primary: boolean;
  filled: string[];
  /** Ids of the selections provider 1 did not quote, filled by a later step (shown as "model"). */
  filledIds?: string[];
}

export interface Match {
  id: string;
  leagueId: string;
  /** Display name straight from provider 1, when it sends one (leagues outside the local dataset). */
  leagueName?: string;
  country?: string;
  home: Team;
  away: Team;
  status: MatchStatus;
  minute: number;
  addedTime: number;
  startsIn: number;
  stats: { home: SideStats; away: SideStats };
  events: MatchEvent[];
  odds: OddsBook;
  history: OddsPoint[];
  sources?: MatchSources;
}

export interface FeedState {
  matches: Match[];
  tick: number;
  updatedAt: number;
}

export interface MarketSelection {
  id: string;
  label: string;
  hint?: string;
  price: number;
}

export interface MarketGroup {
  id: string;
  label: string;
  columns: number;
  selections: MarketSelection[];
}
