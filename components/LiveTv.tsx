import React, { useEffect, useState } from 'react';
import { getLiveTvUrl } from '../services/api';
import { useI18n } from '../i18n';

// "Live TV" for an in-play match: the button only appears when the provider gave a video for it, and the video is
// only loaded after a tap. The frame is sandboxed: it cannot reach this page, open windows or navigate away.
const LiveTv: React.FC<{ matchId: string }> = ({ matchId }) => {
  const { t } = useI18n();
  const [url, setUrl] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let alive = true;
    setUrl(null); setOpen(false);
    getLiveTvUrl(matchId).then((u) => { if (alive) setUrl(u); });
    return () => { alive = false; };
  }, [matchId]);
  if (!url) return null;
  return (
    <div className="mt-2 mx-auto max-w-[560px]">
      <button
        onClick={() => setOpen((v) => !v)}
        className="w-full rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-xs font-black tracking-wide text-brand-yellow hover:bg-black/60"
      >
        {open ? t('Mbyll Live TV') : t('Live TV')}
      </button>
      {open && (
        <div className="mt-2 aspect-video w-full overflow-hidden rounded-lg border border-white/10 bg-black">
          <iframe
            src={url}
            title="Live TV"
            className="h-full w-full"
            sandbox="allow-scripts allow-same-origin allow-presentation"
            allow="autoplay; fullscreen"
            allowFullScreen
            referrerPolicy="no-referrer"
          />
        </div>
      )}
    </div>
  );
};

export default LiveTv;
