import React, { useCallback, useEffect, useState } from 'react';
import './ag/ag.css';
import * as soft from '../../services/softaggCasino';
import { useI18n } from '../../i18n';
import GameCover from './ag/GameCover';
import AgGameFrame from './ag/AgGameFrame';

// SoftAggregator preview for the super admin: the catalogue and free play only, so the games can be compared with ours.
// No balance is read or changed here and no real-money launch exists on the server.
interface Props { status: soft.SoftStatus; balance?: number; balanceEur?: number; onSetBalance?: (balance: number, balanceEur?: number) => void }
const money = (n: number) => Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const SoftAggDemo: React.FC<Props> = ({ status, balance = 0, balanceEur = 0, onSetBalance }) => {
  const { t } = useI18n();
  const [q, setQ] = useState('');
  const [provider, setProvider] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<soft.SoftPage | null>(null);
  const [games, setGames] = useState<soft.SoftGame[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');
  const [opening, setOpening] = useState('');
  const [frame, setFrame] = useState<{ url: string; name: string; real: boolean } | null>(null);
  const [cur, setCur] = useState<'EUR' | 'ALL'>('EUR');

  const load = useCallback((p: number, reset: boolean) => {
    setState('loading'); setError('');
    soft.softGames({ q: q.trim(), provider, page: p }).then((d) => {
      setData(d); setPage(p); setGames((prev) => (reset ? d.games : [...prev, ...d.games])); setState('ready');
    }).catch((e) => { setError(e instanceof Error ? e.message : t('Lojërat nuk u ngarkuan.')); setState('error'); });
  }, [q, provider, t]);

  useEffect(() => { if (!status.ready) return undefined; const id = window.setTimeout(() => load(1, true), 250); return () => window.clearTimeout(id); }, [q, provider, status.ready, load]);

  const open = (g: soft.SoftGame) => {
    if (g.demo) return play(g, false);
    if (status.wallet) return play(g, true);
    setError(t('Kjo lojë nuk ka demo falas te SoftAggregator. Për ta provuar duhet të ndezet loja me kredi (SOFTAGG_WALLET=1).'));
    return undefined;
  };
  const play = (g: soft.SoftGame, real = false) => {
    setOpening(g.hash); setError('');
    const device = window.innerWidth < 700 ? 'mobile' : 'desktop';
    (real ? soft.softReal(g.hash, cur, device) : soft.softDemo(g.hash, device))
      .then((r) => setFrame({ url: r.url, name: r.name, real }))
      .catch((e) => setError(e instanceof Error ? e.message : t('Loja nuk u hap.')))
      .finally(() => setOpening(''));
  };

  if (!status.ready) {
    return <div className="ag-empty"><p>{t('SoftAggregator nuk është vendosur ende në server. Mungon:')} {status.missing.join(', ')}</p></div>;
  }
  return (
    <div className="ag-root">
      <div className="ag-note"><b>{t('Prototip, vetëm për ty')}</b> {status.wallet ? t('Çdo lojë ka dy buton: Demo (falas) dhe Kredi (luan me balancën tënde, me kufi basti).') : t('Lojërat hapen falas, pa prekur balancën.')} {t('Lojtarët nuk e shohin këtë seksion.')}</div>
      {status.wallet && <div className="ag-wallet"><span className="tabular-nums">{cur === 'EUR' ? `€ ${money(balanceEur)}` : `L ${money(balance)}`}</span><span className="ag-cur" role="group" aria-label={t('Monedha')}><button type="button" aria-pressed={cur === 'EUR'} onClick={() => setCur('EUR')}>€</button><button type="button" aria-pressed={cur === 'ALL'} onClick={() => setCur('ALL')}>L</button></span></div>}
      {error && <div className="ag-note ag-note-warn" role="alert"><span>{error}</span><button type="button" onClick={() => setError('')} aria-label={t('Mbyll')}>✕</button></div>}
      <div className="ag-filter">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Kërko lojë…')} aria-label={t('Kërko lojë')} style={{ flex: 1, minWidth: 0, padding: '8px 10px', borderRadius: 8, background: 'rgba(0,0,0,.35)', border: '1px solid rgba(255,255,255,.15)', color: '#fff' }} />
        <select value={provider} onChange={(e) => setProvider(e.target.value)} aria-label={t('Ofruesi')} style={{ padding: '8px', borderRadius: 8, background: 'rgba(0,0,0,.35)', border: '1px solid rgba(255,255,255,.15)', color: '#fff', maxWidth: '45%' }}>
          <option value="">{t('Të gjithë ofruesit')}</option>
          {(data?.providers || []).map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}
        </select>
      </div>
      <div className="ag-grid" aria-busy={state === 'loading'}>
        {games.map((g) => (
          <article key={g.hash} className="ag-card">
            <button type="button" className="ag-card-main" onClick={() => open(g)} disabled={opening === g.hash} aria-label={`${g.name}, ${g.providerName}`}>
              <span className="ag-media">{g.demo && <span style={{ position: 'absolute', top: 6, left: 6, zIndex: 2, background: 'rgba(0,0,0,.65)', color: '#f5c518', fontSize: 11, fontWeight: 800, padding: '2px 6px', borderRadius: 6 }}>Demo</span>}<GameCover name={g.name} image={g.image} vendor={g.provider} />{opening === g.hash && <span className="ag-over ag-over-on"><span className="ag-spin" /></span>}</span>
              <span className="ag-meta"><b>{g.name}</b><i>{g.providerName}</i></span>
            </button>
            {status.wallet && <button type="button" className="ag-btn" style={{ width: '100%', marginTop: 4 }} onClick={() => play(g, true)} disabled={opening === g.hash}>{t('Luaj me kredi')} ({cur === 'EUR' ? '€' : 'L'})</button>}
          </article>
        ))}
        {state === 'loading' && Array.from({ length: games.length ? 6 : 18 }, (_, i) => <div key={`s${i}`} className="ag-skel" />)}
      </div>
      {state === 'ready' && !games.length && <div className="ag-empty">{t('Asnjë lojë nuk u gjet.')}</div>}
      {state === 'ready' && data && games.length < data.total && <div className="ag-more"><button type="button" className="ag-btn" onClick={() => load(page + 1, false)}>{t('Shfaq më shumë')}</button><span>{games.length} / {data.total}</span></div>}
      {frame && <AgGameFrame url={frame.url} name={frame.name} balance={frame.real ? (cur === 'EUR' ? `€ ${money(balanceEur)}` : `L ${money(balance)}`) : t('Demo')} onSetBalance={frame.real ? onSetBalance : undefined} onClose={() => setFrame(null)} onRetry={() => setFrame(null)} />}
    </div>
  );
};

export default SoftAggDemo;
