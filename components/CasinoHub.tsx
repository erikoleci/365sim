import { startMusic, stopMusic, musicPref, setMusicPref } from './casino/casinoMusic';
import GameBoundary from './casino/GameBoundary';
import DogRace from './casino/DogRace';
import LiveDogs from './casino/LiveDogs';
import Greyhounds from './casino/Greyhounds';
import LiveCrash from './casino/LiveCrash';
import LiveKeno from './casino/LiveKeno';
import LiveHorses from './casino/LiveHorses';
import LiveRoulette from './casino/LiveRoulette';
import Penalty from './casino/Penalty';
import Tower from './casino/Tower';
import Horses from './casino/Horses';
import Cups from './casino/Cups';
import Crash from './casino/Crash';
import HiLo from './casino/HiLo';
import HoldWin from './casino/HoldWin';
import React, { useEffect, useState } from 'react';
import { casinoAccess } from '../services/api';
import Plinko from './casino/Plinko';
import Mines from './casino/Mines';
import DragonTiger from './casino/DragonTiger';
import SlotMachine from './casino/SlotMachine';
import Blackjack from './casino/Blackjack';
import Roulette from './casino/Roulette';
import VideoPoker from './casino/VideoPoker';
import Baccarat from './casino/Baccarat';
import Dice from './casino/Dice';
import { WheelCover, KenoCover, ScratchCover, TumbleCover } from './casino/CasinoCovers';
import Wheel from './casino/Wheel';
import GameLoader from './casino/GameLoader';
import Keno from './casino/Keno';
import TumbleSlot from './casino/TumbleSlot';
import Scratch from './casino/Scratch';
import Lobby from './casino/lobby/Lobby';
import Entrance from './casino/lobby/Entrance';
import GameShell from './casino/GameShell';
import { TILES, LIVE_TILES } from './casino/lobby/catalog';
import type { Tile } from './casino/lobby/catalog';
import AgCasino from './casino/ag/AgCasino';
import { hzuraApi, hzuraStatus } from '../services/hzuraCasino';
import SoftAggDemo from './casino/SoftAggDemo';
import { softStatus, type SoftStatus } from '../services/softaggCasino';
import { agStatus, agLobby, agGames, type AgGame, type AgStatus } from '../services/agCasino';
import DemoSlots from './casino/demo/DemoSlots';
import { demoSlots, type DemoData } from '../services/demoSlots';
import { useI18n } from '../i18n';

interface CasinoHubProps {
  userBalance: number;
  userBalanceEur?: number;
  accountCurrency?: 'ALL' | 'EUR' | 'BOTH';
  onSetBalance: (balance: number, balanceEur?: number) => void;
  /** The super admin sees every game, also the ones closed to players (to test them). */
  showAllGames?: boolean;
}

// Accent colour of each game page (backdrop glow, bar line, panel edges).
const ACCENT: Record<string, string> = {
  blackjack: '#22c58b', roulette: '#ef4444', poker: '#3b82f6', baccarat: '#a855f7', dice: '#06b6d4', plinko: '#f472b6', mines: '#f59e0b', dragontiger: '#f97316',
  wheel: '#d946ef', keno: '#14b8a6', scratch: '#eab308', tumble: '#ec4899', crash: '#22d3ee', hilo: '#84cc16', holdwin: '#fbbf24', penalty: '#4ade80', tower: '#fb923c',
  horses: '#a3e635', cups: '#c084fc', liveroulette: '#ef4444', livehorses: '#a3e635', dogs: '#38bdf8', livedogs: '#38bdf8', livecrash: '#22d3ee', livekeno: '#14b8a6', greyhounds: '#f26a1b', slots: '#f5c542',
};
// Slot type games: they fill the page and have their own first page with a loading bar.
const FULL_PAGE = new Set<string>(['slots', 'tumble', 'holdwin']);
const CasinoHub: React.FC<CasinoHubProps> = ({ userBalance, userBalanceEur = 0, accountCurrency = 'BOTH', onSetBalance, showAllGames = false }) => {
  const euroOnly = accountCurrency === 'EUR';
  const [activeGame, setActiveGame] = useState<'slots' | 'blackjack' | 'roulette' | 'poker' | 'baccarat' | 'dice' | 'plinko' | 'mines' | 'dragontiger' | 'wheel' | 'keno' | 'scratch' | 'tumble' | 'crash' | 'hilo' | 'holdwin' | 'penalty' | 'tower' | 'horses' | 'cups' | 'liveroulette' | 'livehorses' | 'dogs' | 'livedogs' | 'livecrash' | 'livekeno' | 'greyhounds' | null>(null);
  const [disabled, setDisabled] = useState<string[]>([]);
  const [ownOpen, setOwnOpen] = useState(true);
  const [greyhounds, setGreyhounds] = useState(false); // the server says whether this account may see the greyhound videos
  useEffect(() => { casinoAccess().then((a) => { setDisabled(a.disabledGames || []); setOwnOpen(a.ownOpen !== false); setGreyhounds(a.greyhounds === true); }).catch(() => {}); }, []);
  // Games of the external providers (AG GAME): a second section, drawn only when the server says this account may see it.
  const { t } = useI18n();
  const [ag, setAg] = useState<AgStatus | null>(null);
  const [hz, setHz] = useState<AgStatus | null>(null); // HZURA GAME, a section of its own
  const [section, setSection] = useState<'own' | 'ag' | 'hz' | 'demo' | 'soft'>('own');
  const [providerGame, setProviderGame] = useState<AgGame | null>(null); // a provider's game picked in our lobby: its section opens it, through its own launch
  const [slotsPage, setSlotsPage] = useState(false); // "Slots" of the top bar: a page with nothing but the slots
  useEffect(() => { const on = (e: Event) => { setSlotsPage((e as CustomEvent).detail === 'slots'); setProviderGame(null); setSection('own'); window.scrollTo(0, 0); }; window.addEventListener('casino-page', on); return () => window.removeEventListener('casino-page', on); }, []);
  const goTo = (s: typeof section, g: AgGame | null = null) => { setProviderGame(g); setSection(s); window.scrollTo(0, 0); };
  const [soft, setSoft] = useState<SoftStatus | null>(null);
  useEffect(() => { softStatus().then((s) => setSoft(s.visible ? s : null)).catch(() => setSoft(null)); }, []); // super admin only: others get 403 and see nothing
  const [demo, setDemo] = useState<DemoData | null>(null);
  useEffect(() => { demoSlots().then((d) => setDemo(d.visible ? d : null)).catch(() => setDemo(null)); }, []);
  useEffect(() => { hzuraStatus().then((s) => setHz(s.visible ? s : null)).catch(() => setHz(null)); }, []);
  useEffect(() => { agStatus().then((s) => setAg(s.visible ? s : null)).catch(() => setAg(null)); }, []);
  // The table games are played in lek: a euro-only account gets the slots only.
  // The section of our own games can be closed by the super admin; the admin preview (showAllGames) always shows it.
  const ownShown = ownOpen || showAllGames;
  useEffect(() => { if (!ownShown && section === 'own') setSection(ag ? 'ag' : hz ? 'hz' : demo ? 'demo' : soft ? 'soft' : 'own'); }, [ownShown, section, ag, hz, demo, soft]);
  const open = (key: string) => (showAllGames || !disabled.includes(key)) && (!euroOnly || key === 'slots') && (key !== 'greyhounds' || greyhounds);

  const [loadingTile, setLoadingTile] = useState<{ game: NonNullable<typeof activeGame>; name: string; img?: string; art?: React.ReactNode } | null>(null);
  // Lounge music: starts at the first tap in the casino (browsers block autoplay), unless the player turned it off; stops when leaving.
    const [music, setMusic] = useState(musicPref());
  useEffect(() => {
    if (!music) { stopMusic(); return undefined; }
    const go = () => startMusic();
    window.addEventListener('pointerdown', go, { once: true });
    return () => window.removeEventListener('pointerdown', go);
  }, [music]);
  useEffect(() => () => stopMusic(), []);
  const musicBtn = (
    <button onClick={() => { const v = !music; setMusic(v); setMusicPref(v); if (v) startMusic(); else stopMusic(); }} aria-label={music ? 'Turn music off' : 'Turn music on'}
      className="casino-music fixed bottom-4 right-4 z-[1010] w-11 h-11 rounded-full bg-black/70 border border-yellow-500/50 text-lg shadow-lg hover:bg-black/90 active:scale-95">{music ? '🎵' : '🔇'}</button>
  );
  const close = () => setActiveGame(null);
  const money = (n: number) => Number(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  // The bar shows the wallet(s) the account plays with: lek, euro, or both for a lek + euro account.
  const shellBalance = accountCurrency === 'EUR' ? `${money(userBalanceEur)} €` : accountCurrency === 'BOTH' ? `${money(userBalance)} L · ${money(userBalanceEur)} €` : `${money(userBalance)} L`;
  const b = { userBalance, onSetBalance, onClose: close };
  const gameEl: Record<string, React.ReactNode> = {
    slots: <SlotMachine {...b} />, blackjack: <Blackjack {...b} />, roulette: <Roulette {...b} />, poker: <VideoPoker {...b} />,
    baccarat: <Baccarat {...b} />, plinko: <Plinko {...b} />, mines: <Mines {...b} />, dragontiger: <DragonTiger {...b} />,
    tumble: <TumbleSlot balance={userBalance} balanceEur={userBalanceEur} accountCurrency={accountCurrency} onBalances={onSetBalance} onClose={close} />,
    keno: <Keno {...b} />, scratch: <Scratch {...b} />, wheel: <Wheel {...b} />, dice: <Dice {...b} />,
    penalty: <Penalty {...b} />, tower: <Tower {...b} />, horses: <Horses {...b} />, cups: <Cups {...b} />, liveroulette: <LiveRoulette {...b} />, livehorses: <LiveHorses {...b} />, dogs: <DogRace {...b} />, livedogs: <LiveDogs {...b} />, livecrash: <LiveCrash {...b} />, livekeno: <LiveKeno {...b} />, greyhounds: <Greyhounds {...b} />,
    crash: <Crash {...b} />, hilo: <HiLo {...b} />, holdwin: <HoldWin {...b} />,
  };
  // A game opens as its own full page (not a box inside the lobby): the lobby is replaced, the page starts at the top.
  useEffect(() => { if (activeGame) window.scrollTo(0, 0); }, [activeGame]);
  if (activeGame && gameEl[activeGame]) {
    const tile = [...TILES, ...LIVE_TILES].find((x) => x.game === activeGame);
    return (
      <GameShell title={tile?.name || 'Casino'} onBack={close} extra={musicBtn} accent={ACCENT[activeGame]} bleed={FULL_PAGE.has(activeGame)}
        balance={FULL_PAGE.has(activeGame) ? undefined : shellBalance}>
        <GameBoundary key={activeGame} onBack={close}>{gameEl[activeGame]}</GameBoundary>
      </GameShell>
    );
  }

  const play = (t: Tile) => FULL_PAGE.has(t.game) ? setActiveGame(t.game) : setLoadingTile({ game: t.game, name: t.name, img: t.img ? `/casino/${t.img}.jpg` : undefined, art: t.art === 'wheel' ? <WheelCover /> : t.art === 'keno' ? <KenoCover /> : t.art === 'scratch' ? <ScratchCover /> : t.art === 'tumble' ? <TumbleCover /> : undefined });

  return (
    <div className="p-2 sm:p-4 text-white min-h-[80vh]">
      <Entrance />
      {musicBtn}
      {loadingTile && <GameLoader name={loadingTile.name} img={loadingTile.img} art={loadingTile.art} onDone={() => { setActiveGame(loadingTile.game); setLoadingTile(null); }} />}
      {(ag || hz || demo || soft) && !slotsPage && (
        <div className="ag-switch" role="group" aria-label={t('Kazino')}>
          {ownShown && <button type="button" aria-pressed={section === 'own'} onClick={() => goTo('own')}>{t('Lojërat tona')}</button>}
          {ag && <button type="button" aria-pressed={section === 'ag'} onClick={() => goTo('ag')}>{'AG GAME'}</button>}
          {hz && <button type="button" aria-pressed={section === 'hz'} onClick={() => goTo('hz')}>{'HZURA GAME'}</button>}
          {demo && <button type="button" aria-pressed={section === 'demo'} onClick={() => goTo('demo')}>{t('Demo falas')}</button>}
          {soft && <button type="button" aria-pressed={section === 'soft'} onClick={() => goTo('soft')}>{t('Prototipe')}</button>}
        </div>
      )}
      {soft && section === 'soft' ? <SoftAggDemo status={soft} balance={userBalance} balanceEur={userBalanceEur} onSetBalance={onSetBalance} /> : demo && section === 'demo' ? <DemoSlots data={demo} />   : hz && section === 'hz' ? <AgCasino key="hz" startWith={providerGame} api={hzuraApi} title="HZURA GAME" status={hz} balance={userBalance} balanceEur={userBalanceEur} accountCurrency={accountCurrency} onSetBalance={onSetBalance} /> : ag && section === 'ag' ? <AgCasino key="ag" startWith={providerGame} status={ag} balance={userBalance} balanceEur={userBalanceEur} accountCurrency={accountCurrency} onSetBalance={onSetBalance} /> : ownShown ? <Lobby balance={userBalance} balanceEur={userBalanceEur} currency={accountCurrency} isOpen={open} onPlay={play}
        onBalances={onSetBalance} slotsPage={slotsPage} providers={[
          ...(ag ? [{ id: 'ag' as const, name: 'AG GAME', lobby: agLobby, games: agGames, open: (g: AgGame | null) => goTo('ag', g) }] : []),
          ...(hz ? [{ id: 'hz' as const, name: 'HZURA GAME', lobby: hzuraApi.lobby, games: hzuraApi.games, open: (g: AgGame | null) => goTo('hz', g) }] : []),
        ]} /> : <div className="text-center text-gray-400 py-16 text-sm">{t('Kazinoja nuk është e hapur tani.')}</div>}
    </div>
  );
};

export default CasinoHub;
