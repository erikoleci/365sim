import React, { useCallback, useEffect, useState } from 'react';
import * as api from '../services/api';
import { useI18n } from '../i18n';

const LEVELS = [{ level: 0, label: 'Fikur' }, { level: 1, label: '−0.03' }, { level: 2, label: '−0.06' }];

/** Kuotat: super admini hap/mbyll butonat për çdo admin; admini me akses zgjedh −0.03 ose −0.06 për lojtarët e vet. Lojtari nuk e sheh kurrë. */
const OddsTrimPanel: React.FC<{ isSuper: boolean }> = ({ isSuper }) => {
  const { t } = useI18n();
  const [mine, setMine] = useState<{ allowed: boolean; level: number } | null>(null);
  const [admins, setAdmins] = useState<api.OddsTrimAdmin[] | null>(null);
  const [targets, setTargets] = useState<{ agents: api.OddsTrimTarget[]; users: api.OddsTrimTarget[] } | null>(null);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const load = useCallback(() => {
    api.myOddsTrim().then((r) => { setMine(r); if (r.allowed && !isSuper) api.myOddsTrimTargets().then(setTargets).catch((e) => setErr(e.message || 'Error')); }).catch((e) => setErr(e.message || 'Error'));
    if (isSuper) api.adminOddsTrimList().then((r) => setAdmins(r.admins)).catch((e) => setErr(e.message || 'Error'));
  }, [isSuper]);
  useEffect(() => { load(); }, [load]);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setErr('');
    try { await fn(); load(); } catch (e: any) { setErr(e.message || 'Error'); } finally { setBusy(false); }
  };
  const levelButtons = (level: number, onPick: (l: number) => void, disabled: boolean) => (
    <div className="flex gap-2">
      {LEVELS.map((o) => (
        <button key={o.level} disabled={disabled || busy} onClick={() => onPick(o.level)}
          className={`px-4 py-2 rounded text-sm font-bold border ${level === o.level ? 'bg-brand-yellow text-black border-brand-yellow' : 'bg-brand-panel text-white border-[#444] hover:bg-[#444]'} disabled:opacity-50`}>
          {t(o.label)}
        </button>
      ))}
    </div>
  );
  const targetRow = (x: api.OddsTrimTarget, sub?: string) => (
    <tr key={x.id} className="border-t border-[#333]">
      <td className="p-2">{x.name || x.username} <span className="text-brand-textMuted">@{x.username}</span>{sub ? <span className="text-brand-textMuted"> {sub}</span> : null}</td>
      <td className="p-2">
        <div className="flex gap-1 justify-end flex-wrap">
          {[{ v: null, l: t('Si lart') }, { v: 0, l: t('Fikur') }, { v: 1, l: '−0.03' }, { v: 2, l: '−0.06' }].map((o) => (
            <button key={String(o.v)} disabled={busy} onClick={() => run(() => api.setOddsTrimTarget(x.id, o.v))}
              className={`px-2 py-1 rounded text-[11px] font-bold border ${x.level === o.v ? 'bg-brand-yellow text-black border-brand-yellow' : 'bg-brand-panel text-white border-[#444]'} disabled:opacity-50`}>{o.l}</button>
          ))}
        </div>
      </td>
    </tr>
  );
  const q = search.trim().toLowerCase();
  const shownUsers = targets ? targets.users.filter((u) => !q || (u.name || '').toLowerCase().includes(q) || u.username.toLowerCase().includes(q)).slice(0, 40) : [];
  return (
    <div className="space-y-4">
      {err && <div className="text-xs text-red-400">{err}</div>}
      {mine && mine.allowed && (
        <div className="bg-brand-panel border border-[#444] rounded p-3">
          <div className="text-xs font-bold uppercase tracking-wider mb-2">{t('Ul kuotat për lojtarët e mi')}</div>
          <div className="text-[11px] text-brand-textMuted mb-3">{t('Vlen për çdo kuotë të çdo tregu. Lojtari sheh vetëm kuotën e re.')}</div>
          {levelButtons(mine.level, (l) => run(() => api.setMyOddsTrim(l)), false)}
        </div>
      )}
      {!isSuper && mine && mine.allowed && targets && (
        <div className="bg-brand-panel border border-[#444] rounded">
          <div className="px-3 py-2 text-xs font-bold uppercase tracking-wider border-b border-[#444]">{t('Kujt ia ul')}</div>
          <div className="text-[11px] text-brand-textMuted px-3 py-2">{t('Lojtari ka përparësi, pastaj agjenti, pastaj niveli i përgjithshëm lart. "Si lart" do të thotë pa rregull të veçantë.')}</div>
          {targets.agents.length > 0 && (
            <div className="overflow-x-auto"><table className="w-full text-xs"><tbody>
              {targets.agents.map((a) => targetRow(a, t('(agjent)')))}
            </tbody></table></div>
          )}
          <div className="px-3 py-2 border-t border-[#444]">
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('Kërko lojtar')}
              className="w-full bg-black/30 border border-[#444] rounded px-2 py-1.5 text-xs" />
          </div>
          <div className="overflow-x-auto"><table className="w-full text-xs"><tbody>
            {shownUsers.map((u) => targetRow(u))}
          </tbody></table></div>
        </div>
      )}
      {isSuper && (
        <div className="bg-brand-panel border border-[#444] rounded">
          <div className="px-3 py-2 text-xs font-bold uppercase tracking-wider border-b border-[#444]">{t('Kujt ia hap butonat')}</div>
          {!admins ? <div className="text-xs text-brand-textMuted p-3">Loading...</div> : (
            <div className="overflow-x-auto"><table className="w-full text-xs"><tbody>
              {admins.map((a) => (
                <tr key={a.id} className="border-t border-[#333]">
                  <td className="p-2">{a.name || a.username} <span className="text-brand-textMuted">@{a.username}</span></td>
                  <td className="p-2 text-brand-textMuted">{a.allowed ? (LEVELS.find((l) => l.level === a.level)?.label || '') : ''}</td>
                  <td className="p-2 text-right">
                    <button disabled={busy} onClick={() => run(() => api.adminOddsTrimAllow(a.id, !a.allowed))}
                      className={`px-3 py-1.5 rounded font-bold border disabled:opacity-50 ${a.allowed ? 'bg-green-700 border-green-600 text-white' : 'bg-brand-panel border-[#444] text-brand-textMuted'}`}>
                      {a.allowed ? t('Hapur') : t('Mbyllur')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody></table></div>
          )}
        </div>
      )}
    </div>
  );
};

export default OddsTrimPanel;
