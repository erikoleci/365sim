import React, { useEffect, useState } from 'react';
import * as api from '../services/api';
import { useI18n } from '../i18n';

/** Agent: the commission added to his credit every night (after 00:00), and any taken back for a ticket cancelled later. */
const AgentCommissionCredits: React.FC = () => {
  const { t } = useI18n();
  const [items, setItems] = useState<api.AgentCommissionCredit[] | null>(null);
  useEffect(() => { api.agentFetchCommissionCredits().then((r) => setItems(r.items)).catch(() => setItems([])); }, []);
  const amt = (c: 'ALL' | 'EUR', n: number) => (c === 'EUR' ? n.toFixed(2) + ' €' : n.toLocaleString('sq-AL', { maximumFractionDigits: 2 }) + ' L');
  const when = (ms: number) => new Date(ms).toLocaleString('sq-AL', { timeZone: 'Europe/Tirane', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
  return (
    <div className="bg-brand-panel border border-[#444] rounded mb-4">
      <div className="px-3 py-2 text-xs font-bold uppercase tracking-wider border-b border-[#444]">{t('Komisioni i shtuar në kredi')}</div>
      <div className="px-3 py-2 text-[11px] text-brand-textMuted">{t('Çdo natë pas orës 00:00 komisioni i ditës së kaluar shtohet në kredinë tënde.')}</div>
      {!items ? <div className="text-xs text-brand-textMuted p-3">Loading...</div> : items.length === 0 ? (
        <div className="text-xs text-brand-textMuted p-3">{t('Ende asnjë komision i shtuar.')}</div>
      ) : (
        <div className="overflow-x-auto"><table className="w-full text-xs"><tbody>
          {items.map((i) => (
            <tr key={i.id} className="border-t border-[#333]">
              <td className="p-2 whitespace-nowrap">{when(i.at)}</td>
              <td className="p-2 text-brand-textMuted">{i.kind === 'CREDIT' ? t('Komision') + ' ' + i.day : t('Komision i kthyer (biletë e anuluar)')}</td>
              <td className={`p-2 text-right font-bold whitespace-nowrap ${i.kind === 'CREDIT' ? 'text-green-400' : 'text-orange-300'}`}>{i.kind === 'CREDIT' ? '+' : '−'}{amt(i.currency, i.amount)}</td>
            </tr>
          ))}
        </tbody></table></div>
      )}
    </div>
  );
};

export default AgentCommissionCredits;
