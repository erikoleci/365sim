import { funFetch } from "../funFetch";
import { useState } from "react";
import { Button } from "./Button";
import { AutoBet } from "./AutoBet";
import { WinBurst } from "./WinBurst";
import { MIN_BET_CENTS, MAX_BET_CENTS } from "../games/limits";
import { pts } from "../format";
import {
  POOL_SIZE,
  MIN_PICKS,
  MAX_PICKS,
  paytableFor,
} from "../games/keno";

type LastDraw = {
  drawn: number[];
  matched: number[];
  multiplier: number;
  payoutCents: number;
  betCents: number;
};

export function KenoGame({
  lobbyId,
  balanceCents,
}: {
  lobbyId: string;
  balanceCents: number;
}) {
  const [betDollars, setBetDollars] = useState("1");
  const [picks, setPicks] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [last, setLast] = useState<LastDraw | null>(null);
  // Match result is shown only after the balls finish lighting up.
  const [revealed, setRevealed] = useState(false);

  function togglePick(n: number) {
    if (busy) return;
    setLast(null);
    setPicks((p) => {
      if (p.includes(n)) return p.filter((x) => x !== n);
      if (p.length >= MAX_PICKS) return p;
      return [...p, n];
    });
  }

  async function play(): Promise<boolean> {
    if (picks.length < MIN_PICKS) {
      setError(`Pick at least ${MIN_PICKS} number`);
      return false;
    }
    const betCents = Math.round(parseFloat(betDollars || "0") * 100);
    if (!betCents || betCents < MIN_BET_CENTS) {
      setError(`Minimum bet is ${pts(MIN_BET_CENTS)} pts`);
      return false;
    }
    if (betCents > MAX_BET_CENTS) {
      setError(`Max bet is ${pts(MAX_BET_CENTS)} pts per draw`);
      return false;
    }
    if (betCents > balanceCents) {
      setError("Insufficient balance");
      return false;
    }
    setBusy(true);
    setError(null);
    setRevealed(false);
    const res = await funFetch("/api/games/keno/play", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lobbyId, betCents, picks }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError(body.error ?? "play failed");
      setBusy(false);
      return false;
    }
    const data = (await res.json()) as Omit<LastDraw, "betCents">;
    setLast({ ...data, betCents });
    // Wait for the balls to finish lighting up before showing the result.
    await new Promise((r) => setTimeout(r, 850));
    setRevealed(true);
    setBusy(false);
    return true;
  }

  const paytable = picks.length > 0 ? paytableFor(picks.length) : null;

  return (
    <div className="w-full max-w-md space-y-4 rounded-lg bg-rush-panel p-6">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-bold">🎱 Keno</h2>
        <div className="text-xs text-rush-muted">
          {picks.length} / {MAX_PICKS} picked
        </div>
      </div>

      {/* 8×5 grid of numbers 1-40 */}
      <div className="relative grid grid-cols-8 gap-1">
        <WinBurst
          trigger={revealed && last && last.payoutCents > last.betCents ? `${last.drawn.join("")}` : false}
          intensity={last && last.payoutCents > last.betCents * 5 ? 1.8 : 1}
        />
        {Array.from({ length: POOL_SIZE }, (_, i) => {
          const n = i + 1;
          const isPicked = picks.includes(n);
          const isMatched = last && last.matched.includes(n);
          const isDrawn = last && last.drawn.includes(n);
          // Position in the draw order — used to light the balls up one by
          // one for a suspenseful reveal instead of all at once.
          const drawIdx = last ? last.drawn.indexOf(n) : -1;
          let cls = "bg-rush-bg text-rush-secondary hover:bg-rush-accent/20 cursor-pointer";
          if (last) {
            cls = "bg-rush-bg/40 text-rush-muted/50 cursor-default";
            if (isMatched) cls = "bg-rush-accent/40 text-rush-accent ring-1 ring-rush-accent";
            else if (isPicked) cls = "bg-red-500/20 text-red-300";
            else if (isDrawn) cls = "bg-rush-brand/20 text-rush-brand";
          } else if (isPicked) {
            cls = "bg-rush-accent text-rush-bg";
          }
          return (
            <button
              key={n}
              disabled={busy || last !== null}
              onClick={() => togglePick(n)}
              className={`h-10 rounded-md text-sm font-bold tabular-nums transition-all active:scale-95 ${cls}`}
              style={
                drawIdx >= 0
                  ? {
                      animation: "rush-pop 280ms ease-out both",
                      animationDelay: `${drawIdx * 55}ms`,
                    }
                  : undefined
              }
            >
              {n}
            </button>
          );
        })}
      </div>

      {/* Paytable preview — kept visible during a draw too so the layout
          (and the Stop button during auto-bet) doesn't jump each round. */}
      {paytable && (
        <div className="rounded-md bg-rush-bg p-2">
          <p className="mb-1 text-[10px] uppercase tracking-wider text-rush-muted">
            Paytable (matches → multi)
          </p>
          <div className="flex flex-wrap gap-1 text-[10px] tabular-nums">
            {paytable.map((m, i) => (
              <div
                key={i}
                className={`rounded px-1.5 py-0.5 ${
                  m >= 10 ? "bg-rush-accent/30 text-rush-accent" : m >= 1 ? "bg-rush-bg/60 text-rush-secondary" : "bg-rush-bg/30 text-rush-muted"
                }`}
              >
                {i} → {m}x
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Bet */}
      <div>
        <div className="mb-1 flex items-baseline justify-between">
          <p className="text-xs uppercase tracking-wider text-rush-muted">Bet</p>
          <p className="text-[10px] text-rush-muted">
            Max{" "}
            <span className="tabular-nums text-rush-secondary">
              {pts(MAX_BET_CENTS)} pts
            </span>
          </p>
        </div>
        <div className="flex gap-2">
          <input
            className="flex-1 rounded-md bg-rush-bg px-3 py-2 tabular-nums text-white outline-none ring-1 ring-transparent focus:ring-rush-accent/60 transition"
            type="number"
            min={MIN_BET_CENTS / 100}
            max={MAX_BET_CENTS / 100}
            step="0.50"
            value={betDollars}
            disabled={busy}
            onChange={(e) => setBetDollars(e.target.value)}
          />
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              setBetDollars(
                (Math.min(balanceCents, MAX_BET_CENTS) / 100).toFixed(2)
              )
            }
            className="rounded-md bg-rush-brand/15 px-3 text-xs font-bold text-rush-brand transition hover:bg-rush-brand/25 active:scale-95 disabled:opacity-50"
          >
            Max
          </button>
        </div>
      </div>

      {!last ? (
        <Button onClick={play} disabled={busy || picks.length === 0} className="w-full">
          {busy ? "Drawing…" : picks.length === 0 ? "Pick numbers first" : "Draw"}
        </Button>
      ) : (
        <Button
          onClick={() => {
            setLast(null);
            setPicks([]);
          }}
          variant="secondary"
          className="w-full"
        >
          New draw
        </Button>
      )}
      <AutoBet
        onPlay={async () => {
          // Auto-bet re-runs the draw against the current picks. Clear
          // the previous result first so the UI updates between draws.
          if (last) setLast(null);
          return play();
        }}
        pauseMs={300}
      />

      {error && <p className="text-sm text-red-400">{error}</p>}
      {last && revealed && (
        <div
          className={`space-y-1 rounded-md px-3 py-2 text-center text-sm font-semibold ${
            last.payoutCents > 0
              ? "bg-rush-accent/10 text-rush-accent"
              : "bg-red-500/10 text-red-300"
          }`}
        >
          <div>
            {last.matched.length} / {picks.length} matched · {last.multiplier}x
          </div>
          <div>
            {last.payoutCents >= last.betCents
              ? `+${pts(last.payoutCents - last.betCents)} pts`
              : `-${pts(last.betCents - last.payoutCents)} pts`}
          </div>
        </div>
      )}
    </div>
  );
}
