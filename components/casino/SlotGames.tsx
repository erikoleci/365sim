import './lobby/lobby.css';
import React, { useEffect, useState } from 'react';
import * as api from '../../services/api';
import SymbolIcon from './SymbolIcon';
import { artUrl } from './artUrl';
import GameShell from './GameShell';
import GameBoundary from './GameBoundary';
import Slot2D from './slot2d/Slot2D';
import ModelSlot, { modelFacts } from './slot2d/ModelSlot';

const NEW_GAMES = new Set(['boost-sevens', 'royal-fruits', 'neon-fruits', 'emerald-vault', 'wild-kingdom', 'hall-of-legends', 'fruit-tower', 'clover-cash']);
const isNew = (g: api.VideoSlotInfo) => !!g.model || NEW_GAMES.has(g.id);

// Cover art from public/slots/<game id>.jpg. Games without a picture fall back to their symbols.
const CoverImg: React.FC<{ id: string; name: string; children: React.ReactNode }> = ({ id, name, children }) => {
  const [missing, setMissing] = useState(false);
  if (missing) return <>{children}</>;
  return <img src={artUrl(`/slots/${id}.jpg`)} alt={name} loading="lazy" draggable={false} className="w-full h-full object-cover block" onError={() => setMissing(true)} />;
};

interface Props {
  /** Real wallet of the player (ignored in demo mode). */
  balance?: number;
  balanceEur?: number;
  accountCurrency?: 'ALL' | 'EUR' | 'BOTH';
  onBalances?: (lek: number, eur: number) => void;
  onClose?: () => void;
}

// Lobby of the slots; a game opens on its own full page (slot2d/Slot2D).
const SlotGames: React.FC<Props> = ({ balance = 0, balanceEur = 0, accountCurrency = 'BOTH', onBalances }) => {
  const [data, setData] = useState<Awaited<ReturnType<typeof api.casinoSlotGames>> | null>(null);
  const [game, setGame] = useState<api.VideoSlotInfo | null>(null);
  const [error, setError] = useState('');
  const [cat, setCat] = useState('All');
  const [query, setQuery] = useState('');
  const [favs, setFavs] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem('slotFavs') || '[]'); } catch { return []; } });
  const toggleFav = (id: string) => setFavs((f) => { const n = f.includes(id) ? f.filter((x) => x !== id) : [...f, id]; try { localStorage.setItem('slotFavs', JSON.stringify(n)); } catch { /* ignore */ } return n; });

  useEffect(() => { api.casinoSlotGames().then(setData).catch((e) => setError(e?.message || 'Error')); }, []);
  if (error) return <div className="text-red-400 text-sm p-4">{error}</div>;
  if (!data) return <div className="text-brand-textMuted text-sm p-4">Loading...</div>;

  if (game) return <GameShell title={game.name} accent="#ffb52e" bleed onBack={() => setGame(null)}><GameBoundary key={game.id} onBack={() => setGame(null)}>{game.model ? <ModelSlot game={game} stakes={data.stakes} balance={balance} balanceEur={balanceEur} accountCurrency={accountCurrency} onBalances={onBalances} /> : <Slot2D game={game} stakes={data.stakes} balance={balance} balanceEur={balanceEur} accountCurrency={accountCurrency} onBalances={onBalances} />}</GameBoundary></GameShell>;

  return (
    <div>
      <h3 className="lb-sec"><span className="lb-serif lb-foil text-2xl font-black">Slot machines</span><span className="text-xs text-slate-400">{data.games.length} games</span></h3>
      <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search games…" className="lb-search mb-3" aria-label="Search slots" />
      <div className="flex gap-2 overflow-x-auto pb-3 mb-1">
        {['All', 'New', '♥ Favourites', ...Array.from(new Set(data.games.map((g) => g.category || 'Classic')))].map((c) => (
          <button key={c} onClick={() => setCat(c)} role="tab" aria-selected={cat === c} className="lb-chip lb-glass">{c}</button>
        ))}
      </div>
      {data.simulatedPlayers && <div className="text-[10px] text-gray-500 mb-2">Credit only · player counts include simulated players</div>}
      <div className="sl-grid">
        {data.games.map((g, i) => ({ g, i })).sort((a, b) => Number(isNew(b.g)) - Number(isNew(a.g)) || a.i - b.i).map(({ g }) => g).filter((g) => (cat === 'All' || (cat === '♥ Favourites' ? favs.includes(g.id) : cat === 'New' ? isNew(g) : (g.category || 'Classic') === cat)) && (!query.trim() || g.name.toLowerCase().includes(query.trim().toLowerCase()))).map((g) => (
          <div key={g.id} className="sl-card">
            <button type="button" className="sl-cover" onClick={() => setGame(g)} aria-label={`Play ${g.name}`} style={{ background: `linear-gradient(145deg, ${g.color[0]}, ${g.color[1]})` }}>
              <CoverImg id={g.id} name={g.name}>
                <span className="flex justify-center items-center gap-1 h-full">{['WILD', 'SCATTER'].map((k) => <span key={k} className="w-12 h-12 inline-block"><SymbolIcon symbol={g.symbols[k]} className="w-full h-full" /></span>)}</span>
              </CoverImg>
              <span className="sl-play" aria-hidden>Play</span>
              {isNew(g) && <span className="sl-new">{g.draft ? 'DRAFT' : 'NEW'}</span>}
              {data.playing?.[g.id] ? <span className="sl-live"><i />{data.playing[g.id]} playing</span> : null}
            </button>
            <button type="button" className="sl-fav" aria-label={favs.includes(g.id) ? `Remove ${g.name} from favourites` : `Add ${g.name} to favourites`} aria-pressed={favs.includes(g.id)} onClick={() => toggleFav(g.id)}>{favs.includes(g.id) ? '★' : '☆'}</button>
            <b className="sl-name">{g.name}</b>
            <span className="sl-sub">{g.model ? modelFacts(g).slice(0, 2).join(' · ') : <>{g.reels ?? 5} × {g.rows ?? 3} · {g.lines} lines{g.boost ? ` · up to ×${g.boost[g.boost.length - 1]}` : ''}</>}</span>
          </div>
        ))}
      </div>
    </div>
  );
};

export default SlotGames;
