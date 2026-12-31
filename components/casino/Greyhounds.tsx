import React, { useCallback, useEffect, useRef, useState } from 'react';
import { greyBet, greyState, mediaUrl, type GreyCur, type GreyState } from '../../services/greyhounds';
import { useI18n } from '../../i18n';
import './greyhounds.css';

interface Props { onSetBalance: (balance: number, balanceEur?: number) => void; userBalance: number; userBalanceEur?: number; accountCurrency?: 'ALL' | 'EUR' | 'BOTH' }
export const TRAPS = [1, 2, 3, 4, 5, 6, 7, 8];
const CYCLE_MS = 110000; // from one start to the next, as in server/greyhounds/engine.js
const CHIPS: Record<GreyCur, number[]> = { ALL: [50, 100, 200, 500], EUR: [0.5, 1, 2, 5] };
// The race colours come as photo-like PNG files (public/greyhounds): the dark mode of a phone browser repaints CSS colours, SVG and flat icons, but not photos.
export const Trap: React.FC<{ n: number }> = ({ n }) => <img className="gh-t" data-t={n} src={`/greyhounds/${n}.png`} alt={String(n)} draggable={false} />;
const L = (n: number, c: GreyCur) => `${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${c === 'EUR' ? '€' : 'L'}`;
const Bet: React.FC<{ k: string }> = ({ k }) => <i style={{ display: 'inline-flex', gap: 3, alignItems: 'center', fontStyle: 'normal' }}>{(k.match(/\d/g) || []).map((n) => <Trap key={n} n={Number(n)} />)}{(k[0] === 'P' || k[0] === 'T') && <b>{k[0] === 'P' ? '1-2' : '1-4'}</b>}</i>;

const show = (o: number) => (o >= 100 ? (Math.floor(o * 10) / 10).toFixed(1) : o.toFixed(2));
const topKey = (a: number, b: number) => (a < b ? `T${a}-${b}` : `T${b}-${a}`);

// The odds of one race. The table has no empty cell: the diagonal = the dog is 1st or 2nd, the other cells = both dogs are among the first four.
// Under it: the winner, and the 1st and 2nd in their order - only those that the films can bring. Green = most likely, red = least likely.
const Board: React.FC<{ odds: Record<string, number>; open?: boolean; amounts?: Record<string, number>; spots?: Record<string, string>; onPick?: (k: string, cell: string) => void }> = ({ odds, open = false, amounts = {}, spots = {}, onPick }) => {
  const { t } = useI18n();
  const keys = Object.keys(odds).sort(); const mark: Record<string, string> = {}; const winners = keys.filter((k) => k.length === 1); const exact = keys.filter((k) => k.length === 3);
  for (const list of [winners, exact, keys.filter((k) => k[0] === 'P'), keys.filter((k) => k[0] === 'T')]) {
    if (list.length < 3) continue;
    const by = [...list].sort((a, b) => odds[a] - odds[b]); mark[by[0]] = 'low'; mark[by[by.length - 1]] = 'high';
  }
  const cell = (id: string, k: string, label: string, cls = '', head: React.ReactNode = null) => {
    const o = odds[k]; const c = `gh-c ${cls} ${mark[k] || ''}`;
    if (!onPick) return <span key={id} className={c}>{o ? show(o) : '–'}</span>;
    // '2 and 7' and '7 and 2' are one bet with two cells: only the cell that was tapped lights up.
    const amt = (spots[k] || (k[0] === 'T' ? `${k[1]}${k[3]}` : id)) === id ? amounts[k] || 0 : 0;
    return <button key={id} type="button" className={c} disabled={!open || !o} aria-pressed={amt > 0} aria-label={label} onClick={() => onPick(k, id)}>{head}{o ? show(o) : '–'}{amt > 0 && <em className="gh-amt">{amt}</em>}</button>;
  };
  return (
    <>
      <div className="gh-board">
        <span className="gh-corner" />
        {TRAPS.map((n) => <span key={n} className="gh-h"><Trap n={n} /></span>)}
        {TRAPS.map((a) => <React.Fragment key={a}><span className="gh-h"><Trap n={a} /></span>{TRAPS.map((b) => (a === b ? cell(`${a}${b}`, `P${a}`, t('{a} i pari ose i dyti', { a }), 'win') : cell(`${a}${b}`, topKey(a, b), t('{a} dhe {b} në 4 të parët', { a, b }))))}</React.Fragment>)}
      </div>
      {onPick && <><div className="gh-key"><span>{t('Fituesi')}</span></div><div className="gh-exact">{winners.map((k) => cell(k, k, t('Fituesi {a}', { a: k }), '', <span><Trap n={Number(k)} /></span>))}</div>
        <div className="gh-key"><span>{t('I pari dhe i dyti')}</span></div><div className="gh-exact">{exact.map((k) => cell(k, k, t('I pari {a}, i dyti {b}', { a: k[0], b: k[2] }), '', <span><Trap n={Number(k[0])} /><Trap n={Number(k[2])} /></span>))}</div></>}
    </>
  );
};

// GREYHOUNDS: recorded races, one shared race for everybody. The server draws the video after betting closes; every phone plays it from the same second.
const Greyhounds: React.FC<Props> = ({ onSetBalance, userBalance, userBalanceEur = 0, accountCurrency = 'BOTH' }) => {
  const { t } = useI18n();
  const [st, setSt] = useState<GreyState | null>(null);
  const [now, setNow] = useState(Date.now());
  const [cur, setCur] = useState<GreyCur>(accountCurrency === 'EUR' ? 'EUR' : 'ALL');
  const [chip, setChip] = useState(CHIPS[cur][0]);
  const [draft, setDraft] = useState<Record<string, number>>({});
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [muted, setMuted] = useState(true);
  const [spots, setSpots] = useState<Record<string, string>>({}); // which of its two cells a bet was tapped on
  const [comb, setComb] = useState<number[]>([]);
  const [tab, setTab] = useState<'mine' | 'res'>('mine');
  const off = useRef(0); const round = useRef(0); const vid = useRef<HTMLVideoElement>(null); const alive = useRef(true); const setBal = useRef(onSetBalance); setBal.current = onSetBalance;

  const load = useCallback(async () => {
    try {
      const s = await greyState(); if (!alive.current) return;
      off.current = s.serverNow - Date.now(); setBal.current(s.balance, s.balanceEur); setSt(s);
      if (s.ready && s.round !== round.current) { round.current = s.round; setSpots({}); setDraft({}); setComb([]); setMsg(''); }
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
  const wallet = cur === 'EUR' ? userBalanceEur : userBalance; const minBet = cur === 'EUR' ? s.minBetEur : s.minBet;
  const placed: Record<string, number> = {};
  s.tickets.filter((x) => x.round === s.round && x.currency === cur).forEach((x) => Object.entries(x.bets).forEach(([k, v]) => { placed[k] = (placed[k] || 0) + v; }));
  // The first tap puts the chip on, the second takes it off. Tapping the other cell of the same pair moves the bet there.
  const add = (k: string, id: string) => {
    setMsg(''); const here = (spots[k] || (k[0] === 'T' ? `${k[1]}${k[3]}` : id)) === id; setSpots((x) => ({ ...x, [k]: id }));
    setDraft((d) => { if (!d[k]) return { ...d, [k]: chip }; if (!here) return d; const { [k]: _off, ...rest } = d; return rest; });
  };
  const place = async () => {
    setBusy(true);
    try { const r = await greyBet(s.round, s.rtp, draft, cur); onSetBalance(r.balance, r.balanceEur); setDraft({}); setComb([]); setMsg(t('Basti u vendos. Suksese!')); }
    catch (e: any) { setMsg(e?.code === 'CLOSED' ? t('Bastet për këtë garë u mbyllën.') : e?.code === 'ODDS_CHANGED' ? t('Koeficientët ndryshuan, shikoji edhe një herë.') : e?.message || 'Error'); }
    finally { setBusy(false); load(); }
  };
  const mine = s.tickets.filter((x) => x.round === s.round && !x.open); const wonIn = (c: GreyCur) => mine.filter((x) => x.currency === c).reduce((a, x) => a + x.payout, 0); const won = wonIn('ALL') + wonIn('EUR');
  const amounts: Record<string, number> = { ...placed }; Object.entries(draft).forEach(([k, v]) => { amounts[k] = (amounts[k] || 0) + v; });
  // Comb: every order of the chosen dogs. The first dog only waits for a second one.
  const combine = (n: number) => {
    setMsg('');
    if (comb.includes(n)) { setComb(comb.filter((x) => x !== n)); setDraft((d) => Object.fromEntries(Object.entries(d).filter(([k]) => !(k[0] === 'T' && k.includes(String(n)) && comb.includes(Number(k[1])) && comb.includes(Number(k[3])))))); return; }
    const pairs = comb.map((m) => topKey(m, n)).filter((k) => s.odds[k]);
    setDraft((d) => ({ ...d, ...Object.fromEntries(pairs.map((k) => [k, chip])) }));
    setComb([...comb, n]);
    if (comb.length && !pairs.length) setMsg(t('Kjo dyshe nuk ka koeficient në këtë garë.'));
  };
  const clear = () => { setDraft({}); setComb([]); };
  const mmss = (n: number) => `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
  const nextStart = Math.max(0, Math.ceil((s.startAt + CYCLE_MS - now) / 1000));
  const startTime = new Date(s.startAt - off.current).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  const goText = s.preview ? t('Provë') : !open ? t('Prit') : total > wallet ? t('S\'ka kredit') : t('LUAJ');

  return (
    <div className="gh">
      <div className="gh-left">
        <div className="gh-tv">
          <div className="gh-top"><span className={`gh-timer ${before && left <= 10 ? 'hot' : ''}`} role="timer"><small>{ended ? t('Tjetra') : started ? t('Në garë') : t('Nisja')}</small><b>{ended ? mmss(nextStart) : started ? mmss(Math.max(0, Math.floor((now - s.startAt) / 1000))) : mmss(left)}</b></span>
            <span className="gh-info"><span>{t('Gara')} <b>#{s.round}</b></span><span>{t('Nisja')} <b>{startTime}</b></span></span></div>
          <div className="gh-mid">
            <div className="gh-last" aria-label={t('Rezultatet e fundit')}><small>{t('Të fundit')}</small>{s.results.length === 0 && <i>–</i>}{s.results.slice(0, 10).map((r) => <span key={r.round}><Trap n={r.order[0]} /><Trap n={r.order[1]} /></span>)}</div>
            <div className="gh-screen">
              {video && <video ref={vid} key={s.round} src={mediaUrl(video.url)} muted={muted} playsInline preload="auto" style={{ visibility: started ? 'visible' : 'hidden' }} />}
              {started && !!video?.cover && <div className="gh-cover" style={{ height: `${video.cover}%` }} />}
              {!started && <div className="gh-wait"><Board odds={s.odds} />{!before && <div className="gh-closed">{t('Bastet u mbyllën')}</div>}<div className="gh-count"><span>{before ? t('Gara nis pas') : t('Bastet u mbyllën')}</span><b>{left}</b></div></div>}
              {started && <span className="gh-tag">{t('Gara')} #{s.round}</span>}
              {started && <button type="button" className="gh-snd" onClick={() => setMuted(!muted)} aria-label={muted ? t('Ndize zërin') : t('Fike zërin')}>{muted ? '🔇' : '🔊'}</button>}
              {ended && s.order && <div className="gh-res" aria-live="polite">
                <div><i>{t('Fituesi')}</i><span><Trap n={s.order[0]} /></span><b>{s.odds[s.order[0]]?.toFixed(2) ?? '–'}</b></div>
                <div><i>{t('I pari dhe i dyti')}</i><span><Trap n={s.order[0]} /><Trap n={s.order[1]} /></span><b>{s.odds[`${s.order[0]}-${s.order[1]}`]?.toFixed(2) ?? '–'}</b></div>
                <div><i>{t('4 të parët')}</i><span>{s.order.slice(0, 4).map((n) => <Trap key={n} n={n} />)}</span></div>
                {mine.length > 0 && <div className={won > 0 ? 'won' : ''}><i>{won > 0 ? t('Fitove') : t('Nuk fitove këtë herë')}</i><b>{(['ALL', 'EUR'] as const).filter((c) => wonIn(c) > 0).map((c) => L(wonIn(c), c)).join(' + ')}</b></div>}
                <small>{t('Bastet hapen pas {n} s', { n: Math.max(0, Math.ceil((s.nextAt - now) / 1000)) })}</small></div>}
            </div>
          </div>
        </div>
        {s.preview && <div className="gh-msg">{t('PROVË · vetëm super admini e sheh · koeficientët janë shembull')}</div>}
      </div>

      <div className="gh-play">
        <Board odds={s.odds} open={open} amounts={amounts} spots={spots} onPick={add} />
        <div className="gh-comb"><b >Comb</b>{TRAPS.map((n) => <button key={n} type="button" disabled={!open} aria-pressed={comb.includes(n)} aria-label={`Comb ${n}`} onClick={() => combine(n)}><Trap n={n} /></button>)}</div>
        <div className="gh-msg" role="status">{msg}</div>
      </div>

      <div className="gh-side">
        <div className="gh-sum"><span>{t('Basti')}<b>{L(total, cur)}</b></span><span>{t('Krediti')}<b>{L(wallet, cur)}</b></span></div>
        {accountCurrency === 'BOTH' && <div className="gh-cur" role="group" aria-label={t('Monedha')}>{(['ALL', 'EUR'] as const).map((c) => <button key={c} type="button" aria-pressed={cur === c} onClick={() => { if (c !== cur) { setCur(c); setChip(CHIPS[c][0]); clear(); } }}>{c === 'EUR' ? 'EURO €' : 'LEK L'}</button>)}</div>}
        <div className="gh-chips" role="group" aria-label={t('Shuma')}>{CHIPS[cur].map((c, i) => <button key={c} type="button" data-c={i} aria-pressed={chip === c} onClick={() => setChip(c)}>{c}</button>)}</div>
        <button type="button" className="gh-go" disabled={!open || busy || total < minBet || total > wallet} onClick={place}>{goText}</button>
        <button type="button" className="gh-clear" disabled={!total && !comb.length} onClick={clear}>{t('HIQ')}</button>
      </div>

      <div className="gh-box">
        <div className="gh-tabs" role="tablist">{([['mine', t('Biletat e mia')], ['res', t('Rezultatet')]] as const).map(([k, label]) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{label}</button>)}</div>
        <div className="gh-list">
          {tab === 'res' ? s.results.map((r) => <div key={r.round} className="gh-row"><span>#{r.round}</span>{r.order.map((n) => <Trap key={n} n={n} />)}</div>)
            : s.tickets.length === 0 ? <div className="gh-row">{t('Asnjë biletë ende.')}</div>
              : s.tickets.map((x) => <div key={x.id} className="gh-row"><span>#{x.round}</span>{Object.entries(x.bets).map(([k, v]) => <span key={k} style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}><Bet k={k} />{v} × {x.odds[k].toFixed(2)}</span>)}<span className="end" style={{ color: x.open ? '#ffd257' : x.payout > 0 ? '#4fdc86' : '#ff8a80' }}>{x.open ? t('Në pritje') : x.payout > 0 ? `+${L(x.payout, x.currency)}` : `−${L(x.stake, x.currency)}`}</span></div>)}
        </div>
      </div>
    </div>
  );
};
export default Greyhounds;
