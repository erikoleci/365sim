/** Tracks used by the local race card, with the distances they actually card. */
export interface Track {
  name: string;
  country: 'GB' | 'IE';
  distances: number[];
  grades: string[];
  /** Minutes after the meeting's first race for each following race. */
  gap: number;
  /** Local hour the meeting starts. */
  opens: number;
}

export const TRACKS: Track[] = [
  { name: 'Romford', country: 'GB', distances: [400, 575, 750], grades: ['A1', 'A2', 'A3', 'A4', 'S1', 'S2'], gap: 12, opens: 11 },
  { name: 'Crayford', country: 'GB', distances: [380, 540, 714], grades: ['A2', 'A3', 'A5', 'S2', 'H1'], gap: 13, opens: 12 },
  { name: 'Monmore', country: 'GB', distances: [480, 630, 835], grades: ['A1', 'A4', 'A6', 'S1'], gap: 14, opens: 14 },
  { name: 'Sheffield', country: 'GB', distances: [500, 660, 720], grades: ['A2', 'A3', 'A7', 'OR'], gap: 15, opens: 18 },
  { name: 'Hove', country: 'GB', distances: [285, 500, 695], grades: ['A1', 'A2', 'D1', 'S1'], gap: 12, opens: 13 },
  { name: 'Yarmouth', country: 'GB', distances: [277, 462, 659], grades: ['A3', 'A4', 'D2', 'S3'], gap: 16, opens: 12 },
  { name: 'Newcastle', country: 'GB', distances: [290, 480, 640], grades: ['A2', 'A5', 'D1', 'S2'], gap: 13, opens: 17 },
  { name: 'Perry Barr', country: 'GB', distances: [275, 480, 710], grades: ['A1', 'A4', 'D2', 'S1'], gap: 12, opens: 19 },
  { name: 'Nottingham', country: 'GB', distances: [305, 500, 680], grades: ['A2', 'A3', 'D1', 'S2'], gap: 14, opens: 18 },
  { name: 'Sunderland', country: 'GB', distances: [261, 450, 640], grades: ['A3', 'A5', 'D2', 'S3'], gap: 15, opens: 11 },
  { name: 'Swindon', country: 'GB', distances: [262, 476, 682], grades: ['A2', 'A4', 'D1', 'S1'], gap: 13, opens: 12 },
  { name: 'Poole', country: 'GB', distances: [250, 450, 650], grades: ['A3', 'A6', 'D2'], gap: 16, opens: 14 },
  { name: 'Towcester', country: 'GB', distances: [270, 500, 655], grades: ['OR', 'A1', 'A2', 'S1'], gap: 12, opens: 18 },
  { name: 'Harlow', country: 'GB', distances: [238, 415, 592], grades: ['A4', 'A6', 'D3'], gap: 15, opens: 13 },
  { name: 'Shelbourne Park', country: 'IE', distances: [320, 480, 550], grades: ['S1', 'S2', 'A1', 'OR'], gap: 12, opens: 19 },
  { name: 'Curraheen Park', country: 'IE', distances: [330, 480, 525], grades: ['A2', 'A4', 'S2'], gap: 14, opens: 19 },
];

export const TRACK_BY_NAME = new Map(TRACKS.map((track) => [track.name, track]));
