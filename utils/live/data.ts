import type { Team } from './types';

export interface LeagueMeta {
  id: string;
  name: string;
  country: string;
  hue: number;
}

export const LEAGUES: LeagueMeta[] = [
  { id: 'pl', name: 'Premier League', country: 'Angli', hue: 218 },
  { id: 'laliga', name: 'La Liga', country: 'Spanjë', hue: 32 },
  { id: 'seriea', name: 'Serie A', country: 'Itali', hue: 156 },
  { id: 'bundesliga', name: 'Bundesliga', country: 'Gjermani', hue: 356 },
  { id: 'ligue1', name: 'Ligue 1', country: 'Francë', hue: 266 },
  { id: 'ucl', name: 'Liga e Kampionëve', country: 'Europë', hue: 196 },
  { id: 'superliga', name: 'Kategoria Superiore', country: 'Shqipëri', hue: 338 },
  { id: 'eredivisie', name: 'Eredivisie', country: 'Holandë', hue: 96 },
];

export const LEAGUE_BY_ID: Record<string, LeagueMeta> = Object.fromEntries(
  LEAGUES.map((league) => [league.id, league]),
);

type TeamSeed = [name: string, short: string, attack: number, defense: number];

const TEAM_SEEDS: Record<string, TeamSeed[]> = {
  pl: [
    ['Arsenal', 'ARS', 1.32, 1.12],
    ['Manchester City', 'MCI', 1.38, 1.16],
    ['Liverpool', 'LIV', 1.34, 1.1],
    ['Chelsea', 'CHE', 1.2, 1.0],
    ['Tottenham', 'TOT', 1.18, 0.92],
    ['Manchester United', 'MUN', 1.08, 0.94],
    ['Newcastle', 'NEW', 1.12, 1.06],
    ['Aston Villa', 'AVL', 1.1, 1.0],
  ],
  laliga: [
    ['Real Madrid', 'RMA', 1.4, 1.18],
    ['Barcelona', 'BAR', 1.36, 1.02],
    ['Atlético Madrid', 'ATM', 1.16, 1.2],
    ['Athletic Club', 'ATH', 1.06, 1.12],
    ['Real Sociedad', 'RSO', 0.98, 1.04],
    ['Villarreal', 'VIL', 1.04, 0.92],
    ['Real Betis', 'BET', 0.96, 0.94],
    ['Sevilla', 'SEV', 0.9, 0.88],
  ],
  seriea: [
    ['Inter', 'INT', 1.34, 1.22],
    ['Milan', 'MIL', 1.16, 0.98],
    ['Juventus', 'JUV', 1.08, 1.16],
    ['Napoli', 'NAP', 1.14, 1.0],
    ['Atalanta', 'ATA', 1.28, 1.04],
    ['Roma', 'ROM', 1.02, 1.02],
    ['Lazio', 'LAZ', 1.0, 0.9],
    ['Fiorentina', 'FIO', 0.98, 0.92],
  ],
  bundesliga: [
    ['Bayern München', 'FCB', 1.46, 1.2],
    ['Bayer Leverkusen', 'B04', 1.3, 1.06],
    ['Borussia Dortmund', 'BVB', 1.2, 1.0],
    ['RB Leipzig', 'RBL', 1.18, 1.04],
    ['Stuttgart', 'VFB', 1.1, 0.96],
    ['Eintracht Frankfurt', 'SGE', 1.06, 0.9],
    ['Freiburg', 'SCF', 0.94, 0.94],
    ['Wolfsburg', 'WOB', 0.92, 0.86],
  ],
  ligue1: [
    ['Paris Saint-Germain', 'PSG', 1.4, 1.14],
    ['Monaco', 'ASM', 1.16, 0.96],
    ['Marseille', 'OM', 1.12, 0.98],
    ['Lille', 'LOSC', 1.02, 1.08],
    ['Lyon', 'OL', 1.0, 0.92],
    ['Nice', 'NIC', 0.94, 1.02],
    ['Lens', 'RCL', 0.94, 1.0],
    ['Rennes', 'SRFC', 0.9, 0.88],
  ],
  ucl: [
    ['Benfica', 'SLB', 1.14, 1.02],
    ['Porto', 'POR', 1.1, 1.04],
    ['Celtic', 'CEL', 1.02, 0.9],
    ['Club Brugge', 'CLB', 0.98, 0.96],
    ['Sporting CP', 'SCP', 1.12, 0.98],
    ['Galatasaray', 'GAL', 1.06, 0.88],
    ['Olympiacos', 'OLY', 0.96, 0.94],
    ['Shakhtar Donetsk', 'SHK', 0.9, 0.86],
  ],
  superliga: [
    ['KF Tirana', 'TIR', 1.08, 1.0],
    ['Partizani', 'PAR', 1.04, 1.06],
    ['Vllaznia', 'VLL', 0.98, 0.96],
    ['Egnatia', 'EGN', 0.96, 1.02],
    ['Teuta', 'TEU', 0.9, 0.92],
    ['Skënderbeu', 'SKE', 0.88, 0.9],
    ['Dinamo City', 'DIN', 0.86, 0.88],
    ['Laçi', 'LAC', 0.84, 0.86],
  ],
  eredivisie: [
    ['Ajax', 'AJA', 1.22, 1.0],
    ['PSV', 'PSV', 1.4, 1.12],
    ['Feyenoord', 'FEY', 1.24, 1.0],
    ['AZ Alkmaar', 'AZ', 1.1, 0.94],
    ['Twente', 'TWE', 1.02, 0.96],
    ['Utrecht', 'UTR', 0.96, 0.9],
    ['Sparta Rotterdam', 'SPA', 0.86, 0.84],
    ['Heerenveen', 'HEE', 0.82, 0.84],
  ],
};

export const TEAMS_BY_LEAGUE: Record<string, Team[]> = Object.fromEntries(
  Object.entries(TEAM_SEEDS).map(([leagueId, seeds]) => [
    leagueId,
    seeds.map(([name, short, attack, defense], index) => ({
      id: `${leagueId}-${index}`,
      name,
      short,
      attack,
      defense,
      hue: (LEAGUE_BY_ID[leagueId].hue + ((index * 37) % 80) - 40 + 360) % 360,
    })),
  ]),
);

export const PLAYER_NAMES: string[] = [
  'M. Kovaçi', 'A. Hoxha', 'L. Berisha', 'E. Gashi', 'R. Silva', 'D. Moreno',
  'J. Carter', 'T. Nilsen', 'K. Okoye', 'S. Diallo', 'P. Novak', 'F. Rossi',
  'N. Yılmaz', 'V. Petrov', 'I. Fernández', 'B. Larsen', 'C. Mendy', 'H. Tanaka',
  'G. Mbeki', 'O. Vos', 'A. Kristensen', 'M. Haaland', 'L. Duarte', 'S. Komnen',
  'R. Almeida', 'D. Kovač', 'J. Brennan', 'Y. Ben Salah', 'T. Lindqvist', 'E. Sarr',
  'M. Zeqiri', 'A. Rama', 'K. Dervishi', 'B. Shala', 'N. Isufi', 'D. Lika',
  'F. Bardhi', 'M. Sadiku', 'E. Vata', 'G. Rexha', 'L. Mema', 'S. Hysa',
  'P. Marchetti', 'R. Van Dijk', 'T. Bakker', 'K. Fischer', 'A. Okafor', 'M. Reyes',
];

export const CARD_REASONS: string[] = [
  'Faul i qartë',
  'Pengesë e lojës',
  'Protestë ndaj gjyqtarit',
  'Humbje kohe',
  'Ndërhyrje e rrezikshme',
];
