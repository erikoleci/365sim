import React from 'react';
const rush = (name: string, load: () => Promise<any>) => React.lazy(async () => ({ default: (await load())[name] as React.ComponentType<any> }));

export interface FunGame { id: string; name: string; tagline: string; icon: string; img?: string; color: string; el: React.LazyExoticComponent<React.ComponentType<any>> }
// Every game here is open source (MIT) and plays on free coins only. Licences: THIRD-PARTY.md in this folder.
export const FUN_GAMES: FunGame[] = [
  { id: 'galaxy', name: 'Galaxy Reels', tagline: '5 reels, 243 ways', icon: '🪐', img: '/slots/sym/space-odyssey/GALAXY.webp', color: '#4c1d95', el: React.lazy(() => import('./GalaxyReels')) },
  { id: 'gems', name: 'Gem Cascade', tagline: 'Gems burst and fall', icon: '💎', img: '/slots/sym/diamond-rush/DIAMOND.webp', color: '#0c4a6e', el: React.lazy(() => import('./GemCascade')) },
  { id: 'table-roulette', name: 'American Roulette', tagline: 'Full table, 0 and 00', icon: '00', color: '#7f1d1d', el: React.lazy(() => import('./TableRoulette')) },
  { id: 'chicken', name: 'Chicken Road', tagline: 'Cross the lanes, cash out', icon: '🐔', color: '#3f6212', el: rush('ChickenGame', () => import('./rush/components/ChickenGame')) },
  { id: 'crate', name: 'Crate Run', tagline: 'Open the crate', icon: '📦', color: '#78350f', el: rush('CrateRunGame', () => import('./rush/components/CrateRunGame')) },
  { id: 'limbo', name: 'Limbo', tagline: 'Pick a target multiplier', icon: '🌙', color: '#1e3a8a', el: rush('LimboGame', () => import('./rush/components/LimboGame')) },
  { id: 'diamonds', name: 'Diamonds', tagline: 'Match the gems', icon: '🔷', color: '#155e75', el: rush('DiamondsGame', () => import('./rush/components/DiamondsGame')) },
  { id: 'tower', name: 'Dragon Tower', tagline: 'Climb past the dragons', icon: '🐉', color: '#14532d', el: rush('DragonTowerGame', () => import('./rush/components/DragonTowerGame')) },
  { id: 'plinko', name: 'Plinko', tagline: 'Drop the ball', icon: '🎯', color: '#831843', el: rush('PlinkoGame', () => import('./rush/components/PlinkoGame')) },
  { id: 'mines', name: 'Mines', tagline: 'Avoid the mines', icon: '💣', color: '#334155', el: rush('MinesGame', () => import('./rush/components/MinesGame')) },
  { id: 'keno', name: 'Keno', tagline: 'Pick your numbers', icon: '🎱', color: '#312e81', el: rush('KenoGame', () => import('./rush/components/KenoGame')) },
  { id: 'dice', name: 'Dice', tagline: 'Roll under', icon: '🎲', color: '#701a75', el: rush('DiceGame', () => import('./rush/components/DiceGame')) },
  { id: 'wheel', name: 'Wheel', tagline: 'Choose the risk', icon: '🎡', color: '#92400e', el: rush('WheelGame', () => import('./rush/components/WheelGame')) },
  { id: 'hilo', name: 'Hi-Lo', tagline: 'Higher or lower', icon: '🃏', color: '#581c87', el: rush('HiloGame', () => import('./rush/components/HiloGame')) },
  { id: 'blackjack', name: 'Blackjack', tagline: 'Beat the dealer', icon: '♣️', color: '#064e3b', el: rush('BlackjackGame', () => import('./rush/components/BlackjackGame')) },
  { id: 'baccarat', name: 'Baccarat', tagline: 'Player, Banker, Tie', icon: '♠️', color: '#1f2937', el: rush('BaccaratGame', () => import('./rush/components/BaccaratGame')) },
  { id: 'roulette', name: 'Quick Roulette', tagline: 'One zero, fast spins', icon: '0', color: '#881337', el: rush('RouletteGame', () => import('./rush/components/RouletteGame')) },
  { id: 'slots', name: 'Mini Slots', tagline: 'Classic 3 reels', icon: '🍒', color: '#9a3412', el: rush('SlotsGame', () => import('./rush/components/SlotsGame')) },
];
