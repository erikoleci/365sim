/** Types for the greyhound race board. */

export type RaceStatus = 'upcoming' | 'live' | 'result';

/** One dog in a race, with both price formats a UK/IE card is read in. */
export interface Runner {
  trap: number;
  name: string;
  /** Recent finishing positions, newest first, e.g. "1-3-2". */
  form: string;
  /** Decimal price. */
  odds: number;
  /** The same price as a fraction, e.g. "7/4". */
  fractional: string;
  /** Share of the field used to price the dog (1 = average runner). */
  strength: number;
}

export interface Race {
  id: string;
  track: string;
  distance: number;
  grade: string;
  /** Scheduled off time, epoch milliseconds. */
  startsAt: number;
  status: RaceStatus;
  /** Seconds already run; 0 before the boxes open. */
  elapsed: number;
  runners: Runner[];
  /** Traps in running order, leader first. */
  positions: number[];
  /** Finishing order, only once the race is settled. */
  result?: number[];
  /** When the result was published, so the card can hold it for a while before moving on. */
  settledAt?: number;
  /** Where the card came from: a configured feed, or the local race card. */
  source: 'feed' | 'card';
}

/** A forecast (1st–2nd) combination. */
export interface ForecastPair {
  first: number;
  second: number;
  odds: number;
  fractional: string;
}
