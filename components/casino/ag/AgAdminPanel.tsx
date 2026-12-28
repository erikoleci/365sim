import React, { useCallback, useEffect, useState } from 'react';
import * as ag from '../../../services/agCasino';
import { useI18n, getLocale } from '../../../i18n';

const money = (n: number) => Number(n || 0).toLocaleString(getLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const when = (n: number) => new Date(n).toLocaleString(getLocale());
const btn = 'px-3 py-1.5 rounded text-xs border border-[#444] bg-black/30 hover:border-brand-yellow/60 disabled:opacity-40';

// Super admin: state of the AG GAME integration, what is still missing, the catalogue, who may see it, and the money log.
const AgAdminPanel: React.FC = () => {
  const { t } = useI18n();
  const [st, setSt] = useState<ag.AgAdminStatus | null>(null);
  const [msg, setMsg] = useState(''); const [busy, setBusy] = useState('');
  const [probe, setProbe] = useState({ endpoint: 'providers', body: '{}', answer: '' });
  const [tx, setTx] = useState<ag.AgAdminTx[] | null>(null);
  const [log, setLog] = useState<ag.AgLogRow[] | null>(null);
  const [rec, setRec] = useState<ag.AgReconcile | null>(null);
  const load = useCallback(() => { ag.agAdminStatus().then(setSt).catch((e) => setMsg(e?.message || 'Error')); }, []);
  useEffect(load, [load]);
  const run = async (key: string, fn: () => Promise<void>) => { setBusy(key); setMsg(''); try { await fn(); } catch (e: any) { setMsg(`${e?.message || 'Error'}${e?.body?.agCode ? ` (${e.body.agCode})` : ''}`); } finally { setBusy(''); } };
  if (!st) return <div className="bg-brand-panel border border-[#444] rounded p-4 text-xs">{msg || '…'}</div>;

  const setMode = (mode: ag.AgMode) => {
    if (mode === st.access) return;
    if (mode === 'all' && !window.confirm(t('Lojërat e AG do t\'u hapen TË GJITHË lojtarëve. E ke autorizimin me shkrim të studiove?'))) return;
    void run('mode', async () => { const r = await ag.agAdminAccess(mode); setSt({ ...st, access: r.access }); });
  };
  const missing: [string, string[]][] = [[t('Për lidhjen me AG'), st.missing], [t('Për katalogun'), st.missingCatalog], [t('Për hapjen e lojërave'), st.missingLaunch]];

  return (
    <div className="bg-brand-panel border border-[#444] rounded p-4 space-y-4 text-xs">
      <div className="flex justify-between items-start gap-3">
        <div><div className="text-sm font-bold">AG GAME</div><div className="text-brand-textMuted">{st.canLaunch ? t('Gati për lojë') : t('Jo aktive')} · {st.environment === 'production' ? t('prodhim') : t('testim')}</div></div>
        <button className={btn} onClick={load} aria-label={t('Rifresko')}>↻</button>
      </div>
      {msg && <div className="text-red-400" role="alert">{msg}</div>}

      {missing.some(([, l]) => l.length) && <div className="rounded border border-brand-yellow/40 p-3 space-y-2">
        <div className="font-bold">{t('Çfarë mungon')}</div>
        {missing.filter(([, l]) => l.length).map(([label, l]) => <div key={label}><div className="text-brand-textMuted">{label}</div>{l.map((x) => <code key={x} className="block break-all">{x}</code>)}</div>)}
      </div>}

      <div>
        <div className="font-bold mb-1">{t('Kush i sheh lojërat e AG')}</div>
        <div className="flex flex-wrap gap-2">{([['off', t('Askush')], ['super', t('Vetëm unë')], ['all', t('Të gjithë')]] as [ag.AgMode, string][]).map(([m, label]) => (
          <button key={m} disabled={!!busy} onClick={() => setMode(m)} className={`px-3 py-1.5 rounded border ${st.access === m ? 'bg-brand-yellow text-black border-brand-yellow font-bold' : 'border-[#444] bg-black/30'}`}>{label}</button>))}</div>
        {st.access === 'all' && st.casinoAccess !== 'all' && <div className="text-brand-textMuted mt-1">{t('Kazinoja vetë nuk është e hapur për të gjithë, ndaj lojtarët ende nuk i shohin.')}</div>}
      </div>

      <div>
        <div className="font-bold mb-1">{t('Katalogu')}</div>
        <div className="text-brand-textMuted mb-2">{st.games ? t('{g} lojëra, {v} ofrues, marrë më {d}', { g: st.games, v: st.vendors, d: when(st.syncedAt || 0) }) : t('Ende nuk është marrë nga API-ja. Lista publike ({d}): {g} emra, {v} ofrues.', { d: st.publicCatalog.date, g: st.publicCatalog.games, v: st.publicCatalog.providers })}</div>
        <button className={btn} disabled={!st.canSync || !!busy} onClick={() => run('sync', async () => { const r = await ag.agAdminSync(); setMsg(''); load(); window.alert(t('U morën {n} lojëra.', { n: r.games })); })}>{busy === 'sync' ? '…' : t('Merr katalogun nga AG')}</button>
      </div>

      <details>
        <summary className="font-bold cursor-pointer">{t('Kodet e monedhave për AG_CONTRACT')}</summary>
        <div className="text-brand-textMuted my-2">{t('Nga lista publike e AG ({n} vende). Kodin e saktë e konfirmon AG.', { n: st.coverage.total })}</div>
        {(['ALL', 'EUR'] as const).map((c) => <div key={c} className="mb-1"><b>{c === 'EUR' ? '€' : 'L'}</b> {st.coverage[c].map((x) => `${x.country} ${x.code}`).join(' · ')}</div>)}
        {st.unlistedCurrencies.length > 0 && <div className="text-red-400">{t('Jashtë listës së AG: {c}', { c: st.unlistedCurrencies.join(', ') })}</div>}
      </details>

      <details>
        <summary className="font-bold cursor-pointer">{t('Shiko përgjigjen e vërtetë të AG')}</summary>
        <div className="text-brand-textMuted my-2">{t('Vetëm lexim. Përdore për të plotësuar AG_CONTRACT me emrat e saktë të fushave.')}</div>
        <div className="flex flex-wrap gap-2 mb-2">
          <select value={probe.endpoint} onChange={(e) => setProbe({ ...probe, endpoint: e.target.value })} className="bg-black/40 border border-[#444] rounded px-2 py-1.5">{['providers', 'categories', 'games'].map((x) => <option key={x}>{x}</option>)}</select>
          <input value={probe.body} onChange={(e) => setProbe({ ...probe, body: e.target.value })} aria-label="JSON" className="flex-1 min-w-[160px] bg-black/40 border border-[#444] rounded px-2 py-1.5 font-mono" />
          <button className={btn} disabled={!st.ready || !!busy} onClick={() => run('probe', async () => { let b; try { b = JSON.parse(probe.body); } catch { throw new Error(t('JSON i pavlefshëm')); } const r = await ag.agAdminProbe(probe.endpoint, b); setProbe((p) => ({ ...p, answer: r.answer })); })}>{t('Dërgo')}</button>
        </div>
        {probe.answer && <pre className="max-h-72 overflow-auto bg-black/40 rounded p-2 whitespace-pre-wrap break-all">{probe.answer}</pre>}
      </details>

      <div>
        <div className="font-bold mb-1">{t('Lëvizjet e krediteve')}</div>
        {st.totals.map((x) => <div key={x.currency} className="text-brand-textMuted">{x.currency === 'EUR' ? '€' : 'L'}: {t('{a} të kryera, {r} të refuzuara, luajtur {d}, paguar {c}', { a: x.applied, r: x.rejected, d: money(x.debit), c: money(x.credit) })}</div>)}
        <div className="flex flex-wrap gap-2 mt-2">
          <button className={btn} disabled={!!busy} onClick={() => run('tx', async () => setTx((await ag.agAdminTransactions()).rows))}>{t('Transaksionet')}</button>
          <button className={btn} disabled={!!busy} onClick={() => run('log', async () => setLog((await ag.agAdminLog()).rows))}>{t('Thirrjet e AG')}</button>
          <button className={btn} disabled={!st.ready || !!busy} onClick={() => run('rec', async () => setRec(await ag.agAdminReconcile()))}>{busy === 'rec' ? '…' : t('Krahaso 24 orët e fundit me AG')}</button>
        </div>
        {rec && <div className="mt-2">{rec.differences ? <span className="text-red-400">{t('{n} raunde nuk përputhen', { n: rec.differences })}</span> : <span className="text-green-400">{t('Gjithçka përputhet')}</span>} · AG {rec.agRecords} · 365sim {rec.siteRounds}{!rec.complete && ` · ${t('lista e AG nuk u lexua e plotë')}`}
          {rec.rows.map((r) => <div key={r.roundId} className="text-brand-textMuted break-all">{r.roundId}: AG {r.ag ? `${money(r.ag.bet)} / ${money(r.ag.win)}` : '–'} · 365sim {r.site ? `${money(r.site.bet)} / ${money(r.site.win)}` : '–'}</div>)}</div>}
        {tx && (tx.length === 0 ? <div className="mt-2 text-brand-textMuted">{t('Ende asnjë transaksion.')}</div> : (
          <div className="overflow-x-auto mt-2"><table className="w-full whitespace-nowrap">
            <thead><tr className="text-left text-brand-textMuted"><th>{t('Koha')}</th><th>{t('Lojtari')}</th><th>{t('Loja')}</th><th>{t('Lloji')}</th><th className="text-right">−</th><th className="text-right">+</th><th className="text-right">{t('Balanca')}</th><th>ID</th></tr></thead>
            <tbody>{tx.map((r) => <tr key={r.id} className="border-t border-[#333]"><td className="py-1 pr-2">{when(r.created_at)}</td><td className="pr-2">{r.username}</td><td className="pr-2">{r.game}</td><td className={`pr-2 ${r.status === 'REJECTED' ? 'text-red-400' : ''}`}>{r.action}{r.reject_reason ? ` · ${r.reject_reason}` : ''}</td><td className="text-right pr-2">{money(r.debit)}</td><td className="text-right pr-2">{money(r.credit)}</td><td className="text-right pr-2">{money(r.balance_after)} {r.currency === 'EUR' ? '€' : 'L'}</td><td className="font-mono">{r.transaction_id}</td></tr>)}</tbody>
          </table></div>))}
        {log && (log.length === 0 ? <div className="mt-2 text-brand-textMuted">{t('Ende asnjë thirrje.')}</div> : (
          <div className="overflow-x-auto mt-2"><table className="w-full whitespace-nowrap">
            <thead><tr className="text-left text-brand-textMuted"><th>{t('Koha')}</th><th>{t('Lloji')}</th><th>{t('Kodi')}</th><th>ms</th><th>trace</th></tr></thead>
            <tbody>{log.map((r) => <tr key={r.id} className="border-t border-[#333]"><td className="py-1 pr-2">{when(r.created_at)}</td><td className="pr-2">{r.endpoint}</td><td className={`pr-2 ${r.code === 'C10000' ? 'text-green-400' : 'text-red-400'}`}>{r.code}{r.detail ? ` · ${r.detail}` : ''}</td><td className="pr-2">{r.duration_ms}</td><td className="font-mono">{r.trace_id}</td></tr>)}</tbody>
          </table></div>))}
      </div>
    </div>
  );
};
export default AgAdminPanel;
