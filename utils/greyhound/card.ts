/**
 * Local race card.
 *
 * The casino's greyhound product renders inside an external provider iframe with no public feed,
 * so this module builds the card the board can fully own: real tracks, distances, grades, off
 * times, six traps with fractional and decimal prices, an in-running order and a settled result.
 * Everything is derived from a seed, so a race looks the same for every viewer of that meeting.
 */
import { TRACKS, type Track } from './tracks';
import { fractional, winMarket } from './odds';
import type { Race, Runner } from './types';

const DOG_NAMES = [
  'Swift Harbor', 'Coolavanny Jet', 'Ballymac Storm', 'Droopys Comet', 'Kilkenny Flash',
  'Lemon Dingo', 'Newlawn Rebel', 'Slippy Rocket', 'Tyrur Breeze', 'Ballydoyle Sky',
  'Ardnasool Lad', 'Roxholme Nitro', 'Drumkeen Ghost', 'Quare Rocket', 'Tullymurry Ace',
  'Killeacle Tornado', 'Mays Special', 'Ballymac Vera', 'Sporting Nova', 'Savana Ranger',
  'Burgess Comet', 'Ballygibba Star', 'Greenisle Bolt', 'Headford Lad', 'Murlens Comet',
  'Pipers Bullet', 'Lenson Panda', 'Skywalker Rory', 'Kinloch Brae', 'Droopys Anchor',
  'Ballyhimikin Jet', 'Newinn Session', 'Whiterock Rocky', 'Ramors Rebel', 'Coolavanny Chick',
  'Droopys Clue', 'Signet Goofy', 'Lizzie Bird', 'Bockos Doomie', 'Savana Beau',
];

const FORMS = ['1-2-1', '3-1-2', '2-4-1', '1-1-3', '4-2-2', '3-3-1', '5-1-2', '1-3-4', '2-1-5', '2-2-3'];

/** Seconds a race takes at each distance band, so the clock reads plausibly. */
const raceSeconds = (distance: number) => 11 + distance / 45;

function rngFor(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const hash = (text: string) => {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
};

const pick = <T,>(list: T[], rng: () => number): T => list[Math.floor(rng() * list.length)];

/** One race on a meeting's card. */
function buildRace(track: Track, meetingSeed: string, raceNo: number, startsAt: number): Race {
  const seed = hash(`${meetingSeed}-${raceNo}`);
  const rng = rngFor(seed);
  const distance = pick(track.distances, rng);
  const grade = pick(track.grades, rng);

  const strengths = Array.from({ length: 6 }, () => 0.7 + rng() * 0.66);
  const prices = winMarket(strengths);

  const used = new Set<number>();
  const runners: Runner[] = strengths.map((strength, index) => {
    let name = Math.floor(rng() * DOG_NAMES.length);
    while (used.has(name)) name = (name + 1) % DOG_NAMES.length;
    used.add(name);
    return {
      trap: index + 1,
      name: DOG_NAMES[name],
      form: pick(FORMS, rng),
      odds: prices[index],
      fractional: fractional(prices[index]),
      strength,
    };
  });

  return {
    id: `${meetingSeed}-${raceNo}`,
    track: track.name,
    distance,
    grade,
    startsAt,
    status: 'upcoming',
    elapsed: 0,
    runners,
    positions: runners.map((runner) => runner.trap),
    source: 'card',
  };
}

/** The next `count` off times for a meeting, `gap` minutes apart, from its start hour. */
export function meetingRaces(track: Track, now: number, count = 8): Race[] {
  const meetingStart = new Date(now);
  meetingStart.setHours(track.opens, 0, 0, 0);
  const slot = Math.max(0, Math.floor((now - meetingStart.getTime()) / (track.gap * 60000)));

  return Array.from({ length: count }, (_, index) => {
    const raceNo = slot + index + 1;
    const startsAt = meetingStart.getTime() + raceNo * track.gap * 60000;
    const dayKey = `${track.name}-${new Date(startsAt).toISOString().slice(0, 10)}`;
    return buildRace(track, dayKey, raceNo, startsAt);
  });
}

/** Every track that is carding right now, in the order its next race jumps off. */
export function currentCard(now = Date.now()): Race[] {
  const races = TRACKS.flatMap((track) => meetingRaces(track, now, 3));
  return races.sort((a, b) => a.startsAt - b.startsAt);
}

/** Moves the card on: a race in the boxes runs, then publishes its finishing order. */
export function advanceCard(races: Race[], now: number): Race[] {
  return races.map((race) => {
    if (race.status === 'result') return race;

    const secondsToOff = Math.round((race.startsAt - now) / 1000);
    const duration = raceSeconds(race.distance);

    if (secondsToOff > 0) {
      return race.status === 'upcoming' && race.elapsed === 0 ? race : { ...race, status: 'upcoming', elapsed: 0 };
    }

    const elapsed = Math.min(duration, -secondsToOff);
    const progress = elapsed / duration;

    // In-running order: each dog's strength, blended with a wobble that shrinks towards the line,
    // so the field shuffles early and settles as they come home.
    const rng = rngFor(hash(`${race.id}-${Math.round(elapsed * 2)}`));
    const ranked = race.runners
      .map((runner) => ({
        trap: runner.trap,
        score: runner.strength * (0.55 + progress * 0.7) + (rng() - 0.5) * (1 - progress) * 0.75,
      }))
      .sort((a, b) => b.score - a.score)
      .map((entry) => entry.trap);

    if (elapsed >= duration) {
      return {
        ...race,
        status: 'result',
        elapsed: duration,
        positions: ranked,
        result: ranked,
        settledAt: race.settledAt ?? now,
      };
    }
    return { ...race, status: 'live', elapsed, positions: ranked };
  });
}

/** How long a settled race stays on the card before the track's next one takes its place. */
const RESULT_HOLD_MS = 25000;

/** Replaces settled races with the track's next one, so the board never empties. */
export function refreshCard(races: Race[], now: number): Race[] {
  const due = races.filter(
    (race) => race.status === 'result' && now - (race.settledAt ?? now) > RESULT_HOLD_MS,
  );
  if (due.length === 0) return races;

  const kept = races.filter((race) => !due.includes(race));
  const fresh = due.map((race) => {
    const track = TRACKS.find((entry) => entry.name === race.track) ?? TRACKS[0];
    return meetingRaces(track, now, 1)[0];
  });
  return [...kept, ...fresh].sort((a, b) => a.startsAt - b.startsAt);
}

export const raceStatusLabel = (race: Race, now: number): string => {
  if (race.status === 'result') return 'Rezultat zyrtar';
  if (race.status === 'live') return `Në garë · ${Math.round(race.elapsed)}s`;
  const minutes = Math.max(0, Math.round((race.startsAt - now) / 60000));
  if (minutes < 1) return 'Nis së shpejti';
  return `Nis për ${minutes} min`;
};

/** Trap colours: the UK/IE six-trap set every card is read in. */
export const TRAP_STYLE: Record<number, { bg: string; text: string; label: string }> = {
  1: { bg: '#e0342c', text: '#ffffff', label: 'Kuq' },
  2: { bg: '#1f5fd0', text: '#ffffff', label: 'Blu' },
  3: { bg: '#f4f4f4', text: '#111111', label: 'Bardhë' },
  4: { bg: '#16181c', text: '#ffffff', label: 'Zi' },
  5: { bg: '#f08c1a', text: '#111111', label: 'Portokalli' },
  6: { bg: '#3b3f46', text: '#ffffff', label: 'Shirit' },
};
