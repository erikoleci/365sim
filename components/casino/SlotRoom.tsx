import React from 'react';
import type * as api from '../../services/api';
import GameShell from './GameShell';
import GameBoundary from './GameBoundary';
import Slot2D from './slot2d/Slot2D';
import ModelSlot from './slot2d/ModelSlot';

export interface SlotWallet { balance: number; balanceEur: number; accountCurrency: 'ALL' | 'EUR' | 'BOTH'; onBalances?: (lek: number, eur: number) => void }
// One of our slots on its own full page. The lobby (lobby/Lobby.tsx) picks the game; the server draws every round.
const SlotRoom: React.FC<{ game: api.VideoSlotInfo; stakes: { ALL: number[]; EUR: number[] }; wallet: SlotWallet; onBack: () => void }> = ({ game, stakes, wallet, onBack }) => (
  <GameShell title={game.name} accent="#ffb52e" bleed onBack={onBack}>
    <GameBoundary key={game.id} onBack={onBack}>{game.model ? <ModelSlot game={game} stakes={stakes} {...wallet} /> : <Slot2D game={game} stakes={stakes} {...wallet} />}</GameBoundary>
  </GameShell>
);
export default SlotRoom;
