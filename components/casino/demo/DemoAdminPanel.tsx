import React, { useEffect, useState } from 'react';
import { demoAdmin, demoAdminAccess, type DemoMode } from '../../../services/demoSlots';
import { useI18n } from '../../../i18n';

// Super admin: who sees the free demo slots.
const DemoAdminPanel: React.FC = () => {
  const { t } = useI18n();
  const [st, setSt] = useState<{ access: DemoMode; casinoAccess: DemoMode; games: number } | null>(null);
  const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => { demoAdmin().then(setSt).catch((e) => setMsg(e?.message || 'Error')); }, []);
  const setMode = async (mode: DemoMode) => {
    if (!st || mode === st.access) return;
    setBusy(true); setMsg('');
    try { const r = await demoAdminAccess(mode); setSt({ ...st, access: r.access }); } catch (e: any) { setMsg(e?.message || 'Error'); } finally { setBusy(false); }
  };
  return (
    <div className="bg-brand-panel border border-[#444] rounded p-4 space-y-3 text-xs">
      <div><div className="text-sm font-bold">{t('Demo falas')}</div><div className="text-brand-textMuted">{st ? t('{n} lojëra', { n: st.games }) : '…'} · {t('Pa lidhje me kreditet e lojtarëve')}</div></div>
      {msg && <div className="text-red-400" role="alert">{msg}</div>}
      {st && <div>
        <div className="font-bold mb-1">{t('Kush i sheh demot')}</div>
        <div className="flex flex-wrap gap-2">{([['off', t('Askush')], ['super', t('Vetëm unë')], ['all', t('Të gjithë')]] as [DemoMode, string][]).map(([m, label]) => (
          <button key={m} disabled={busy} aria-pressed={st.access === m} onClick={() => setMode(m)} className={`px-3 py-1.5 rounded border ${st.access === m ? 'bg-brand-yellow text-black border-brand-yellow font-bold' : 'border-[#444] bg-black/30'}`}>{label}</button>))}</div>
        {st.access === 'all' && st.casinoAccess !== 'all' && <div className="text-brand-textMuted mt-1">{t('Kazinoja vetë nuk është e hapur për të gjithë, ndaj lojtarët ende nuk i shohin.')}</div>}
      </div>}
    </div>
  );
};
export default DemoAdminPanel;
