import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './lobby.css';
import * as api from '../../../services/api';
import type { AgGame, AgLobbyData, AgPage } from '../../../services/agCasino';
import { artUrl } from '../artUrl';
import { WheelCover, KenoCover, ScratchCover, TumbleCover } from '../CasinoCovers';
import GameCover from '../ag/GameCover';
import LiveWins from '../LiveWins';
import SlotRoom from '../SlotRoom';
import type { Tile } from './catalog';
import { addRecent, buildEntries, CATS, favourites, filterEntries, mostPlayed, newest, PROVIDER, recents, recommend, saveFavourites, type CatId, type Entry } from './games';

export interface LobbyProvider { id: string; name: string; lobby: () => Promise<AgLobbyData>; games: (p: { q?: string; page?: number }) => Promise<AgPage>; open: (g: AgGame | null) => void }
export interface LobbyProps {
  balance: number; balanceEur: number; currency: 'ALL' | 'EUR' | 'BOTH';
  isOpen: (key: string) => boolean; onPlay: (t: Tile) => void; onBalances?: (lek: number, eur: number) => void;
  /** External providers this account may see; their games open in their own section, through their own launch. */
  providers: LobbyProvider[];
}

const ART: Record<string, React.ReactNode> = { wheel: <WheelCover />, keno: <KenoCover />, scratch: <ScratchCover />, tumble: <TumbleCover /> };
const FEATURED = ['midas-palace', 'fire-ice-7', 'marble-olympus', 'lollipop-land', 'royal-diamond-7', 'golden-koi'];
const THEMES: [CatId, string][] = [['adventure', 'Adventure'], ['myth', 'Mythology'], ['scifi', 'Sci-Fi'], ['luxury', 'Luxury'], ['music', 'Music'], ['mystery', 'Mystery'], ['nature', 'Nature'], ['food', 'Food & Drinks']];
const fmt = (n: number) => Number(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
let last: { cat: CatId; q: string } = { cat: 'all', q: '' }; // the lobby is unmounted while a table game is open: come back to the same place

const Icon: React.FC<{ d: string; fill?: boolean }> = ({ d, fill }) => <svg viewBox="0 0 24 24" width="20" height="20" fill={fill ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>;
const HEART = 'M12 20.5S3.5 15.6 3.5 9.3A4.6 4.6 0 0 1 12 6.8a4.6 4.6 0 0 1 8.5 2.5c0 6.3-8.5 11.2-8.5 11.2z';

const Card = React.memo<{ e: Entry; fav: boolean; onOpen: (e: Entry) => void; onFav: (id: string) => void }>(({ e, fav, onOpen, onFav }) => {
  const [broken, setBroken] = useState(false);
  return (
    <article className="cz-card" style={{ ['--acc' as string]: e.accent } as React.CSSProperties}>
      <button type="button" className="cz-open" onClick={() => onOpen(e)} aria-label={`Play ${e.name}`}>
        <span className="cz-pic">
          {e.img && !broken ? <>{e.wide && <i className="cz-blur" style={{ backgroundImage: `url(${e.img})` }} />}<img className={e.wide ? 'fit' : ''} src={e.img} alt="" loading="lazy" decoding="async" draggable={false} onError={(ev) => { const i = ev.currentTarget; if (i.src.includes('/sm/')) i.src = i.src.replace('/sm/', '/').replace('.webp', '.jpg'); else setBroken(true); }} /></>
            : e.tile?.art ? <span className="cz-art">{ART[e.tile.art]}</span> : <span className="cz-none">{e.name}</span>}
          <span className="cz-go" aria-hidden><Icon d="M8 5.5v13l10.5-6.5z" fill /></span>
        </span>
        <span className="cz-name">{e.name}</span><span className="cz-by">{PROVIDER}</span>
      </button>
      <span className="cz-tags">{e.draft ? <i data-k="draft">Draft</i> : e.live ? <i data-k="live">Live</i> : e.isNew ? <i data-k="new">New</i> : null}{e.popular && <i data-k="pop">Popular</i>}</span>
      <button type="button" className="cz-fav" aria-pressed={fav} aria-label={fav ? `Remove ${e.name} from favourites` : `Add ${e.name} to favourites`} onClick={() => onFav(e.id)}><Icon d={HEART} fill={fav} /></button>
    </article>
  );
});

const ProviderCard: React.FC<{ g: AgGame; by: string; onOpen: () => void }> = ({ g, by, onOpen }) => (
  <article className="cz-card cz-ext"><button type="button" className="cz-open" onClick={onOpen} aria-label={`Play ${g.name}, ${by}`}>
    <span className="cz-pic"><GameCover name={g.name} image={g.image} vendor={g.vendor} /><span className="cz-go" aria-hidden><Icon d="M8 5.5v13l10.5-6.5z" fill /></span></span>
    <span className="cz-name">{g.name}</span><span className="cz-by">{(g.vendorName || g.vendor).replace(/^AG_/, '').replace(/_/g, ' ')} · {by}</span></button></article>
);

const Row: React.FC<{ title: string; note?: string; onAll?: () => void; big?: boolean; children: React.ReactNode }> = ({ title, note, onAll, big, children }) => {
  const ref = useRef<HTMLDivElement>(null);
  const by = (d: number) => ref.current?.scrollBy({ left: d * ref.current.clientWidth * 0.85, behavior: 'smooth' });
  return (
    <section className="cz-row">
      <header><h3>{title}</h3>{note && <span>{note}</span>}<div>{onAll && <button type="button" className="cz-all" onClick={onAll}>View all</button>}
        <button type="button" className="cz-arrow" onClick={() => by(-1)} aria-label={`${title}: back`}><Icon d="M15 5l-7 7 7 7" /></button><button type="button" className="cz-arrow" onClick={() => by(1)} aria-label={`${title}: forward`}><Icon d="M9 5l7 7-7 7" /></button></div></header>
      <div ref={ref} className={`cz-rail${big ? ' big' : ''}`}>{children}</div>
    </section>
  );
};

/** A big card made of the game's own scene, its best symbol and its name. */
const Feature: React.FC<{ e: Entry; onOpen: (e: Entry) => void }> = ({ e, onOpen }) => {
  const at = (f: string) => artUrl(`/slots/sym/${e.id}/${f}.webp`);
  return (
    <button type="button" className="cz-feat" onClick={() => onOpen(e)} aria-label={`Play ${e.name}`}>
      <img className="bg" src={artUrl(`/slots/sm/scene-${e.id}.webp`)} alt="" loading="lazy" decoding="async" draggable={false} /><img className="star" src={at('S7')} alt="" loading="lazy" decoding="async" draggable={false} />
      <span><img className="logo" src={at('logo')} alt="" loading="lazy" decoding="async" draggable={false} /><em>{e.sub}</em><b>Play</b></span>
    </button>
  );
};

const Lobby: React.FC<LobbyProps> = ({ balance, balanceEur, currency, isOpen, onPlay, onBalances, providers }) => {
  const [data, setData] = useState<Awaited<ReturnType<typeof api.casinoSlotGames>> | null>(null);
  const [failed, setFailed] = useState('');
  const [cat, setCatOnly] = useState<CatId>(last.cat); const [q, setQOnly] = useState(last.q);
  const [theme, setTheme] = useState<CatId>('adventure');
  const [from, setFrom] = useState('');
  const [favs, setFavs] = useState(favourites); const [recent, setRecent] = useState(recents);
  const [slot, setSlot] = useState<api.VideoSlotInfo | null>(null);
  const [ext, setExt] = useState<Record<string, AgGame[]>>({});
  const listRef = useRef<HTMLDivElement>(null);
  const setCat = (c: CatId) => { last.cat = c; setCatOnly(c); }; const setQ = (v: string) => { last.q = v; setQOnly(v); };
  const slotsOpen = isOpen('slots');

  const loadSlots = useCallback(() => { setFailed(''); api.casinoSlotGames().then(setData).catch((e) => setFailed(e?.message || 'The games did not load.')); }, []);
  useEffect(() => { if (slotsOpen) loadSlots(); }, [slotsOpen, loadSlots]);
  // Games of the external providers: a first page for their row, or what they answer to the search.
  const query = q.trim(); const names = providers.map((p) => p.id).join();
  useEffect(() => {
    if (!providers.length) return undefined;
    let live = true; const id = window.setTimeout(() => providers.forEach((p) => p.games({ q: query.length > 1 ? query : '', page: 1 }).then((r) => { if (live) setExt((x) => ({ ...x, [p.id]: r.games })); }).catch(() => {})), query ? 300 : 0);
    return () => { live = false; window.clearTimeout(id); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [names, query]);

  const popular = useMemo(() => data?.popular ?? [], [data]);
  const all = useMemo(() => buildEntries(data?.games ?? [], data?.playing ?? {}, popular, isOpen), [data, popular, isOpen]);
  const byId = useMemo(() => new Map(all.map((e) => [e.id, e])), [all]);
  const pick = (ids: string[]) => ids.map((id) => byId.get(id)).filter((e): e is Entry => !!e);

  const open = useCallback((e: Entry) => { setRecent(addRecent(e.id)); if (e.slot) setSlot(e.slot); else if (e.tile) onPlay(e.tile); }, [onPlay]);
  const openRef = useRef(open); openRef.current = open; const openSame = useCallback((e: Entry) => openRef.current(e), []);
  const toggle = useCallback((id: string) => setFavs((f) => { const n = f.includes(id) ? f.filter((x) => x !== id) : [id, ...f]; saveFavourites(n); return n; }), []);
  const cards = (l: Entry[]) => l.map((e) => <Card key={e.id} e={e} fav={favs.includes(e.id)} onOpen={openSame} onFav={toggle} />);
  const go = (c: CatId) => { setCat(c); setQ(''); setFrom(''); window.setTimeout(() => listRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30); };

  const home = cat === 'all' && !query && !from;
  const shown = from ? [] : filterEntries(all, cat, q, popular, favs);
  const extShown = providers.filter((p) => (from ? p.id === from : cat === 'providers' || (cat === 'all' && query.length > 1)));
  const feats = pick(FEATURED); const live = all.filter((e) => e.live); const known = [...recent, ...favs]; const tips = recommend(all, known).slice(0, 16);
  const title = from ? providers.find((p) => p.id === from)?.name : query ? `Results for “${query}”` : cat === 'favorites' ? 'Favourites' : CATS.find((c) => c.id === cat)?.label;
  const cats = CATS.filter((c) => c.id !== 'providers' || providers.length);

  return (
    <div className="cz">
      <div className="cz-hero" style={{ ['--hero' as string]: `url(${artUrl('/casino/hall/hero.webp')})` } as React.CSSProperties}>
        <div className="cz-wallet" aria-label="Balance"><span>Balance</span><b>{currency === 'EUR' ? `${fmt(balanceEur)} €` : `${fmt(balance)} L`}</b>{currency === 'BOTH' && balanceEur > 0 && <b>{fmt(balanceEur)} €</b>}</div>
        <div className="cz-hero-t"><h2><small>Casino</small>365SIM</h2><p>Enter the experience</p>
          <div>{feats[0] && <button type="button" className="cz-cta" onClick={() => open(feats[0])}>Play {feats[0].name}</button>}<button type="button" className="cz-cta ghost" onClick={() => go('originals')}>See all {all.length || ''} games</button></div></div>
        <span className="cz-credit">Demo credits · no real money</span>
      </div>

      <div className="cz-bar" ref={listRef}>
        <div className="cz-tools">
          <input className="cz-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search games" aria-label="Search games" />
          {providers.length > 0 && <select value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Provider"><option value="">All providers</option>{providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}
          <button type="button" className="cz-heart" aria-pressed={cat === 'favorites'} onClick={() => { setFrom(''); setCat(cat === 'favorites' ? 'all' : 'favorites'); }}><Icon d={HEART} fill={cat === 'favorites'} />Favourites{favs.length ? ` ${pick(favs).length}` : ''}</button>
        </div>
        <nav className="cz-cats" aria-label="Categories">{cats.map((c) => <button key={c.id} type="button" aria-pressed={cat === c.id && !from} onClick={() => { setFrom(''); setCat(c.id); }}>{c.label}</button>)}</nav>
      </div>

      {failed && <div className="cz-empty" role="alert"><p>{failed}</p><button type="button" className="cz-cta" onClick={loadSlots}>Try again</button></div>}
      {slotsOpen && !data && !failed && <div className="cz-grid" aria-busy="true">{Array.from({ length: 12 }, (_, i) => <div key={i} className="cz-skel" />)}</div>}

      {home && (data || !slotsOpen) && <>
        {pick(recent).length > 0 && <Row title="Recently played">{cards(pick(recent))}</Row>}
        {feats.length > 0 && <Row title="Featured games" big>{feats.map((e) => <Feature key={e.id} e={e} onOpen={openSame} />)}</Row>}
        {newest(all).length > 0 && <Row title="New releases" note={`${newest(all).length} new games`} onAll={() => go('new')}>{cards(newest(all).slice(0, 18))}</Row>}
        {slotsOpen && <Row title="Most popular games" onAll={() => go('popular')}>{cards(mostPlayed(all, popular).slice(0, 18))}</Row>}
        {pick(favs).length > 0 && <Row title="Favourites" onAll={() => go('favorites')}>{cards(pick(favs))}</Row>}
        {slotsOpen && <section className="cz-orig" style={{ ['--vip' as string]: `url(${artUrl('/casino/hall/vip.webp')})` } as React.CSSProperties}>
          <header><h3>365SIM Originals</h3><p>Made by us, played only here.</p>
            <nav aria-label="Themes of our games">{THEMES.map(([id, label]) => <button key={id} type="button" aria-pressed={theme === id} onClick={() => setTheme(id)}>{label}</button>)}</nav></header>
          <div className="cz-grid">{cards(all.filter((e) => e.slot && e.themes.includes(theme as never)).slice(0, 12))}</div>
          <button type="button" className="cz-cta ghost" onClick={() => go(theme)}>All {THEMES.find((t) => t[0] === theme)![1]} games</button>
        </section>}
        {live.length > 0 && <Row title="Live casino" onAll={() => go('live')}>{cards(live)}</Row>}
        {all.some((e) => e.themes.includes('table')) && <Row title="Table games" onAll={() => go('table')}>{cards(all.filter((e) => e.themes.includes('table')))}</Row>}
        {all.some((e) => e.themes.includes('instant')) && <Row title="Instant games" onAll={() => go('instant')}>{cards(all.filter((e) => e.themes.includes('instant')))}</Row>}
        {all.some((e) => e.themes.includes('race')) && <Row title="Racing and sport" onAll={() => go('race')}>{cards(all.filter((e) => e.themes.includes('race')))}</Row>}
        {tips.length > 0 && <Row title="Recommended for you" note="Like the games you open">{cards(tips)}</Row>}
        {providers.map((p) => (ext[p.id]?.length ? <Row key={p.id} title={p.name} note="Provider games" onAll={() => p.open(null)}>{ext[p.id].slice(0, 16).map((g) => <ProviderCard key={g.code} g={g} by={p.name} onOpen={() => p.open(g)} />)}</Row> : null))}
        <div className="cz-wins"><LiveWins /></div>
        {data?.simulatedPlayers && <p className="cz-foot">Credits only. The live feed includes simulated players.</p>}
      </>}

      {!home && <section className="cz-list">
        <header><h3>{title}</h3>{!from && cat !== 'providers' && <span>{shown.length} {shown.length === 1 ? 'game' : 'games'}</span>}</header>
        {shown.length > 0 && <div className="cz-grid">{cards(shown)}</div>}
        {extShown.map((p) => (ext[p.id]?.length ? <div key={p.id} className="cz-extlist"><header><h4>{p.name}</h4><button type="button" className="cz-all" onClick={() => p.open(null)}>Open {p.name}</button></header>
          <div className="cz-grid">{ext[p.id].map((g) => <ProviderCard key={g.code} g={g} by={p.name} onOpen={() => p.open(g)} />)}</div></div> : null))}
        {!shown.length && !extShown.some((p) => ext[p.id]?.length) && (data || !slotsOpen) && <div className="cz-empty"><p>{cat === 'favorites' && !query ? 'Tap the heart on a game and it will wait for you here.' : 'No game matches. Try another name or category.'}</p><button type="button" className="cz-cta ghost" onClick={() => { setCat('all'); setQ(''); setFrom(''); }}>Show all games</button></div>}
      </section>}

      {slot && data && <SlotRoom game={slot} stakes={data.stakes} wallet={{ balance, balanceEur, accountCurrency: currency, onBalances }} onBack={() => setSlot(null)} />}
    </div>
  );
};
export default Lobby;
