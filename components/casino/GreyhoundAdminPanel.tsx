import React, { useEffect, useRef, useState } from 'react';
import { greyDelete, greyKnown, greyRtp, greyLibrary, greyAccess, greySave, greyUpload, mediaUrl, type GreyLibrary, type GreyVideo } from '../../services/greyhounds';
import { useI18n } from '../../i18n';
import { TRAPS, Trap } from './Greyhounds';
import './greyhounds.css';

const btn = 'px-3 py-2 rounded border border-[#555] bg-black/30 disabled:opacity-40';
const sec = (ms: number) => (ms / 1000).toFixed(1);

const VideoRow: React.FC<{ v: GreyVideo; maxLenMs: number; onChange: () => void }> = ({ v, maxLenMs, onChange }) => {
  const { t } = useI18n();
  const [finish, setFinish] = useState(v.finish); const [source, setSource] = useState(v.source);
  const [from, setFrom] = useState(v.startMs); const [to, setTo] = useState(v.endMs); const [cover, setCover] = useState(v.coverTop);
  const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false); const [show, setShow] = useState(false); const el = useRef<HTMLVideoElement>(null);
  const run = async (f: () => Promise<unknown>) => { setBusy(true); setMsg(''); try { await f(); onChange(); } catch (e: any) { setMsg(e?.message || 'Error'); } finally { setBusy(false); } };
  const here = () => Math.round((el.current?.currentTime || 0) * 1000);
  const long = to - from > maxLenMs;
  return (
    <div className="border border-[#444] rounded p-3 space-y-2">
      <div className="flex flex-wrap items-center gap-2"><b className="truncate max-w-[220px]">{v.title || `#${v.id}`}</b><span className={v.active ? 'text-green-400' : 'text-yellow-400'}>{v.active ? t('Aktive') : t('Jo aktive')}</span>{v.known === 'skip' && <span className="text-red-400">{t('Mungonte një qen: mos e përdor')}</span>}{v.finish.map((n) => <Trap key={n} n={n} />)}<button className={`${btn} ml-auto`} onClick={() => setShow(!show)}>{show ? t('Mbylle') : t('Shiko dhe shëno')}</button></div>
      {show && <>
        <div className="relative w-full max-w-lg"><video ref={el} src={mediaUrl(v.url)} controls playsInline preload="metadata" className="w-full rounded bg-black" /><div className="gh-cover pointer-events-none" style={{ height: `${cover}%` }} /></div>
        <label className="flex flex-wrap items-center gap-2">{t('Mbulo shiritin lart (data, pista): {n}%', { n: cover })}<input type="range" min={0} max={40} value={cover} onChange={(e) => setCover(Number(e.target.value))} className="w-56 min-h-[40px]" /></label>
        <div className="flex flex-wrap items-center gap-2">{t('Luhet nga {a} deri në {b} s', { a: sec(from), b: sec(to) })}
          <button className={btn} onClick={() => setFrom(here())}>{t('Nisja është këtu')}</button><button className={btn} onClick={() => setTo(here())}>{t('Fundi është këtu')}</button>
          {long && <span className="text-red-400">{t('Më e gjatë se {n} s', { n: maxLenMs / 1000 })}</span>}</div>
        <div><div className="mb-1">{t('Shtyp të parin dhe të dytin; të tjerët vetëm nëse i di')}</div>
          <div className="flex flex-wrap items-center gap-2">{TRAPS.map((n) => <button key={n} disabled={finish.includes(n)} onClick={() => setFinish([...finish, n])} className="p-2 disabled:opacity-25" aria-label={`${n}`}><Trap n={n} /></button>)}
            <span className="flex gap-1 items-center">{finish.map((n, i) => <span key={n} className="flex items-center gap-1">{i + 1}. <Trap n={n} /></span>)}</span>{finish.length > 0 && <button className={btn} onClick={() => setFinish([])}>{t('Nga e para')}</button>}</div></div>
        <label className="block">{t('Nga kush është videoja dhe kush e ka dhënë lejen')}<input value={source} onChange={(e) => setSource(e.target.value)} maxLength={200} className="block w-full max-w-lg mt-1 bg-black/40 border border-[#444] rounded px-2 py-2" /></label>
        <div className="flex flex-wrap gap-2">
          <button disabled={busy || finish.length < 2 || !source.trim() || long} className={`${btn} !bg-green-700 font-bold`} onClick={() => run(() => greySave(v.id, { finish, source, startMs: from, endMs: to, coverTop: cover, active: true }))}>{t('Ruaj dhe aktivizo')}</button>
          {v.active && <button disabled={busy} className={btn} onClick={() => run(() => greySave(v.id, { active: false }))}>{t('Çaktivizo')}</button>}
          {!v.active && <button disabled={busy} className={`${btn} text-red-300`} onClick={() => { if (window.confirm(t('Ta fshij këtë video?'))) run(() => greyDelete(v.id)); }}>{t('Fshi')}</button>}</div>
      </>}
      {msg && <div className="text-red-400" role="alert">{msg}</div>}
    </div>
  );
};

// Super admin: the library of the greyhound game - upload, write the finishing order, open the game to players.
const GreyhoundAdminPanel: React.FC = () => {
  const { t } = useI18n();
  const [lib, setLib] = useState<GreyLibrary | null>(null); const [msg, setMsg] = useState(''); const [up, setUp] = useState(''); const [all, setAll] = useState(false); const [rtp, setRtp] = useState('');
  const load = () => greyLibrary().then(setLib).catch((e) => setMsg(e?.message || 'Error'));
  useEffect(() => { load(); }, []);
  const run = async (f: () => Promise<GreyLibrary>) => { setMsg(''); try { setLib(await f()); } catch (e: any) { setMsg(e?.message || 'Error'); } };
  const upload = async (files: FileList | null) => {
    const list = Array.from(files || []); const bad: string[] = []; setMsg('');
    for (let i = 0; i < list.length; i += 1) {
      try { await greyUpload(list[i], (p) => setUp(`${i + 1}/${list.length} · ${Math.round(p * 100)}%`)); } catch (e: any) { bad.push(`${list[i].name}: ${e?.message}`); }
      await load();
    }
    setUp(''); setMsg(bad.join(' · '));
  };
  if (!lib) return <div className="bg-brand-panel border border-[#444] rounded p-4 text-xs">{msg || '…'}</div>;
  const on = lib.videos.filter((v) => v.active); const winners = new Set(on.map((v) => v.finish[0])).size; const pairs = new Set(on.map((v) => `${v.finish[0]}-${v.finish[1]}`)).size;
  const ready = new Set(lib.videos.filter((v) => v.known === 'yes' && !v.active && !v.finish.length).map((v) => v.title)).size;
  const shown = all ? lib.videos : lib.videos.slice(0, 15);
  return (
    <div className="bg-brand-panel border border-brand-yellow/40 rounded p-4 space-y-3 text-xs">
      <div><div className="text-sm font-bold">{t('Gara qensh me video')}</div><div className="text-brand-textMuted">{t('{n} video aktive · {w} nga 8 fitues · {p} nga 56 dyshe', { n: on.length, w: winners, p: pairs })}</div></div>
      <div className="flex flex-wrap items-center gap-2"><span>{t('Kush e sheh')}</span>
        {([['off', t('Askush')], ['super', t('Vetëm super admini')], ['all', t('Të gjithë')]] as const).map(([m, label]) => <button key={m} aria-pressed={lib.access === m} disabled={m === 'all' && !lib.ready} onClick={() => { if (m !== lib.access && (m !== 'all' || window.confirm(t('Gara e qenve hapet për të gjithë lojtarët. Vazhdo?')))) run(() => greyAccess(m)); }} className={`${btn} ${lib.access === m ? '!bg-brand-yellow text-black font-bold' : ''}`}>{label}</button>)}
        {!lib.ready && <span className="text-yellow-400">{t('Duhen të paktën {n} video me {w} fitues të ndryshëm.', { n: lib.minVideos, w: lib.minWinners })}</span>}</div>
      {!lib.ready && lib.videos.length > 0 && <div className="text-brand-textMuted">{t('Pamja e provës: shiko lojën më sipër me videot që ke. Bastet nuk merren ende.')}</div>}
      <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); run(() => greyRtp(Math.round(Number(rtp) * 100) / 10000)).then(() => setRtp('')); }}>
        <label className="flex items-center gap-2">{t('Kthimi te lojtari (RTP): {n}%', { n: Math.round(lib.rtp * 10000) / 100 })}<input type="number" min={30} max={95} step="0.5" value={rtp} onChange={(e) => setRtp(e.target.value)} placeholder="70" className="w-20 bg-black/40 border border-[#444] rounded px-2 py-2" /></label>
        <button className={btn} disabled={!(Number(rtp) >= 30 && Number(rtp) <= 95)}>{t('Ruaj')}</button><span className="text-brand-textMuted">{t('Sa më i ulët, aq më të vegjël koeficientët. Vlen vetëm për Dog Race.')}</span></form>
      <div className="flex flex-wrap items-center gap-2">
        <label className={`${btn} !bg-green-700 font-bold cursor-pointer`}>{up ? `${t('Po ngarkohet')} ${up}` : t('Ngarko video (MP4)')}<input type="file" accept="video/mp4" multiple hidden disabled={!!up} onChange={(e) => { upload(e.target.files); e.target.value = ''; }} /></label>
        {ready > 0 && !up && <button className={`${btn} !bg-brand-yellow text-black font-bold`} onClick={() => run(greyKnown)}>{t('Plotëso dhe aktivizo vetë ({n})', { n: ready })}</button>}</div>
      {ready > 0 && <div className="text-brand-textMuted">{t('Këto video i njeh sistemi nga emri: radha dhe fundi i garës plotësohen vetë.')}</div>}
      {on.length > 0 && on.length < 60 && <div className="text-yellow-400">{t('Me pak video lojtarët i mësojnë garat përmendsh. Synohen të paktën 100.')}</div>}
      {msg && <div className="text-red-400" role="alert">{msg}</div>}
      {shown.map((v) => <VideoRow key={`${v.id}-${v.active}`} v={v} maxLenMs={lib.maxLenMs} onChange={load} />)}
      {lib.videos.length > 15 && <button className={btn} onClick={() => setAll(!all)}>{all ? t('Më pak') : t('Të gjitha ({n})', { n: lib.videos.length })}</button>}
    </div>
  );
};
export default GreyhoundAdminPanel;
