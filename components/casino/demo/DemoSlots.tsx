import React, { useState } from 'react';
import '../ag/ag.css';
import { useI18n } from '../../../i18n';
import { stopMusic } from '../casinoMusic';
import GameCover from '../ag/GameCover';
import AgGameFrame from '../ag/AgGameFrame';
import type { DemoData, DemoGame } from '../../../services/demoSlots';

const isPhone = () => window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 768;

// Free demo slots: the studio's own play money, no 365sim credits. No balance is shown here on purpose.
const DemoSlots: React.FC<{ data: DemoData }> = ({ data }) => {
  const { t } = useI18n();
  const [provider, setProvider] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [active, setActive] = useState<{ game: DemoGame; url: string; key: number } | null>(null);
  const names = Object.fromEntries(data.providers.map((p) => [p.code, p.name]));
  const needle = q.trim().toLowerCase();
  const games = data.games.filter((g) => (!provider || g.provider === provider) && (!needle || g.name.toLowerCase().includes(needle)));
  const play = (game: DemoGame) => { stopMusic(); setActive({ game, url: `${game.url}?channel=${isPhone() ? 'mobile' : 'web'}&lang=en&cur=EUR`, key: Date.now() }); };

  return (
    <section className="ag">
      <header className="ag-head"><div><h2>{t('Demo falas')}</h2><p>{t('{n} lojëra', { n: data.games.length })} · 18+</p></div></header>
      <div className="ag-note"><b>{t('Vetëm për provë.')}</b> {t('Këto lojëra kanë paratë e tyre të lojës. Kreditet e tua nuk preken dhe fitimet nuk shtohen në balancë. 365sim nuk është partner zyrtar i studiove.')}</div>
      <div className="ag-providers" role="group" aria-label={t('Ofruesit')}>
        <button type="button" aria-pressed={!provider} onClick={() => setProvider(null)}><b>{t('Të gjithë')}</b><i>{data.games.length}</i></button>
        {data.providers.map((p) => <button key={p.code} type="button" aria-pressed={provider === p.code} onClick={() => setProvider(provider === p.code ? null : p.code)}><b>{p.name}</b><i>{p.games}</i></button>)}
      </div>
      <div className="ag-filter"><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Kërko lojë')} aria-label={t('Kërko lojë')} /></div>
      {games.length ? <div className="ag-grid">{games.map((g) => (
        <article key={g.id} className="ag-card">
          <button type="button" className="ag-card-main" onClick={() => play(g)} aria-label={`${g.name}, ${names[g.provider]}, demo`}>
            <span className="ag-media"><GameCover name={g.name} image={g.image} vendor={g.provider} /><span className="ag-demo">Demo</span><span className="ag-over"><span className="ag-play">{t('Provo')}</span></span></span>
            <span className="ag-meta"><b>{g.name}</b><i>{names[g.provider]}</i></span>
          </button>
        </article>))}</div> : <div className="ag-empty">{t('Asnjë lojë nuk përputhet me kërkimin.')}</div>}
      {active && <AgGameFrame key={active.key} url={active.url} name={active.game.name} balance="Demo" onClose={() => setActive(null)} onRetry={() => play(active.game)} />}
    </section>
  );
};
export default DemoSlots;
