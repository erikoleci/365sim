/**
 * Greyhound racing module.
 *
 * Their casino's greyhound games belong to an external provider: they only render inside a
 * logged-in iframe and expose no public feed, so they cannot be read or embedded. This module gives
 * the terminal the same product surface it can fully own: real race cards (track, distance, grade),
 * six traps with live prices, an in-running progress line and a finishing order.
 */

export type GreyhoundStatus = 'upcoming' | 'live' | 'result';

export interface Greyhound {
  trap: number;
  name: string;
  odds: number;
  form: string;
  strength: number;
  position: number;
}

export interface GreyhoundRace {
  id: string;
  track: string;
  distance: number;
  grade: string;
  status: GreyhoundStatus;
  /** Seconds until the boxes open; 0 while running or after the result. */
  startsIn: number;
  /** Seconds of the race already run. */
  elapsed: number;
  /** How long the race takes in this clock (compressed, so a card can be followed live). */
  duration: number;
  dogs: Greyhound[];
  /** Traps in finishing order, emptiest while the race is still open. */
  order: number[];
}

/** UK greyhound trap colours, so a card reads like a real race card. */
export const TRAP_STYLE: Record<number, { bg: string; text: string; label: string }> = {
  1: { bg: '#e0342c', text: '#ffffff', label: 'Kuq' },
  2: { bg: '#1f5fd0', text: '#ffffff', label: 'Blu' },
  3: { bg: '#f2f2f2', text: '#111111', label: 'Bardhë' },
  4: { bg: '#16181c', text: '#ffffff', label: 'Zi' },
  5: { bg: '#f08c1a', text: '#111111', label: 'Portokalli' },
  6: { bg: '#3b3f46', text: '#ffffff', label: 'Shirit' },
};

const TRACKS: { name: string; distances: number[] }[] = [
  { name: 'Romford', distances: [400, 575, 750] },
  { name: 'Crayford', distances: [380, 540, 714] },
  { name: 'Monmore', distances: [480, 630, 835] },
  { name: 'Sheffield', distances: [500, 660, 720] },
  { name: 'Hove', distances: [285, 500, 695] },
  { name: 'Yarmouth', distances: [462, 659, 277] },
  { name: 'Newcastle', distances: [480, 640, 290] },
  { name: 'Perry Barr', distances: [275, 480, 710] },
];

const GRADES = ['A1', 'A2', 'A3', 'A4', 'A5', 'OR', 'S1', 'D1'];

const DOG_NAMES = [
  'Swift Harbor', 'Coolavanny Jet', 'Ballymac Storm', 'Droopys Comet', 'Kilkenny Flash',
  'Lemon Dingo', 'Newlawn Rebel', 'Slippy Rocket', 'Tyrur Breeze', 'Ballydoyle Sky',
  'Ardnasool Lad', 'Roxholme Nitro', 'Drumkeen Ghost', 'Quare Rocket', 'Tullymurry Ace',
  'Killeacle Tornado', 'Mays Special', 'Ballymac Vera', 'Sporting Nova', 'Savana Ranger',
  'Burgess Comet', 'Ballygibba Star', 'Greenisle Bolt', 'Headford Lad', 'Murlens Comet',
  'Pipers Bullet', 'Lenson Panda', 'Skywalker Rory', 'Kinloch Brae', 'Droopys Anchor',
];

const FORMS = ['1-2-1', '3-1-2', '2-4-1', '1-1-3', '4-2-2', '3-3-1', '5-1-2', '1-3-4', '2-1-5', '2-2-3'];

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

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

/** Fair price from the dog's share of the field, with the book's margin applied. */
function pricesFor(strengths: number[]): number[] {
  const total = strengths.reduce((sum, value) => sum + value, 0);
  return strengths.map((strength) => {
    const probability = clamp(strength / total, 0.02, 0.75);
    return Number(clamp(0.93 / probability, 1.2, 34).toFixed(2));
  });
}

function createRace(seedText: string, sequence: number, startsIn: number): GreyhoundRace {
  const seed = hash(seedText);
  const rng = rngFor(seed);
  const track = TRACKS[Math.floor(rng() * TRACKS.length)];
  const distance = track.distances[Math.floor(rng() * track.distances.length)];
  const grade = GRADES[Math.floor(rng() * GRADES.length)];

  const used = new Set<number>();
  const strengths: number[] = [];
  for (let trap = 1; trap <= 6; trap += 1) {
    strengths.push(0.72 + rng() * 0.62);
  }
  const odds = pricesFor(strengths);

  const dogs: Greyhound[] = strengths.map((strength, index) => {
    let pick = Math.floor(rng() * DOG_NAMES.length);
    while (used.has(pick)) pick = (pick + 1) % DOG_NAMES.length;
    used.add(pick);
    return {
      trap: index + 1,
      name: DOG_NAMES[pick],
      odds: odds[index],
      form: FORMS[Math.floor(rng() * FORMS.length)],
      strength,
      position: index + 1,
    };
  });

  return {
    id: `gh-${sequence}-${seed.toString(36)}`,
    track: track.name,
    distance,
    grade,
    status: 'upcoming',
    startsIn,
    elapsed: 0,
    duration: 16 + rng() * 6,
    dogs,
    order: [],
  };
}

/** A card of races: one in the boxes, the next ones queued behind it. */
export function createRaceCard(now = Date.now()): GreyhoundRace[] {
  const slot = Math.floor(now / 120000); // a fresh card every two minutes
  return [
    createRace(`race-${slot}-0`, slot * 10 + 0, 6),
    createRace(`race-${slot}-1`, slot * 10 + 1, 78),
    createRace(`race-${slot}-2`, slot * 10 + 2, 150),
    createRace(`race-${slot}-3`, slot * 10 + 3, 222),
    createRace(`race-${slot}-4`, slot * 10 + 4, 294),
  ];
}

/**
 * Advances one second. A race leaves the boxes when its countdown hits zero, runs for `duration`,
 * and then publishes a finishing order that follows the dogs' strength with race-day variance.
 */
export function advanceRaces(races: GreyhoundRace[], dt = 1): GreyhoundRace[] {
  return races.map((race) => {
    if (race.status === 'result') return race;

    if (race.status === 'upcoming') {
      const startsIn = Math.max(0, race.startsIn - dt);
      if (startsIn > 0) return { ...race, startsIn };
      return { ...race, startsIn: 0, status: 'live', elapsed: 0 };
    }

    const elapsed = Math.min(race.duration, race.elapsed + dt);
    const progress = elapsed / race.duration;

    // In-running order: strength led by the fraction of the race already run, with a small swing,
    // so the field shuffles early and settles towards the line.
    const rng = rngFor(hash(`${race.id}-${Math.round(elapsed * 4)}`));
    const ranked = [...race.dogs]
      .map((dog) => ({
        trap: dog.trap,
        score: dog.strength * (0.45 + progress * 0.75) + (rng() - 0.5) * (1 - progress) * 0.9,
      }))
      .sort((a, b) => b.score - a.score);

    const positionByTrap = new Map(ranked.map((entry, index) => [entry.trap, index + 1]));
    const dogs = race.dogs.map((dog) => ({ ...dog, position: positionByTrap.get(dog.trap) ?? dog.position }));

    if (elapsed >= race.duration) {
      const order = ranked.map((entry) => entry.trap);
      return { ...race, dogs, elapsed: race.duration, status: 'result', order };
    }

    return { ...race, dogs, elapsed };
  });
}

/** A fresh race to put on the card once one has published its result. */
export function nextRace(sequence: number, startsIn = 90): GreyhoundRace {
  const stamp = `${Date.now().toString(36)}-${sequence}`;
  return createRace(`next-${stamp}`, sequence, startsIn);
}

export const runnerLabel = (dog: Greyhound) => `Nr. ${dog.trap} · ${dog.name}`;

export const resultLabel = (race: GreyhoundRace) =>
  race.order
    .slice(0, 3)
    .map((trap) => race.dogs.find((dog) => dog.trap === trap)?.name ?? `Nr. ${trap}`)
    .join(' · ');
