import { NextRequest, NextResponse } from "../../../shims/server";
import { requireSession } from "../../../shims/server";
import { getServiceSupabase } from "../../../shims/server";
import { performAction } from "../handler";

export async function POST(req: NextRequest) {
  let session;
  try {
    session = await requireSession();
  } catch (resp) {
    return resp as Response;
  }
  const body = (await req.json().catch(() => ({}))) as {
    betId?: string;
    action?: "hit" | "stand" | "double";
  };
  if (!body.betId || !body.action) return NextResponse.json({ error: "missing fields" }, { status: 400 });
  if (!["hit", "stand", "double"].includes(body.action)) {
    return NextResponse.json({ error: "invalid action" }, { status: 400 });
  }

  const supabase = getServiceSupabase();
  const identifier = session.kind === "guest" ? session.nickname : session.username;
  const { data: bet } = await supabase.from("bets").select("lobby_id").eq("id", body.betId).single();
  if (!bet) return NextResponse.json({ error: "bet not found" }, { status: 404 });
  const { data: seat } = await supabase
    .from("lobby_players")
    .select("id")
    .eq("lobby_id", bet.lobby_id)
    .eq("nickname", identifier)
    .single();
  if (!seat) return NextResponse.json({ error: "not your bet" }, { status: 403 });

  try {
    const result = await performAction({
      lobbyPlayerId: seat.id,
      betId: body.betId,
      action: body.action,
    });
    return NextResponse.json(result);
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "internal" },
      { status: 409 }
    );
  }
}
