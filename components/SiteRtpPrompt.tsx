import React, { useEffect, useState } from 'react';
import * as api from '../services/api';

// A normal admin is asked once for the RTP of his casino. After "Ruaj" it is locked; only the super admin can open it again.
const SiteRtpPrompt: React.FC = () => {
  const [st, setSt] = useState<api.MyCasinoRtp | null>(null);
  const [v, setV] = useState(''); const [sure, setSure] = useState(false); const [later, setLater] = useState(false);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  useEffect(() => { api.adminMyCasinoRtp().then(setSt).catch(() => {}); }, []);
  if (!st || (!st.needed && st.rtp == null)) return null;
  if (!st.needed) return <div className="mx-2 sm:mx-4 mt-3 px-3 py-2 rounded bg-brand-panel border border-[#444] text-xs text-gray-300">RTP e kazinosë sate: <b className="text-brand-yellow">{+((st.rtp ?? 0) * 100).toFixed(2)}%</b> · e mbyllur, mund ta rihapë vetëm super admini</div>;
  if (later) return <div className="mx-2 sm:mx-4 mt-3 px-3 py-2 rounded bg-brand-panel border border-brand-yellow/60 text-sm flex flex-wrap items-center justify-between gap-2"><span>RTP e kazinosë sate nuk është vendosur ende.</span><button className="px-3 py-1.5 rounded bg-brand-yellow text-black text-xs font-bold" onClick={() => setLater(false)}>Vendose tani</button></div>;
  const n = Number(v.replace(',', '.')); const ok = v.trim() !== '' && n >= 1 && n <= 100;
  const save = async () => {
    if (!ok || busy) return; setBusy(true); setErr('');
    try { setSt(await api.adminSetMyCasinoRtp(n)); } catch (e: any) { setErr(e?.message || 'Nuk u ruajt. Provo përsëri.'); setSure(false); api.adminMyCasinoRtp().then(setSt).catch(() => {}); } finally { setBusy(false); }
  };
  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="site-rtp-title">
      <form className="w-full max-w-md bg-brand-panel border border-brand-yellow/50 rounded-lg p-5" onSubmit={(e) => { e.preventDefault(); if (sure) void save(); else if (ok) setSure(true); }}>
        <h2 id="site-rtp-title" className="text-lg font-bold text-white mb-2">Sa % u kthehet lojtarëve të tu në kazino?</h2>
        <p className="text-sm text-gray-300 mb-4">Kjo është RTP-ja e lojërave për të gjithë lojtarët e tu. Me 30%, nga çdo 100 L të luajtura kthehen mesatarisht 30 L si fitime.</p>
        <label className="flex items-center gap-2 mb-2"><span className="sr-only">RTP në përqind</span>
          <input autoFocus inputMode="decimal" value={v} disabled={sure} onChange={(e) => setV(e.target.value.replace(/[^\d.,]/g, ''))} placeholder="p.sh. 30" className="w-32 bg-black/40 border border-[#555] rounded px-3 py-2 text-xl text-right text-white disabled:opacity-60" /><span className="text-xl text-white">%</span></label>
        <p className="text-xs text-gray-400 mb-4">{v && !ok ? <span className="text-red-400">Shkruaj një numër nga 1 deri në 100.</span> : 'Vendoset vetëm një herë. Pastaj mund ta rihapë vetëm super admini.'}</p>
        {sure && <p className="text-sm text-brand-yellow mb-3">Do të ruhet {n}% dhe nuk e ndryshon dot më vetë. Je i sigurt?</p>}
        {err && <p className="text-sm text-red-400 mb-3" role="alert">{err}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="px-4 py-2 rounded border border-[#555] text-sm text-gray-200" onClick={() => (sure ? setSure(false) : setLater(true))}>{sure ? 'Ndryshoje' : 'Më vonë'}</button>
          <button type="submit" disabled={!ok || busy} className="px-4 py-2 rounded bg-brand-yellow text-black text-sm font-bold disabled:opacity-40">{sure ? `Po, ruaj ${n}%` : 'Ruaj'}</button>
        </div>
      </form>
    </div>
  );
};
export default SiteRtpPrompt;
