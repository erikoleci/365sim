import { NextRequest, NextResponse } from "../../../shims/server";
import { requireSession } from "../../../shims/server";
import { getServiceSupabase } from "../../../shims/server";
import { lobbyIsActive } from "../../../shims/server";
import { crateOutcome, DIFFICULTIES, Difficulty } from "../../../games/crateRun";
import { MIN_BET_CENTS, MAX_BET_CENTS } from "../../../games/limits";
import { publishLobby } from "../../../shims/server";
import { maybeBustPlayer } from "../../../shims/server";

export async function POST(req: NextRequest) {
  let session;
  try {
    session = await requireSession();
  } catch (resp) {
    return resp as Response;
  }
  const body = (await req.json().catch(() => ({}))) as {
    lobbyId?: string;
    betCents?: number;
    difficulty?: Difficulty;
  };
  if (!body.lobbyId || !body.betCents || !body.difficulty) {
    return NextResponse.json({ error: "missing fields" }, { status: 400 });
  }
  if (!DIFFICULTIES.includes(body.difficulty)) {
    return NextResponse.json({ error: "invalid difficulty" }, { status: 400 });
  }
  if (body.betCents < MIN_BET_CENTS || body.betCents > MAX_BET_CENTS) {
    return NextResponse.json({ error: "bet out of range" }, { status: 400 });
  }

  const supabase = getServiceSupabase();

  // Only place bets while the round is live — not in the waiting room
  // (pre-round balance padding) or after it has ended.
  if (!(await lobbyIsActive(supabase, body.lobbyId))) {
    return NextResponse.json({ error: "round not active" }, { status: 409 });
  }
  const identifier = session.kind === "guest" ? session.nickname : session.username;
  const { data: seat } = await supabase
    .from("lobby_players")
    .select("id, is_busted, lobby_id")
    .eq("lobby_id", body.lobbyId)
    .eq("nickname", identifier)
    .single();
  if (!seat) return NextResponse.json({ error: "not in lobby" }, { status: 403 });
  if (seat.is_busted) return NextResponse.json({ error: "busted" }, { status: 409 });

  const { data: afterDeduct, error: dedErr } = await supabase.rpc("deduct_balance", {
    p_player_id: seat.id,
    p_amount_cents: body.betCents,
  });
  if (dedErr) return NextResponse.json({ error: dedErr.message }, { status: 500 });
  if (afterDeduct === null)
    return NextResponse.json({ error: "insufficient balance" }, { status: 409 });

  const result = crateOutcome({
    difficulty: body.difficulty,
    betCents: body.betCents,
  });

  let finalBalance = afterDeduct as number;
  if (result.payoutCents > 0) {
    const { data: bumped } = await supabase.rpc("credit_balance", {
      p_player_id: seat.id,
      p_amount_cents: result.payoutCents,
    });
    finalBalance = bumped as number;
  }

  await supabase.from("bets").insert({
    lobby_id: seat.lobby_id,
    lobby_player_id: seat.id,
    game: "crate_run",
    bet_amount_cents: body.betCents,
    payout_cents: result.payoutCents,
    details: {
      difficulty: body.difficulty,
      tier: result.tier,
      color: result.color,
      multiplier: result.multiplier,
    },
  });
  await publishLobby(seat.lobby_id, {
    type: "balance_update",
    lobbyPlayerId: seat.id,
    balanceCents: finalBalance,
  });
  await maybeBustPlayer(seat.lobby_id, seat.id, finalBalance);
  return NextResponse.json({
    tier: result.tier,
    color: result.color,
    hex: result.hex,
    multiplier: result.multiplier,
    payoutCents: result.payoutCents,
    newBalanceCents: finalBalance,
  });
}
