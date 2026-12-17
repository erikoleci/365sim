import React, { useState } from 'react';
import ServerRaceTerminal from './ServerRaceTerminal';
import FeedRaceTerminal from './FeedRaceTerminal';
import { cn } from '../../utils/cn';

type Mode = 'feed' | 'server';

/**
 * Greyhound board shell. Two sources sit behind one page:
 *
 *  - Feed:   races read straight from the endpoint captured in the browser's Network tab, with the
 *            stream you are allowed to display and every trap's price exactly as the feed sends it.
 *  - Kredia: the races this site runs itself, where placing a bet moves the account balance.
 *
 * The switch keeps both models honest: feed data is shown as sent, and only the site's own races
 * take money.
 */
const GreyhoundBoard: React.FC = () => {
  const [mode, setMode] = useState<Mode>('feed');

  return (
    <div className="min-h-screen bg-[#333333] pb-6 text-brand-text">
      <header className="border-b border-brand-divider bg-[#3b3b3b]">
        <div className="mx-auto flex max-w-[1400px] flex-wrap items-center gap-x-3 gap-y-1 px-2 py-1.5">
          <a
            href="/"
            className="rounded border border-brand-divider px-2 py-0.5 text-[11px] font-bold text-brand-textMuted hover:text-white"
          >
            ← Kthehu
          </a>
          <h1 className="text-[13px] font-bold text-white">Greyhound Race</h1>
          <div className="flex gap-1">
            {(
              [
                ['feed', 'Feed live'],
                ['server', 'Kredia'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setMode(key)}
                className={cn(
                  'h-6 rounded border px-2 text-[10px] font-bold transition-colors',
                  mode === key
                    ? 'border-orange-500 bg-orange-600 text-white'
                    : 'border-brand-divider text-brand-textMuted hover:text-white',
                )}
              >
                {label}
              </button>
            ))}
          </div>
          <p className="ml-auto hidden text-[9px] text-brand-textMuted sm:block">
            {mode === 'feed' ? 'Të dhënat siç vijnë nga feed-i' : 'Garat e faqes · bastet nga kredia jote'}
          </p>
        </div>
      </header>

      {mode === 'feed' ? <FeedRaceTerminal /> : <ServerRaceTerminal />}
    </div>
  );
};

export default GreyhoundBoard;
