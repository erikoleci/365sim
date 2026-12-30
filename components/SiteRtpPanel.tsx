import React, { useEffect, useState } from 'react';
import * as api from '../services/api';

// Super admin: the RTP every admin chose for his own players, and the button that lets him choose once more.
const SiteRtpPanel: React.FC = () => {
  const [list, setList] = useState<api.SiteRtp[] | null>(null); const [busy, setBusy] = useState(''); const [err, setErr] = useState('');
  useEffect(() => { api.adminSiteRtps().then((r) => setList(r.admins)).catch((e) => setErr(e?.message || 'Error')); }, []);
  const reopen = async (a: api.SiteRtp) => {
    if (busy || !window.confirm(`T'i rihapet RTP-ja adminit ${a.username}?\n\nAi do të pyetet përsëri dhe mund ta vendosë edhe një herë. Deri atëherë vlen ajo e tanishmja.`)) return;
    setBusy(a.id); setErr('');
    try { setList((await api.adminReopenSiteRtp(a.id)).admins); } catch (e: any) { setErr(e?.message || 'Error'); } finally { setBusy(''); }
  };
  return (
    <div className="bg-brand-panel border border-[#444] rounded p-4">
      <div className="text-sm font-bold mb-1">RTP e çdo admini</div>
      <div className="text-[11px] text-brand-textMuted mb-3">Çdo admin e vendos vetë një herë për lojtarët e tij, pastaj mbyllet. Kjo vlen mbi RTP-në te "Game maths" për ata lojtarë. Kush nuk e ka vendosur, luan me tënden.</div>
      {err && <div className="text-red-400 text-xs mb-2">{err}</div>}
      {list && list.length === 0 && <div className="text-xs text-brand-textMuted">Nuk ka adminë ende.</div>}
      {list && list.length > 0 && <ul className="divide-y divide-[#333] text-sm">{list.map((a) => (
        <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <span className="min-w-0"><b>{a.username}</b> <span className="text-xs text-brand-textMuted">{a.name}</span></span>
          <span className="flex items-center gap-3">
            <span className="text-right">{a.rtp == null ? <span className="text-xs text-brand-textMuted">Pa vendosur</span> : <><b className="text-brand-yellow">{+(a.rtp * 100).toFixed(2)}%</b><span className="text-xs text-brand-textMuted"> · {a.open ? 'e hapur, pret zgjedhjen e re' : `e mbyllur${a.at ? `, ${new Date(a.at).toLocaleDateString('sq-AL')}` : ''}`}</span></>}</span>
            {a.rtp != null && !a.open && <button disabled={busy === a.id} onClick={() => reopen(a)} className="px-3 py-1.5 rounded bg-black/30 border border-brand-yellow/60 text-brand-yellow text-xs font-bold disabled:opacity-40">Rihap</button>}
          </span>
        </li>))}</ul>}
    </div>
  );
};
export default SiteRtpPanel;
