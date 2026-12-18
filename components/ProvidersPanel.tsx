import React, { useCallback, useEffect, useState } from 'react';
import * as api from '../services/api';

/**
 * Admin tab "Ofruesit": the two extra providers.
 *  - 1xBet: fills corner / yellow-card odds LondonPro365 lacks, only for opened pre-match games (billed per request).
 *  - 365Scores: verification / data-recovery only (never settles a ticket).
 */
const ago = (ms?: number | null) => {
  if (!ms) return '—';
  const s = Math.round((Date.now() - Number(ms)) / 1000);
  if (s < 60) return s + ' s më parë';
  if (s < 3600) return Math.round(s / 60) + ' min më parë';
  return new Date(Number(ms)).toLocaleString('sq-AL', { timeZone: 'Europe/Tirane', hour12: false });
};
const HEALTH: Record<string, string> = { ok: 'text-green-400', degraded: 'text-brand-yellow', down: 'text-red-400', disabled: 'text-brand-textMuted', unconfigured: 'text-brand-textMuted', starting: 'text-brand-textMuted' };
const Box: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <div className="border border-brand-divider rounded p-3 bg-brand-bg space-y-2">
    <div className="text-sm font-bold text-white">{title}</div>
    {children}
  </div>
);
const Stat: React.FC<{ label: string; value: React.ReactNode }> = ({ label, value }) => (
  <div className="text-xs"><span className="text-brand-textMuted">{label}: </span><span className="text-brand-text">{value}</span></div>
);
const Btn: React.FC<{ onClick: () => void; busy?: boolean; children: React.ReactNode; tone?: 'main' | 'plain' }> = ({ onClick, busy, children, tone = 'plain' }) => (
  <button onClick={onClick} disabled={busy}
    className={`${tone === 'main' ? 'bg-brand-yellow text-black' : 'border border-brand-divider text-brand-text'} font-bold px-3 min-h-[40px] rounded text-sm disabled:opacity-50`}>
    {children}
  </button>
);

const ProvidersPanel: React.FC = () => {
  const [xb, setXb] = useState<Record<string, any> | null>(null);
  const [tp, setTp] = useState<Record<string, any> | null>(null);
  const [tpToken, setTpToken] = useState('');
  const [sc, setSc] = useState<api.Scores365Status | null>(null);
  const [verify, setVerify] = useState<api.Scores365Verification[]>([]);
  const [endpoints, setEndpoints] = useState<api.Scores365Endpoint[]>([]);
  const [epKey, setEpKey] = useState('match.list');
  const [params, setParams] = useState<Record<string, string>>({});
  const [inspect, setInspect] = useState('');
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(() => {
    api.xbetStatus().then(setXb).catch((e) => setError(e?.message || 'Nuk u ngarkua'));
    api.tpStatus().then(setTp).catch(() => {});
    api.scores365Status().then(setSc).catch((e) => setError(e?.message || 'Nuk u ngarkua'));
    api.scores365Verify().then((r) => setVerify(r.matches)).catch(() => {});
  }, []);
  useEffect(() => {
    load();
    api.scores365Endpoints().then((r) => setEndpoints(r.endpoints)).catch(() => {});
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, [load]);

  const act = async (key: string, fn: () => Promise<any>, msg: (r: any) => string) => {
    setBusy(key); setError('');
    try { const r = await fn(); setNote(msg(r)); load(); }
    catch (e: any) { setError(e?.message || 'Dështoi'); }
    finally { setBusy(''); }
  };

  const ep = endpoints.find((e) => e.key === epKey);
  const runInspect = async () => {
    if (!ep) return;
    setBusy('inspect'); setError('');
    try {
      const r = await api.scores365Call(ep.group, ep.name, params);
      setInspect(JSON.stringify(r, null, 2).slice(0, 200000));
    } catch (e: any) { setInspect(''); setError(e?.message || 'Dështoi'); }
    finally { setBusy(''); }
  };

  return (
    <div className="space-y-4">
      {error && <div className="text-red-400 text-sm">{error}</div>}
      {note && <div className="text-xs text-brand-accent break-words">{note}</div>}

      <Box title="1-3plus.org — provideri i dytë (çdo treg që i mungon LondonPro365)">
        {!tp ? <div className="text-brand-textMuted text-sm">Loading...</div> : (<>
          <div className="text-xs text-brand-textMuted">
            Plotëson çdo treg që LondonPro365 nuk e ka (kornera, kartona, 1X2, gola, pjesët, rezultat i saktë, handikap...), për çdo ndeshje
            para fillimit që dikush e ka hapur. Merren vetëm tregjet që sistemi i shlyen vetë. Tregjet nga Bet365 merren gjithmonë;
            ato që 1-3plus i llogarit me modelin e vet merren vetëm kur "Tregjet e modelit" janë ndezur.
          </div>
          <Stat label="Gjendja" value={!tp.envEnabled ? 'fikur (THREEPLUS_FILL=0)' : tp.settingEnabled === false ? 'fikur nga admini' : tp.running ? 'aktiv' : 'ndalur'} />
          <Stat label="Hyrja automatike" value={!tp.autoLogin ? <span className="text-brand-textMuted">jo (shto THREEPLUS_USER dhe THREEPLUS_PASS në .env.local te serveri)</span> : tp.login?.lastError ? <span className="text-red-400">dështoi: {tp.login.lastError}</span> : `aktive${tp.login?.lastOkAt ? ' · hyrja e fundit ' + ago(tp.login.lastOkAt) : ''}`} />
          <Stat label="Sesioni (token)" value={!tp.hasToken ? <span className="text-red-400">mungon</span> : tp.tokenExpired ? <span className="text-red-400">ka skaduar — vendos një të ri</span> : `në rregull${tp.tokenExpiresAt ? ' · skadon ' + new Date(tp.tokenExpiresAt).toLocaleString('sq-AL', { timeZone: 'Europe/Tirane', hour12: false }) : ''}`} />
          <Stat label="Cikli i fundit" value={tp.lastCycle ? `${ago(tp.lastCycle.at)} · nevojë ${tp.lastCycle.needed} · u plotësuan ${tp.lastCycle.filled} · tregje ${tp.lastCycle.marketsAdded} · s'u gjetën ${tp.lastCycle.notFound}` : '—'} />
          {tp.lastNotFound?.matches?.length ? (
            <details className="text-xs text-brand-textMuted">
              <summary className="cursor-pointer">S'u gjetën te 1-3plus ({tp.lastNotFound.matches.length} të fundit · lista e tyre: {tp.lastNotFound.listSize} ndeshje{tp.lastNotFound.listComplete ? '' : ', e paplotë'})</summary>
              <ul className="mt-1 space-y-0.5">
                {tp.lastNotFound.matches.map((m: any, i: number) => (
                  <li key={i}>{new Date(m.start).toLocaleString('sq-AL', { timeZone: 'Europe/Tirane', hour12: false, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} · {m.home} – {m.away} · {String(m.league || '').replace(/^l365_/, '').replace('__', ' / ').replace(/_/g, ' ')}</li>
                ))}
              </ul>
            </details>
          ) : null}
          <Stat label="Tregjet e modelit" value={!tp.modelMarketsEnv ? 'fikur (THREEPLUS_MODEL_MARKETS=0)' : tp.modelMarkets ? 'ndezur' : 'fikur (vetëm Bet365)'} />
          <Stat label="Kërkesa" value={`${tp.requests?.total ?? 0} (dështime ${tp.requests?.failures ?? 0})`} />
          {tp.lastError && <Stat label="Gabimi i fundit" value={<span className="text-red-400">{tp.lastError.message}</span>} />}
          <div className="flex flex-wrap gap-2 items-center">
            <input type="password" autoComplete="off" placeholder="Ngjit token-in e 1-3plus (cookie 'token')" value={tpToken} onChange={(e) => setTpToken(e.target.value)}
              className="bg-brand-bg text-brand-text border border-brand-divider rounded px-2 min-h-[40px] text-sm flex-1 min-w-[200px]" />
            <Btn busy={busy === 'tptok'} onClick={() => act('tptok', async () => { const r = await api.tpSetToken(tpToken); setTpToken(''); return r; }, (r) => r.saved ? 'Token-i u ruajt' + (r.expiresAt ? ', skadon ' + new Date(r.expiresAt).toLocaleString('sq-AL', { timeZone: 'Europe/Tirane', hour12: false }) : '') : 'Token-i u fshi')}>Ruaj token-in</Btn>
          </div>
          <div className="flex flex-wrap gap-2">
            <Btn tone="main" busy={busy === 'tprun'} onClick={() => act('tprun', () => api.tpRun(), (r) => r.error ? 'Dështoi: ' + r.error.message : r.skipped ? 'U anashkalua: ' + r.skipped : `Nevojë ${r.needed ?? 0}, u plotësuan ${r.filled ?? 0}`)}>Plotëso tani</Btn>
            {tp.autoLogin && <Btn busy={busy === 'tplogin'} onClick={() => act('tplogin', () => api.tpLogin(), (r) => r.ok ? 'Hyrja u krye' + (r.expiresAt ? ', skadon ' + new Date(r.expiresAt).toLocaleString('sq-AL', { timeZone: 'Europe/Tirane', hour12: false }) : '') : 'Hyrja dështoi: ' + r.error)}>Hyr tani</Btn>}
            <Btn busy={busy === 'tpen'} onClick={() => act('tpen', () => api.tpSetEnabled(tp.settingEnabled === false), (r) => r.enabled ? 'U ndez' : 'U fik')}>{tp.settingEnabled === false ? 'Ndize' : 'Fike'}</Btn>
            {tp.modelMarketsEnv !== false && <Btn busy={busy === 'tpmodel'} onClick={() => act('tpmodel', () => api.tpSetModel(!tp.modelMarkets), (r) => r.modelMarkets ? 'Tregjet e modelit u ndezën' : 'Vetëm Bet365 tani')}>{tp.modelMarkets ? 'Fik tregjet e modelit' : 'Ndiz tregjet e modelit'}</Btn>}
          </div>
        </>)}
      </Box>

      <Box title="1xBet — kuota kornerash dhe kartonash të verdhë (rezervë)">
        {!xb ? <div className="text-brand-textMuted text-sm">Loading...</div> : (<>
          <div className="text-xs text-brand-textMuted">
            Plotëson vetëm tregjet që LondonPro365 nuk i ka, vetëm për ndeshje para fillimit që dikush i ka hapur
            {xb.leagues?.length ? ' ose janë në XBET_LEAGUES' : ''}. Në live nuk bën kërkesa (këto tregje mbyllen në live). Paguhet për kërkesë.
          </div>
          <Stat label="Gjendja" value={!xb.configured ? 'pa token' : !xb.envEnabled ? 'fikur (XBET_ODDS_FILL=0)' : xb.settingEnabled === false ? 'fikur nga admini' : xb.running ? 'aktiv' : 'ndalur'} />
          <Stat label="Kërkesa sot" value={`${xb.requests?.usedToday ?? 0} / ${xb.requests?.dailyMax ?? '—'}`} />
          <Stat label="Ndeshje të hapura së fundi" value={xb.demandMatches} />
          <Stat label="Cikli i fundit" value={xb.lastCycle ? `${ago(xb.lastCycle.at)} · nevojë ${xb.lastCycle.needed} · u plotësuan ${xb.lastCycle.filled} · tregje ${xb.lastCycle.marketsAdded} · s'u gjetën ${xb.lastCycle.notFound}` : '—'} />
          <Stat label="Gjithsej" value={`${xb.totals?.matchesFilled ?? 0} ndeshje · ${xb.totals?.marketsAdded ?? 0} tregje · ${xb.totals?.oddsRequests ?? 0} kërkesa kuotash`} />
          {xb.requests?.lastError && <Stat label="Gabimi i fundit" value={<span className="text-red-400">{xb.requests.lastError.message}</span>} />}
          <div className="flex flex-wrap gap-2">
            <Btn tone="main" busy={busy === 'xrun'} onClick={() => act('xrun', () => api.xbetRun(), (r) => r.skipped ? 'U anashkalua: ' + r.skipped : `Nevojë ${r.needed ?? 0}, u plotësuan ${r.filled ?? 0}`)}>Plotëso tani</Btn>
            <Btn busy={busy === 'xen'} onClick={() => act('xen', () => api.xbetSetEnabled(xb.settingEnabled === false), (r) => r.enabled ? 'U ndez' : 'U fik')}>{xb.settingEnabled === false ? 'Ndize' : 'Fike'}</Btn>
          </div>
        </>)}
      </Box>

      <Box title="365Scores — verifikim (nuk shlyen asnjë biletë)">
        {!sc ? <div className="text-brand-textMuted text-sm">Loading...</div> : (<>
          <div className={`text-sm font-bold ${HEALTH[sc.health.level] || ''}`}>{sc.health.level.toUpperCase()} — {sc.health.message}</div>
          <Stat label="Sinkronizimi i fundit i suksesshëm" value={ago(sc.lastSuccessAt)} />
          <Stat label="Gabimi i fundit" value={sc.lastError ? <span className="text-red-400">{sc.lastError.message} ({ago(sc.lastErrorAt)})</span> : '—'} />
          <Stat label="Ndeshje live nga 365Scores" value={sc.liveMatchesRetrieved} />
          <Stat label="Ndeshje të lidhura me tonat" value={sc.matchesSynchronized ?? '—'} />
          <Stat label="Kërkesa" value={`${sc.requests.total} (sukses ${sc.requests.successes}, dështime ${sc.requests.failures}, riprovime ${sc.requests.retries}, mesatarja ${sc.requests.avgLatencyMs ?? '—'} ms)`} />
          <Stat label="Limiti" value={`sot ${sc.rateLimit.usedToday}/${sc.rateLimit.dailyMax} · minuta e fundit ${sc.rateLimit.inLastMinute}/${sc.rateLimit.maxPerMinute}${sc.rateLimit.breakerOpen ? ' · PAUZË' : ''}`} />
          <Stat label="Cache" value={`${sc.cache.entries} hyrje · hit ${sc.cache.hitRate ?? '—'}`} />
          <div className="flex flex-wrap gap-2">
            <Btn busy={busy === 'test'} onClick={() => act('test', api.scores365Test, (r) => r.ok ? `Lidhja OK (${r.durationMs} ms)` : `Lidhja dështoi: ${r.error}`)}>Testo lidhjen</Btn>
            <Btn tone="main" busy={busy === 'sync'} onClick={() => act('sync', api.scores365Sync, (r) => r.error ? 'Dështoi: ' + r.error.message : r.skipped ? 'U anashkalua: ' + r.skipped : `Lista ${r.listMatches}, lidhje të reja ${r.linksCreated}, detaje ${r.detailsFetched}`)}>Sinkronizo tani</Btn>
            <Btn busy={busy === 'live'} onClick={() => act('live', api.scores365RefreshLive, (r) => r.error ? 'Dështoi: ' + r.error.message : `Live: ${r.providerLive ?? 0}`)}>Rifresko live</Btn>
            <Btn busy={busy === 'en'} onClick={() => act('en', () => api.scores365SetEnabled(!sc.settingEnabled), (r) => r.enabled ? 'U ndez' : 'U fik')}>{sc.settingEnabled ? 'Fik sinkronizimin' : 'Ndiz sinkronizimin'}</Btn>
          </div>
        </>)}
      </Box>

      <Box title="Bileta të hapura — çfarë thotë 365Scores">
        {verify.length === 0 ? <div className="text-brand-textMuted text-xs">Asnjë ndeshje me bileta të hapura.</div> : verify.map((v) => (
          <div key={v.matchId} className="text-xs border-t border-brand-divider pt-1">
            <div className="text-white">{v.match} <span className="text-brand-textMuted">· {v.openLegs} bileta</span></div>
            <div className={v.actionable ? 'text-brand-yellow' : 'text-brand-textMuted'}>{v.verdict}: {v.message}{v.strength === 'weak' ? ' (e dobët)' : ''}</div>
            {v.link && <button className="text-brand-accent underline" disabled={busy === 'v' + v.matchId}
              onClick={() => act('v' + v.matchId, () => api.scores365VerifyNow(v.matchId), (r) => r.verification ? `${r.verification.verdict}: ${r.verification.message}` : 'S\'u verifikua')}>Verifiko tani</button>}
          </div>
        ))}
      </Box>

      <Box title="Inspekto përgjigjet e 365Scores">
        <select value={epKey} onChange={(e) => { setEpKey(e.target.value); setParams({}); }} className="bg-brand-bg text-brand-text border border-brand-divider rounded px-2 min-h-[40px] text-sm w-full">
          {endpoints.map((e) => <option key={e.key} value={e.key}>{e.path}{e.paramsVerified ? '' : ' (parametrat e paverifikuar)'}</option>)}
        </select>
        {ep && ep.params.filter((p) => !['langId', 'timezone'].includes(p.name)).map((p) => (
          <input key={p.name} placeholder={p.name + (p.required ? ' *' : '') + (p.type === 'date' ? ' (YYYY-MM-DD)' : '')} value={params[p.name] || ''}
            onChange={(e) => setParams({ ...params, [p.name]: e.target.value })}
            className="bg-brand-bg text-brand-text border border-brand-divider rounded px-2 min-h-[40px] text-sm w-full" />
        ))}
        <Btn busy={busy === 'inspect'} onClick={runInspect}>Dërgo (1 kërkesë me pagesë)</Btn>
        {inspect && <textarea readOnly value={inspect} className="w-full h-[50vh] bg-brand-bg text-brand-text text-xs font-mono border border-brand-divider rounded p-2" />}
      </Box>
    </div>
  );
};

export default ProvidersPanel;
