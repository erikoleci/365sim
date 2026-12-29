import React, { useCallback, useEffect, useState } from 'react';
import * as hz from '../../../services/hzuraCasino';
import type { AgMode } from '../../../services/agCasino';
import { getLocale } from '../../../i18n';

const money = (n: number) => Number(n || 0).toLocaleString(getLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const when = (n: number) => new Date(n).toLocaleString(getLocale());
const btn = 'px-3 py-1.5 rounded text-xs border border-[#444] bg-black/30 hover:border-brand-yellow/60 disabled:opacity-40';
const MODES: [AgMode, string][] = [['off', 'Askush'], ['super', 'Vetëm unë'], ['all', 'Të gjithë']];

// Super admin: state of the HZURA GAME integration, what is still missing, the catalogue, who may see it, and the money log.
const HzuraAdminPanel: React.FC = () => {
  const [st, setSt] = useState<hz.HzuraAdminStatus | null>(null);
  const [msg, setMsg] = useState(''); const [busy, setBusy] = useState('');
  const [tx, setTx] = useState<hz.HzuraAdminTx[] | null>(null);
  const load = useCallback(() => { hz.hzuraAdminStatus().then(setSt).catch((e) => setMsg(e?.message || 'Error')); }, []);
  useEffect(load, [load]);
  const run = async (key: string, fn: () => Promise<void>) => { setBusy(key); setMsg(''); try { await fn(); } catch (e: any) { setMsg(e?.message || 'Error'); } finally { setBusy(''); } };
  if (!st) return <div className="bg-brand-panel border border-[#444] rounded p-4 text-xs">{msg || '…'}</div>;

  const setMode = (mode: AgMode) => {
    if (mode === st.access) return;
    if (mode === 'all' && !window.confirm('Lojërat e HZURA do t\'u hapen TË GJITHË lojtarëve. Vazhdoj?')) return;
    void run('mode', async () => { const r = await hz.hzuraAdminAccess(mode); setSt({ ...st, access: r.access }); });
  };
  const missing = [...st.missing, ...st.missingLaunch];

  return (
    <div className="bg-brand-panel border border-[#444] rounded p-4 space-y-4 text-xs">
      <div className="flex justify-between items-start gap-3">
        <div><div className="text-sm font-bold">HZURA GAME</div><div className="text-brand-textMuted">{st.canLaunch ? 'Gati për lojë' : 'Jo aktive'} · {st.baseUrl}</div></div>
        <button className={btn} onClick={load} aria-label="Rifresko">↻</button>
      </div>
      {msg && <div className="text-red-400" role="alert">{msg}</div>}
      {!!missing.length && <div className="rounded border border-brand-yellow/40 p-3 space-y-1">
        <div className="font-bold">Çfarë mungon</div>
        {missing.map((x) => <code key={x} className="block break-all">{x}</code>)}
      </div>}

      <div><div className="font-bold mb-1">Kush i sheh lojërat e HZURA</div>
        <div className="flex gap-2 flex-wrap">{MODES.map(([m, label]) => <button key={m} className={`${btn} ${st.access === m ? 'bg-brand-yellow text-black font-bold' : ''}`} disabled={busy === 'mode'} onClick={() => setMode(m)}>{label}</button>)}</div>
      </div>

      <div><div className="font-bold mb-1">Katalogu</div>
        <div className="text-brand-textMuted mb-2">{st.syncedAt ? `${st.games} lojëra, ${st.vendors} ofrues, marrë më ${when(st.syncedAt)}` : 'Ende nuk është marrë nga API-ja.'}</div>
        <button className={btn} disabled={!st.canSync || busy === 'sync'} onClick={() => run('sync', async () => { const r = await hz.hzuraAdminSync(); setMsg(''); load(); window.alert(`${r.games} lojëra, ${r.vendors} ofrues`); })}>{busy === 'sync' ? '…' : 'Merr katalogun nga HZURA'}</button>
      </div>

      <div><div className="font-bold mb-1">Lëvizjet e krediteve</div>
        <div className="text-brand-textMuted mb-2">Bastet {money(st.totals.debit)} € · Fitimet {money(st.totals.credit)} € · {st.totals.applied} të aplikuara, {st.totals.rejected} të refuzuara</div>
        <button className={btn} onClick={() => run('tx', async () => setTx((await hz.hzuraAdminTransactions()).rows))}>Transaksionet</button>
        {tx && <div className="mt-2 space-y-1 max-h-72 overflow-auto">{tx.length === 0 ? <div className="text-brand-textMuted">Asnjë ende.</div> : tx.map((r) => (
          <div key={r.id} className="flex justify-between gap-2 border-b border-[#333] py-1"><span className="break-all">{when(r.created_at)} · {r.username} · {r.game || '-'} · {r.action}{r.status === 'REJECTED' ? ` · ${r.reject_reason}` : ''}</span><span className="tabular-nums whitespace-nowrap">{r.debit > 0 ? `-${money(r.debit)}` : ''}{r.credit > 0 ? `+${money(r.credit)}` : ''} €</span></div>))}</div>}
      </div>
    </div>
  );
};
export default HzuraAdminPanel;
