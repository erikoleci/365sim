import { funFetch } from "../funFetch";
import { useEffect, useRef, useState } from "react";
import { Button } from "./Button";
import { WinBurst } from "./WinBurst";
import { AutoBet } from "./AutoBet";
import { MIN_BET_CENTS, MAX_BET_CENTS } from "../games/limits";
import { pts, ptsFromUnits } from "../format";

const SUSPENSE_MS = 900;

type LastRoll = {
  won: boolean;
  targetMultiplier: number;
  rolledCrashPoint: number;
  payoutCents: number;
  betCents: number;
};

export function LimboGame({
  lobbyId,
  balanceCents,
}: {
  lobbyId: string;
  balanceCents: number;
}) {
  const [betDollars, setBetDollars] = useState("1");
  const [targetMultiplier, setTargetMultiplier] = useState("2.00");
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<LastRoll | null>(null);
  const [displayMultiplier, setDisplayMultiplier] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [phase, setPhase] = useState<"idle" | "rolling" | "settled">("idle");
  const hopRef = useRef<number | null>(null);
  const settleRef = useRef<number | null>(null);

  const target = Math.max(1.01, Math.min(1000, parseFloat(targetMultiplier) || 0));
  // Win chance under 99% RTP Crash formula: 99/(target*100) × 100
  const winChancePct = (99 / target);

  useEffect(() => {
    return () => {
      if (hopRef.current) clearInterval(hopRef.current);
      if (settleRef.current) clearTimeout(settleRef.current);
    };
  }, []);

  async function roll(): Promise<boolean> {
    const betCents = Math.round(parseFloat(betDollars || "0") * 100);
    if (!betCents || betCents < MIN_BET_CENTS) {
      setError(`Minimum bet is ${pts(MIN_BET_CENTS)} pts`);
      return false;
    }
    if (betCents > MAX_BET_CENTS) {
      setError(`Max bet is ${pts(MAX_BET_CENTS)} pts per roll`);
      return false;
    }
    if (betCents > balanceCents) {
      setError("Insufficient balance");
      return false;
    }
    setBusy(true);
    setError(null);
    setLast(null);
    setPhase("rolling");

    // Slot-machine cycle of random multipliers during suspense
    if (hopRef.current) clearInterval(hopRef.current);
    hopRef.current = window.setInterval(() => {
      // bias toward small numbers like Crash distribution
      const r = Math.random();
      setDisplayMultiplier(Math.max(1, 99 / (r * 100)));
    }, 60);

    const fetchPromise = funFetch("/api/games/limbo/play", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        lobbyId,
        betCents,
        targetMultiplier: target,
      }),
    });

    const [res] = await Promise.all([
      fetchPromise,
      new Promise((r) => {
        settleRef.current = window.setTimeout(r, SUSPENSE_MS);
      }),
    ]);

    if (hopRef.current) clearInterval(hopRef.current);

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setError(body.error ?? "roll failed");
      setBusy(false);
      setPhase("idle");
      return false;
    }
    const data = (await res.json()) as Omit<LastRoll, "betCents">;
    setDisplayMultiplier(data.rolledCrashPoint);
    setLast({ ...data, betCents });
    setPhase("settled");
    setBusy(false);
    return true;
  }

  const shown = displayMultiplier ?? 1.0;
  const numberColor = !last
    ? phase === "rolling"
      ? "text-white"
      : "text-rush-muted"
    : last.won
      ? "text-rush-accent"
      : "text-red-300";

  return (
    <div className="w-full max-w-md space-y-5 rounded-lg bg-rush-panel p-6">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-bold">🌙 Limbo</h2>
        <div className="text-xs text-rush-muted">
          Win chance{" "}
          <span className="text-white tabular-nums">{winChancePct.toFixed(2)}%</span>
        </div>
      </div>

      {/* Big multiplier display */}
      <div
        className={`relative flex h-32 items-center justify-center rounded-md border border-rush-bg transition-all ${
          phase === "settled"
            ? last?.won
              ? "ring-2 ring-rush-accent shadow-[0_0_24px_rgba(0,231,1,0.35)]"
              : "ring-2 ring-red-500"
            : ""
        }`}
      >
        <WinBurst
          trigger={last && last.won ? `${phase}-${last.targetMultiplier}-${last.rolledCrashPoint}` : false}
          intensity={last && last.won && last.targetMultiplier >= 5 ? 1.8 : 1}
        />
        <div
          className={`text-6xl font-black tabular-nums transition-colors ${numberColor}`}
          style={{
            textShadow:
              phase === "settled" && last?.won
                ? "0 0 24px rgba(0,231,1,0.45)"
                : undefined,
          }}
        >
          {shown.toFixed(2)}x
        </div>
      </div>

      {/* Target multiplier */}
      <div>
        <div className="mb-1 flex items-baseline justify-between">
          <p className="text-xs uppercase tracking-wider text-rush-muted">
            Target multiplier
          </p>
          <p className="text-[10px] text-rush-muted">
            payout{" "}
            <span className="tabular-nums text-rush-accent">
              {ptsFromUnits((parseFloat(betDollars || "0") || 0) * target)} pts
            </span>{" "}
            if rolled ≥ target
          </p>
        </div>
        <input
          className="w-full rounded-md bg-rush-bg px-3 py-2 tabular-nums text-white outline-none ring-1 ring-transparent focus:ring-rush-accent/60 transition"
          type="number"
          min="1.01"
          max="1000"
          step="0.10"
          value={targetMultiplier}
          disabled={busy}
          onChange={(e) => setTargetMultiplier(e.target.value)}
        />
      </div>

      {/* Bet */}
      <div>
        <div className="mb-1 flex items-baseline justify-between">
          <p className="text-xs uppercase tracking-wider text-rush-muted">Bet</p>
          <p className="text-[10px] text-rush-muted">
            Max{" "}
            <span className="tabular-nums text-rush-secondary">
              {pts(MAX_BET_CENTS)} pts
            </span>{" "}
            / roll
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
                Math.max(
                  MIN_BET_CENTS / 100,
                  parseFloat(betDollars || "1") / 2
                ).toFixed(2)
              )
            }
            className="rounded-md bg-rush-bg px-3 text-xs font-semibold text-rush-secondary transition hover:bg-rush-bg/70 active:scale-95 disabled:opacity-50"
          >
            ½
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              setBetDollars(
                Math.min(
                  MAX_BET_CENTS / 100,
                  Math.min(balanceCents, MAX_BET_CENTS) / 100,
                  parseFloat(betDollars || "1") * 2
                ).toFixed(2)
              )
            }
            className="rounded-md bg-rush-bg px-3 text-xs font-semibold text-rush-secondary transition hover:bg-rush-bg/70 active:scale-95 disabled:opacity-50"
          >
            2×
          </button>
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

      <Button onClick={roll} disabled={busy} className="w-full">
        {busy ? "Rolling…" : "Roll"}
      </Button>
      <AutoBet onPlay={roll} pauseMs={200} />

      {error && <p className="text-sm text-red-400">{error}</p>}
      {last && !error && (
        <div
          className={`rounded-md px-3 py-2 text-center text-sm font-semibold ${
            last.won
              ? "bg-rush-accent/10 text-rush-accent"
              : "bg-red-500/10 text-red-300"
          }`}
        >
          {last.won
            ? `Hit ${last.targetMultiplier.toFixed(2)}x · +${pts(last.payoutCents)} pts`
            : `Rolled ${last.rolledCrashPoint.toFixed(2)}x · target was ${last.targetMultiplier.toFixed(2)}x`}
        </div>
      )}
    </div>
  );
}
