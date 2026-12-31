import React, { useCallback, useEffect, useRef, useState } from 'react';
import { greyBet, greyState, mediaUrl, type GreyState } from '../../services/greyhounds';
import { useI18n } from '../../i18n';
import './greyhounds.css';

interface Props { onSetBalance: (balance: number) => void; userBalance: number; onClose: () => void }
export const TRAPS = [1, 2, 3, 4, 5, 6, 7, 8];
const CHIPS = [10, 50, 100, 200, 500, 1000];
export const Trap: React.FC<{ n: number }> = ({ n }) => <span className="gh-t" data-t={n}>{n}</span>;
const L = (n: number) => `${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} L`;
const Bet: React.FC<{ k: string }> = ({ k }) => <i style={{ display: 'inline-flex', gap: 3 }}>{k.split('-').map((n) => <Trap key={n} n={Number(n)} />)}</i>;

// GREYHOUNDS: recorded races, one shared race for everybody. The server draws the video after betting closes; every phone plays it from the same second.
const Greyhounds: React.FC<Props> = ({ onSetBalance, userBalance }) => {
  const { t } = useI18n();
  const [st, setSt] = useState<GreyState | null>(null);
  const [now, setNow] = useState(Date.now());
  const [chip, setChip] = useState(50);
  const [draft, setDraft] = useState<Record<string, number>>({});
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [muted, setMuted] = useState(true);
  const [tab, setTab] = useState<'mine' | 'res'>('mine');
  const off = useRef(0); const round = useRef(0); const vid = useRef<HTMLVideoElement>(null); const alive = useRef(true); const setBal = useRef(onSetBalance); setBal.current = onSetBalance;

  const load = useCallback(async () => {
    try {
      const s = await greyState(); if (!alive.current) return;
      off.current = s.serverNow - Date.now(); setBal.current(s.balance); setSt(s);
      if (s.ready && s.round !== round.current) { round.current = s.round; setDraft({}); setMsg(''); }
    } catch (e: any) { if (alive.current) setMsg(e?.message || 'Error'); }
  }, []);
  useEffect(() => {
    alive.current = true; load();
    const a = window.setInterval(load, 2000); const b = window.setInterval(() => setNow(Date.now() + off.current), 200);
    return () => { alive.current = false; window.clearInterval(a); window.clearInterval(b); };
  }, [load]);

  const s = st?.ready ? st : null;
  const video = s?.video ?? null;
  const at = s && video ? video.from + (now - s.startAt) / 1000 : 0; // the second of the film that everybody is watching
  const started = !!s && !!video && now >= s.startAt;
  const ended = !!video && at >= video.to;
  useEffect(() => {
    const v = vid.current; if (!v || !video) return;
    if (!started) { if (!v.paused) v.pause(); return; }
    if (ended) { v.pause(); return; }
    if (v.readyState > 0 && Math.abs(v.currentTime - at) > 1) v.currentTime = at;
    if (v.paused) v.play().catch(() => { v.muted = true; setMuted(true); v.play().catch(() => {}); });
  }, [now, started, ended, video, at]);

  if (!s) return <div className="gh"><div className="gh-box" style={{ gridColumn: '1/-1', textAlign: 'center' }}>{st ? t('Garat hapen sapo të ketë mjaft video.') : msg || '…'}</div></div>;

  const before = now < s.closeAt; const open = before && s.betting;
  const left = Math.max(0, Math.ceil((s.startAt - now) / 1000));
  const total = Math.round(Object.values(draft).reduce((a, b) => a + b, 0) * 100) / 100;
  const placed: Record<string, number> = {};
  s.tickets.filter((x) => x.round === s.round).forEach((x) => Object.entries(x.bets).forEach(([k, v]) => { placed[k] = (placed[k] || 0) + v; }));
  const add = (k: string) => { setMsg(''); setDraft((d) => ({ ...d, [k]: (d[k] || 0) + chip })); };
  const place = async () => {
    setBusy(true);
    try { const r = await greyBet(s.round, s.rtp, draft); onSetBalance(r.balance); setDraft({}); setMsg(t('Basti u vendos. Suksese!')); }
    catch (e: any) { setMsg(e?.code === 'CLOSED' ? t('Bastet për këtë garë u mbyllën.') : e?.code === 'ODDS_CHANGED' ? t('Koeficientët ndryshuan, shikoji edhe një herë.') : e?.message || 'Error'); }
    finally { setBusy(false); load(); }
  };
  const mine = s.tickets.filter((x) => x.round === s.round && !x.open); const won = mine.reduce((a, x) => a + x.payout, 0);
  const odd = (k: string) => {
    const o = s.odds[k]; const amt = (draft[k] || 0) + (placed[k] || 0);
    return <button key={k} type="button" className="gh-odd" disabled={!open || !o} aria-pressed={!!draft[k]} onClick={() => add(k)}><Bet k={k} /><span>{o ? o.toFixed(2) : '–'}</span>{amt > 0 && <em className="gh-amt">{amt}</em>}</button>;
  };

  return (
    <div className="gh">
      <div>
        <div className="gh-screen">
          {video && <video ref={vid} key={s.round} src={mediaUrl(video.url)} muted={muted} playsInline preload="auto" style={{ visibility: started ? 'visible' : 'hidden' }} />}
          {started && !!video?.cover && <div className="gh-cover" style={{ height: `${video.cover}%` }} />}
          {!started && <div className="gh-over"><span>{before ? t('Gara nis pas') : t('Bastet u mbyllën')}</span><b>{left}</b></div>}
          <span className="gh-tag">{t('Gara')} #{s.round} · {t('video e regjistruar')}</span>
          {started && <button type="button" className="gh-snd" onClick={() => setMuted(!muted)} aria-label={muted ? t('Ndize zërin') : t('Fike zërin')}>{muted ? '🔇' : '🔊'}</button>}
          {ended && s.order && <div className="gh-res">{s.order.map((n, i) => <span key={n} style={{ display: 'inline-flex', gap: 3, alignItems: 'center' }}>{i + 1}. <Trap n={n} /></span>)}{won > 0 && <span>· {t('Fitove')} {L(won)}</span>}</div>}
        </div>
        {s.preview && <div className="gh-msg">{t('PROVË · vetëm super admini e sheh · koeficientët janë shembull')}</div>}
        {ended && <div className="gh-msg" aria-live="polite">{t('Gara tjetër pas {n} s', { n: Math.max(0, Math.ceil((s.nextAt - now) / 1000)) })}</div>}
      </div>

      <div className="gh-r gh-box">
        <h4>{t('Fituesi')}</h4>
        <div className="gh-wins">{TRAPS.map((n) => odd(String(n)))}</div>
        <h4 style={{ marginTop: 12 }}>{t('Dyshja: i pari dhe i dyti, sipas radhës')}</h4>
        <div className="gh-pairs">{TRAPS.flatMap((a) => TRAPS.filter((b) => b !== a && s.odds[`${a}-${b}`]).map((b) => odd(`${a}-${b}`)))}</div>
        <div className="gh-chips" role="group" aria-label={t('Shuma')}>{CHIPS.map((c) => <button key={c} type="button" aria-pressed={chip === c} onClick={() => setChip(c)}>{c}</button>)}{total > 0 && <button type="button" style={{ background: '#777' }} onClick={() => setDraft({})}>{t('Hiq')}</button>}</div>
        <button type="button" className="gh-go" disabled={!open || busy || total < s.minBet || total > userBalance} onClick={place}>{s.preview ? t('Provë: bastet nuk merren') : !open ? t('Prit garën tjetër') : total > userBalance ? t('Nuk ke kredit të mjaftueshëm') : total ? `${t('Vendos')} ${L(total)}` : t('Zgjidh qenin')}</button>
        <div className="gh-msg" role="status">{msg}</div>
        <div style={{ fontSize: 12, marginTop: 6 }}>{t('Gara reale, të regjistruara. Videoja zgjidhet rastësisht pasi mbyllen bastet. Kthimi te lojtari: {n}%. Vetëm kredite, jo para reale.', { n: Math.round(s.rtp * 1000) / 10 })}</div>
      </div>

      <div className="gh-box">
        <div style={{ display: 'flex', gap: 14, marginBottom: 4 }}>{([['mine', t('Biletat e mia')], ['res', t('Rezultatet')]] as const).map(([k, label]) => <button key={k} type="button" onClick={() => setTab(k)} style={{ fontWeight: 800, minHeight: 40, borderBottom: tab === k ? '3px solid #f26a1b' : '3px solid transparent' }}>{label}</button>)}</div>
        {tab === 'res' ? s.results.map((r) => <div key={r.round} className="gh-row"><span>#{r.round}</span>{r.order.map((n) => <Trap key={n} n={n} />)}</div>)
          : s.tickets.length === 0 ? <div className="gh-row">{t('Asnjë biletë ende.')}</div>
            : s.tickets.map((x) => <div key={x.id} className="gh-row"><span>#{x.round}</span>{Object.entries(x.bets).map(([k, v]) => <span key={k} style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}><Bet k={k} />{v} × {x.odds[k].toFixed(2)}</span>)}<span className="end" style={{ color: x.open ? '#7a6200' : x.payout > 0 ? '#0f7a42' : '#b3261e' }}>{x.open ? t('Në pritje') : x.payout > 0 ? `+${L(x.payout)}` : `−${L(x.stake)}`}</span></div>)}
      </div>
    </div>
  );
};
export default Greyhounds;
