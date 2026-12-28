import React, { useCallback, useEffect, useState } from 'react';
import './ag/ag.css';
import * as soft from '../../services/softaggCasino';
import { useI18n } from '../../i18n';
import GameCover from './ag/GameCover';
import AgGameFrame from './ag/AgGameFrame';

// SoftAggregator preview for the super admin: the catalogue and free play only, so the games can be compared with ours.
// No balance is read or changed here and no real-money launch exists on the server.
const SoftAggDemo: React.FC<{ status: soft.SoftStatus }> = ({ status }) => {
  const { t } = useI18n();
  const [q, setQ] = useState('');
  const [provider, setProvider] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<soft.SoftPage | null>(null);
  const [games, setGames] = useState<soft.SoftGame[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');
  const [opening, setOpening] = useState('');
  const [frame, setFrame] = useState<{ url: string; name: string } | null>(null);

  const load = useCallback((p: number, reset: boolean) => {
    setState('loading'); setError('');
    soft.softGames({ q: q.trim(), provider, page: p }).then((d) => {
      setData(d); setPage(p); setGames((prev) => (reset ? d.games : [...prev, ...d.games])); setState('ready');
    }).catch((e) => { setError(e instanceof Error ? e.message : t('Lojërat nuk u ngarkuan.')); setState('error'); });
  }, [q, provider, t]);

  useEffect(() => { if (!status.ready) return undefined; const id = window.setTimeout(() => load(1, true), 250); return () => window.clearTimeout(id); }, [q, provider, status.ready, load]);

  const play = (g: soft.SoftGame) => {
    setOpening(g.hash); setError('');
    soft.softDemo(g.hash, window.innerWidth < 700 ? 'mobile' : 'desktop')
      .then((r) => setFrame({ url: r.url, name: r.name }))
      .catch((e) => setError(e instanceof Error ? e.message : t('Loja nuk u hap.')))
      .finally(() => setOpening(''));
  };

  if (!status.ready) {
    return <div className="ag-empty"><p>{t('SoftAggregator nuk është vendosur ende në server. Mungon:')} {status.missing.join(', ')}</p></div>;
  }
  return (
    <div className="ag-root">
      <div className="ag-note"><b>{t('Prototip, vetëm për ty (demo falas)')}</b> {t('Lojërat hapen pa para dhe pa prekur balancën. Lojtarët nuk e shohin këtë seksion.')}</div>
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
            <button type="button" className="ag-card-main" onClick={() => play(g)} disabled={opening === g.hash} aria-label={`${g.name}, ${g.providerName}`}>
              <span className="ag-media"><GameCover name={g.name} image={g.image} vendor={g.provider} />{opening === g.hash && <span className="ag-over ag-over-on"><span className="ag-spin" /></span>}</span>
              <span className="ag-meta"><b>{g.name}</b><i>{g.providerName}</i></span>
            </button>
          </article>
        ))}
        {state === 'loading' && Array.from({ length: games.length ? 6 : 18 }, (_, i) => <div key={`s${i}`} className="ag-skel" />)}
      </div>
      {state === 'ready' && !games.length && <div className="ag-empty">{t('Asnjë lojë nuk u gjet.')}</div>}
      {state === 'ready' && data && games.length < data.total && <div className="ag-more"><button type="button" className="ag-btn" onClick={() => load(page + 1, false)}>{t('Shfaq më shumë')}</button><span>{games.length} / {data.total}</span></div>}
      {frame && <AgGameFrame url={frame.url} name={frame.name} balance={t('Demo')} onClose={() => setFrame(null)} onRetry={() => setFrame(null)} />}
    </div>
  );
};

export default SoftAggDemo;
