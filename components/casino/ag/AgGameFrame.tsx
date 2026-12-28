import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { agBalance } from '../../../services/agCasino';
import { useI18n } from '../../../i18n';

interface Props { url: string; name: string; balance: string; /** Left out for a demo: then the 365sim balance is not asked for. */ onSetBalance?: (balance: number, balanceEur?: number) => void; onClose: () => void; onRetry: () => void }

// The provider's game in a full-screen frame under our own bar. The frame may not navigate the site itself (no top navigation).
const AgGameFrame: React.FC<Props> = ({ url, name, balance, onSetBalance, onClose, onRetry }) => {
  const { t } = useI18n();
  const [loaded, setLoaded] = useState(false);
  const [slow, setSlow] = useState(false);
  const closeRef = useRef(onClose); closeRef.current = onClose;
  const setRef = useRef(onSetBalance); setRef.current = onSetBalance;
  const refresh = useCallback(() => (setRef.current ? agBalance().then((b) => setRef.current?.(b.balance, b.balanceEur)).catch(() => {}) : Promise.resolve()), []);

  useEffect(() => {
    const prev = document.body.style.overflow; document.body.style.overflow = 'hidden';
    try { window.history.pushState({ casinoGame: true }, ''); } catch { /* ignore */ }
    const pop = () => closeRef.current();
    const msg = (e: MessageEvent) => { if (e.origin === window.location.origin && e.data === 'ag-return') closeRef.current(); };
    window.addEventListener('popstate', pop); window.addEventListener('message', msg);
    const poll = window.setInterval(() => { if (!document.hidden) void refresh(); }, 4000);
    return () => { window.removeEventListener('popstate', pop); window.removeEventListener('message', msg); window.clearInterval(poll); document.body.style.overflow = prev; void refresh(); };
  }, [refresh]);
  useEffect(() => { if (loaded) return undefined; const id = window.setTimeout(() => setSlow(true), 20000); return () => window.clearTimeout(id); }, [loaded]);

  return createPortal(
    <div className="ag-frame" role="dialog" aria-label={name}>
      <header>
        <button type="button" onClick={onClose} aria-label={t('Kthehu te kazinoja')}><span aria-hidden>‹</span> {t('Kazino')}</button>
        <b>{name}</b>
        <span className="tabular-nums">{balance}</span>
      </header>
      <div className="ag-frame-body">
        {!loaded && <div className="ag-frame-wait"><div className="ag-spin" /><p>{slow ? t('Loja po vonon të hapet.') : t('Po hapet loja…')}</p>{slow && <button type="button" className="ag-btn" onClick={onRetry}>{t('Provo përsëri')}</button>}</div>}
        <iframe src={url} title={name} onLoad={() => setLoaded(true)} allow="autoplay; fullscreen" sandbox="allow-scripts allow-same-origin allow-forms allow-popups" referrerPolicy="strict-origin-when-cross-origin" />
      </div>
    </div>, document.body);
};
export default AgGameFrame;
