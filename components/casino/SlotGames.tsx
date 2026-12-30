import './lobby/lobby.css';
import React, { useEffect, useState } from 'react';
import * as api from '../../services/api';
import SymbolIcon from './SymbolIcon';
import GameLoader from './GameLoader';
import GameShell from './GameShell';
import GameBoundary from './GameBoundary';
import Slot2D from './slot2d/Slot2D';

// Cover art from public/slots/<game id>.jpg. Games without a picture fall back to their symbols.
const CoverImg: React.FC<{ id: string; name: string; children: React.ReactNode }> = ({ id, name, children }) => {
  const [missing, setMissing] = useState(false);
  if (missing) return <>{children}</>;
  return <img src={`/slots/${id}.jpg`} alt={name} loading="lazy" draggable={false} className="w-full aspect-[250/257] object-cover block" onError={() => setMissing(true)} />;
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
  const [loadingGame, setLoadingGame] = useState<api.VideoSlotInfo | null>(null);
  const [favs, setFavs] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem('slotFavs') || '[]'); } catch { return []; } });
  const toggleFav = (id: string) => setFavs((f) => { const n = f.includes(id) ? f.filter((x) => x !== id) : [...f, id]; try { localStorage.setItem('slotFavs', JSON.stringify(n)); } catch { /* ignore */ } return n; });

  useEffect(() => { api.casinoSlotGames().then(setData).catch((e) => setError(e?.message || 'Error')); }, []);
  if (error) return <div className="text-red-400 text-sm p-4">{error}</div>;
  if (!data) return <div className="text-brand-textMuted text-sm p-4">Loading...</div>;

  if (game) return <GameShell title={game.name} accent="#ffb52e" bleed onBack={() => setGame(null)}><GameBoundary key={game.id} onBack={() => setGame(null)}><Slot2D game={game} stakes={data.stakes} balance={balance} balanceEur={balanceEur} accountCurrency={accountCurrency} onBalances={onBalances} /></GameBoundary></GameShell>;

  return (
    <div>
      {loadingGame && <GameLoader name={loadingGame.name} img={`/slots/${loadingGame.id}.jpg`} onDone={() => { setGame(loadingGame); setLoadingGame(null); }} />}
      <h3 className="lb-sec"><span className="lb-serif lb-foil text-2xl font-black">Slot machines</span><span className="text-xs text-slate-400">{data.games.length} games</span></h3>
      <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search games…" className="lb-search mb-3" aria-label="Search slots" />
      <div className="flex gap-2 overflow-x-auto pb-3 mb-1">
        {['All', '♥ Favourites', ...Array.from(new Set(data.games.map((g) => g.category || 'Classic')))].map((c) => (
          <button key={c} onClick={() => setCat(c)} role="tab" aria-selected={cat === c} className="lb-chip lb-glass">{c}</button>
        ))}
      </div>
      {data.simulatedPlayers && <div className="text-[10px] text-gray-500 mb-2">Credit only · player counts include simulated players</div>}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3 sm:gap-4">
        {data.games.filter((g) => (cat === 'All' || (cat === '♥ Favourites' ? favs.includes(g.id) : (g.category || 'Classic') === cat)) && (!query.trim() || g.name.toLowerCase().includes(query.trim().toLowerCase()))).map((g) => (
          <button key={g.id} onClick={() => setLoadingGame(g)} className="lb-card relative"
            style={{ background: `linear-gradient(145deg, ${g.color[0]}, ${g.color[1]})`, ['--acc' as string]: g.color[0] } as React.CSSProperties}>
            <CoverImg id={g.id} name={g.name}>
            <div className="flex justify-center gap-1 text-3xl pt-5 pb-3">{['WILD', Object.keys(g.paytable).find((k) => k !== 'WILD' && g.paytable[k][5] === Math.max(...Object.keys(g.paytable).filter((x) => x !== 'WILD').map((x) => g.paytable[x][5])))!, 'SCATTER'].map((k, i) => <span key={i} className="w-9 h-9 inline-block"><SymbolIcon symbol={g.symbols[k]} className="w-full h-full" /></span>)}</div>
            </CoverImg>
            {data.playing?.[g.id] ? <span className="absolute top-2 left-2 z-10 flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/65 text-[10px] font-bold text-green-300"><span className="w-1.5 h-1.5 rounded-full bg-green-400 animate-pulse" />{data.playing[g.id]} playing</span> : null}
            <span role="button" aria-label="Favourites" onClick={(e) => { e.stopPropagation(); toggleFav(g.id); }} className="absolute top-2 right-2 z-10 w-8 h-8 rounded-full bg-black/55 flex items-center justify-center text-lg">{favs.includes(g.id) ? <span className="text-red-500">♥</span> : <span className="text-white/80">♡</span>}</span>
            <div className="lb-info" style={{ background: 'linear-gradient(180deg, rgba(8,12,18,.92), #0a1016)' }}>
              <b>{g.name}</b>
              <span>{g.tagline}</span>
              <div className="text-[10px] mt-1 font-bold" style={{ color: '#f3cf6a' }}>{g.volatility}</div>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
};

export default SlotGames;
