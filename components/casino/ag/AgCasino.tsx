import React, { useCallback, useEffect, useRef, useState } from 'react';
import './ag.css';
import * as ag from '../../../services/agCasino';
import { useI18n, getLocale } from '../../../i18n';
import { stopMusic } from '../casinoMusic';
import GameCover from './GameCover';
import AgGameFrame from './AgGameFrame';

// The functions that talk to a provider's section. AG GAME and HZURA GAME have the same shape, so one lobby draws both.
export interface ProviderApi {
  lobby: () => Promise<ag.AgLobbyData>; games: typeof ag.agGames; toggleFavorite: typeof ag.agToggleFavorite; launch: typeof ag.agLaunch; history: typeof ag.agHistory;
}
const AG_API: ProviderApi = { lobby: ag.agLobby, games: ag.agGames, toggleFavorite: ag.agToggleFavorite, launch: ag.agLaunch, history: ag.agHistory };

interface Props {
  api?: ProviderApi; title?: string;
  /** A game picked in our own lobby: opened once, the same way as by a tap here. */
  startWith?: ag.AgGame | null;
  status: ag.AgStatus; balance: number; balanceEur: number; accountCurrency: 'ALL' | 'EUR' | 'BOTH';
  onSetBalance: (balance: number, balanceEur?: number) => void;
}
type View = 'games' | 'favorites' | 'recent' | 'history';
const money = (n: number) => Number(n || 0).toLocaleString(getLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const sym = (c: 'ALL' | 'EUR') => (c === 'EUR' ? '€' : 'L');

const AgCasino: React.FC<Props> = ({ api = AG_API, title = 'AG GAME', startWith = null, status, balance, balanceEur, accountCurrency, onSetBalance }) => {
  const { t } = useI18n();
  const [lobby, setLobby] = useState<ag.AgLobbyData | null>(null);
  const [lobbyError, setLobbyError] = useState('');
  const [view, setView] = useState<View>('games');
  const [provider, setProvider] = useState<string | null>(null);
  const [category, setCategory] = useState<string | null>(null);
  const [typed, setTyped] = useState(''); const [q, setQ] = useState('');
  const [games, setGames] = useState<ag.AgGame[]>([]); const [total, setTotal] = useState(0); const [page, setPage] = useState(1);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [opening, setOpening] = useState<string | null>(null);
  const [active, setActive] = useState<{ game: ag.AgGame; url: string; key: number } | null>(null);
  const [history, setHistory] = useState<ag.AgHistoryRow[] | null>(null); const [moreHistory, setMoreHistory] = useState(false);

  const wallets = (['ALL', 'EUR'] as const).filter((c) => status.currencies.includes(c) && (accountCurrency === 'BOTH' || accountCurrency === c));
  const [picked, setPicked] = useState<'ALL' | 'EUR'>(accountCurrency === 'EUR' ? 'EUR' : 'ALL');
  const wallet = wallets.includes(picked) ? picked : wallets[0];
  const shown = wallet ?? (accountCurrency === 'EUR' ? 'EUR' : 'ALL');
  const balanceText = `${money(shown === 'EUR' ? balanceEur : balance)} ${sym(shown)}`;

  const loadLobby = useCallback(() => { setLobbyError(''); api.lobby().then(setLobby).catch((e) => setLobbyError(e?.message || '')); }, [api]);
  useEffect(loadLobby, [loadLobby]);
  useEffect(() => { const id = window.setTimeout(() => setQ(typed.trim()), 250); return () => window.clearTimeout(id); }, [typed]);

  const seq = useRef(0); // an older, slower answer never replaces a newer one
  const loadGames = useCallback((p: number) => {
    const n = ++seq.current; setState('loading'); if (p === 1) setGames([]);
    api.games({ q, provider, category, page: p }).then((r) => {
      if (n !== seq.current) return;
      setGames((g) => (p === 1 ? r.games : [...g, ...r.games])); setTotal(r.total); setPage(p); setState('ready');
    }).catch((e) => { if (n === seq.current) { setError(e?.message || ''); setState('error'); } });
  }, [api, q, provider, category]);
  useEffect(() => { loadGames(1); }, [loadGames]);

  const loadHistory = useCallback((before?: number) => {
    api.history(before).then((r) => { setHistory((h) => (before ? [...(h || []), ...r.rows] : r.rows)); setMoreHistory(r.rows.length === 30); }).catch((e) => setNotice(e?.message || ''));
  }, [api]);
  useEffect(() => { if (view === 'history') { setHistory(null); loadHistory(); } }, [view, loadHistory]);

  const favs = new Set(lobby?.favorites.map((g) => g.code));
  const toggleFav = async (g: ag.AgGame) => {
    try {
      const { favorited } = await api.toggleFavorite(g.code);
      setLobby((l) => l && ({ ...l, favorites: favorited ? [g, ...l.favorites.filter((x) => x.code !== g.code)] : l.favorites.filter((x) => x.code !== g.code) }));
    } catch (e: any) { setNotice(e?.message || ''); }
  };
  const play = async (g: ag.AgGame) => {
    if (opening) return;
    if (!status.canLaunch) { setNotice(t('Ky është katalogu publik i AG. Lojërat hapen pasi të vendosen kredencialet.')); return; }
    if (!wallet) { setNotice(t('Kjo monedhë nuk është aktive për këto lojëra')); return; }
    setOpening(g.code); setNotice('');
    try {
      const phone = window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 768;
      const r = await api.launch(g.code, wallet, phone ? 'PHONE' : 'PC');
      stopMusic(); setActive({ game: g, url: r.url, key: Date.now() });
    } catch (e: any) { setNotice(e?.message || t('Loja nuk u hap. Provo përsëri pas pak.')); } finally { setOpening(null); }
  };

  const started = useRef(false);
  useEffect(() => { if (startWith && !started.current) { started.current = true; void play(startWith); } /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const card = (g: ag.AgGame) => (
    <article key={g.code} className="ag-card">
      <button type="button" className="ag-card-main" onClick={() => play(g)} disabled={opening === g.code} aria-label={`${g.name}, ${g.vendorName || g.vendor}`}>
        <span className="ag-media"><GameCover name={g.name} image={g.image} vendor={g.vendor} />{opening === g.code ? <span className="ag-over ag-over-on"><span className="ag-spin" /></span> : <span className="ag-over"><span className="ag-play">{status.canLaunch ? t('Luaj') : t('Së shpejti')}</span></span>}</span>
        <span className="ag-meta"><b>{g.name}</b><i>{nice(g.vendorName || g.vendor)}</i></span>
      </button>
      {!status.preview && <button type="button" className="ag-fav" data-on={favs.has(g.code) ? 1 : 0} aria-pressed={favs.has(g.code)} aria-label={favs.has(g.code) ? t('Hiq nga të preferuarat') : t('Shto te të preferuarat')} onClick={() => toggleFav(g)}>{favs.has(g.code) ? '★' : '☆'}</button>}
    </article>
  );
  const empty = (text: string) => <div className="ag-empty">{text}</div>;
  const views: [View, string][] = [['games', t('Të gjitha lojërat')], ['favorites', t('Të preferuarat')], ['recent', t('Të luajtura së fundi')], ['history', t('Historiku')]];
  const saved = view === 'favorites' ? lobby?.favorites : lobby?.recent;

  return (
    <section className="ag">
      <header className="ag-head">
        <div><h2>{title}</h2><p>{t('Kredite virtuale, pa para reale')}{lobby ? ` · ${t('{n} lojëra', { n: lobby.total.toLocaleString(getLocale()) })}` : ''}</p></div>
        <div className="ag-wallet">
          <span className="tabular-nums">{balanceText}</span>
          {wallets.length > 1 && <span className="ag-cur" role="group" aria-label={t('Monedha')}>{wallets.map((c) => <button key={c} type="button" aria-pressed={wallet === c} onClick={() => setPicked(c)}>{sym(c)}</button>)}</span>}
        </div>
      </header>

      {status.preview && <div className="ag-note"><b>{t('Pamje paraprake, vetëm për ty')}</b> {t('Emrat vijnë nga katalogu publik i AG ({d}). Asnjë lojë nuk hapet pa kredenciale, dhe lojtarët nuk e shohin këtë pjesë.', { d: status.catalogDate || '' })}</div>}
      {!status.preview && status.environment === 'test' && status.canLaunch && <div className="ag-note">{t('Mjedis testimi i ofruesit')}</div>}
      {notice && <div className="ag-note ag-note-warn" role="alert"><span>{notice}</span><button type="button" onClick={() => setNotice('')} aria-label={t('Mbyll')}>✕</button></div>}

      {!status.preview && <nav className="ag-tabs">{views.map(([k, label]) => <button key={k} type="button" aria-current={view === k ? 'page' : undefined} onClick={() => setView(k)}>{label}</button>)}</nav>}

      {lobbyError && <div className="ag-empty"><p>{lobbyError}</p><button type="button" className="ag-btn" onClick={loadLobby}>{t('Provo përsëri')}</button></div>}

      {view === 'games' && (<>
        <div className="ag-providers" role="group" aria-label={t('Ofruesit')}>
          <button type="button" aria-pressed={!provider} onClick={() => setProvider(null)}><b>{t('Të gjithë')}</b><i>{lobby ? lobby.total.toLocaleString(getLocale()) : '…'}</i></button>
          {lobby?.providers.map((p) => (
            <button key={p.code} type="button" aria-pressed={provider === p.code} onClick={() => setProvider(provider === p.code ? null : p.code)}>
              {p.logo ? <img src={p.logo} alt={p.name} loading="lazy" referrerPolicy="no-referrer" /> : <b>{nice(p.name)}</b>}<i>{p.games}</i>
            </button>))}
        </div>
        <div className="ag-filter">
          {!!lobby?.categories.length && <div className="ag-cats" role="group" aria-label={t('Kategoritë')}><button type="button" aria-pressed={!category} onClick={() => setCategory(null)}>{t('Të gjitha')}</button>{lobby.categories.map((c) => <button key={c.name} type="button" aria-pressed={category === c.name} onClick={() => setCategory(category === c.name ? null : c.name)}>{nice(c.name)}</button>)}</div>}
          <input type="search" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={t('Kërko lojë')} aria-label={t('Kërko lojë')} />
        </div>
        <div className="ag-grid" aria-busy={state === 'loading'}>
          {games.map(card)}
          {state === 'loading' && Array.from({ length: games.length ? 6 : 18 }, (_, i) => <div key={`s${i}`} className="ag-skel" />)}
        </div>
        {state === 'error' && <div className="ag-empty"><p>{error || t('Lojërat nuk u ngarkuan.')}</p><button type="button" className="ag-btn" onClick={() => loadGames(games.length ? page + 1 : 1)}>{t('Provo përsëri')}</button></div>}
        {state === 'ready' && !games.length && empty(t('Asnjë lojë nuk përputhet me kërkimin.'))}
        {state === 'ready' && games.length < total && <div className="ag-more"><button type="button" className="ag-btn" onClick={() => loadGames(page + 1)}>{t('Shfaq më shumë')}</button><span>{games.length} / {total}</span></div>}
      </>)}

      {(view === 'favorites' || view === 'recent') && lobby && (saved?.length ? <div className="ag-grid">{saved.map(card)}</div>
        : empty(view === 'favorites' ? t('Shtyp yllin te një lojë dhe do ta gjesh këtu.') : t('Lojërat që hap do të shfaqen këtu.')))}

      {view === 'history' && (history === null ? <div className="ag-empty"><span className="ag-spin" /></div> : !history.length ? empty(t('Ende nuk ke luajtur këto lojëra.')) : (
        <div className="ag-hist">
          {history.map((r) => (
            <div key={r.id}><span><b>{r.game || '–'}</b><i>{new Date(r.created_at).toLocaleString(getLocale())} · {r.action === 'bet' ? t('Bast') : r.action === 'cancel' ? t('Kthim') : t('Raund')}</i></span>
              <span className="tabular-nums"><b data-up={r.credit > r.debit ? 1 : 0}>{r.credit - r.debit > 0 ? '+' : ''}{money(r.credit - r.debit)} {sym(r.currency)}</b><i>{t('Balanca')} {money(r.balance_after)}</i></span></div>))}
          {moreHistory && <div className="ag-more"><button type="button" className="ag-btn" onClick={() => loadHistory(history[history.length - 1].id)}>{t('Shfaq më shumë')}</button></div>}
        </div>))}

      {active && <AgGameFrame key={active.key} url={active.url} name={active.game.name} balance={balanceText} onSetBalance={onSetBalance} onClose={() => { setActive(null); loadLobby(); }} onRetry={() => { const g = active.game; setActive(null); void play(g); }} />}
    </section>
  );
};
// AG's category codes look like AG_HOT_PG: show HOT PG.
const nice = (v: string) => v.replace(/^AG_/, '').replace(/_/g, ' ');

export default AgCasino;
