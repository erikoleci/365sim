import React, { useState } from 'react';
import * as api from '../services/api';
import { useI18n } from '../i18n';

/** Admin: "Rregullo vet" — one click checks the settled matches of the ticket against the final scores and puts right the wrong ones. */
const TicketRecheck: React.FC<{ betId: string; onDone?: () => void }> = ({ betId, onDone }) => {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [res, setRes] = useState<Awaited<ReturnType<typeof api.adminRecheckBet>> | null>(null);

  const run = async () => {
    setBusy(true); setError(false);
    try { const r = await api.adminRecheckBet(betId, true); setRes(r); if (r.applied && onDone) onDone(); } catch { setError(true); } finally { setBusy(false); }
  };

  return (
    <div className="w-full">
      <button onClick={run} disabled={busy} className="w-full px-3 py-2 rounded bg-[#222] text-brand-yellow text-xs font-bold uppercase disabled:opacity-50">
        {busy ? t('Duke kontrolluar...') : t('Rregullo vet')}
      </button>
      {error && <div className="text-xs text-red-400 mt-2">{t('Kontrolli deshtoi.')}</div>}
      {res && (
        <div className="mt-2 space-y-2">
          {res.mismatches.length === 0 && <div className="text-xs text-brand-textMuted">{t('Asgjë për t’u rregulluar: kembët e mbyllura përputhen me rezultatet finale.')}</div>}
          {res.mismatches.map((m) => (
            <div key={m.legId} className="bg-[#161616] border border-[#333] rounded p-2 text-xs">
              <div className="font-bold">{m.match} · {m.final}</div>
              <div className="text-brand-textMuted">{m.market}: {m.selection}</div>
              <div className="mt-1">{m.current} → {m.shouldBe}</div>
            </div>
          ))}
          {res.applied && <div className="text-xs text-green-400">{t('U rregullua.')} {res.from} → {res.to}. {t('Mbylle dhe hap biletën përsëri.')}</div>}
          {res.blocked && <div className="text-xs text-orange-300">{t('Bileta është paguar tashmë: nuk e preku. Përdor “Bëje humbëse” nëse është e gabuar.')}</div>}
        </div>
      )}
    </div>
  );
};

export default TicketRecheck;
