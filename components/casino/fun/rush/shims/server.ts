// The games of github.com/vafc21/rush (MIT) were written for a Next.js server and a database. Here the same handlers run in the
// page, on free coins only: these small stand-ins replace the web framework, the session and the database.
// Nothing in this folder talks to the 365sim server or knows about the lek / euro balance.
import { getCoins, setCoins } from '../../coins';

export class NextRequest { constructor(private body: unknown) {} async json(): Promise<any> { return this.body; } }
export const NextResponse = { json: (data: unknown, init?: { status?: number }) => new Response(JSON.stringify(data), { status: init?.status ?? 200, headers: { 'Content-Type': 'application/json' } }) };

const ME = 'fun-player';
export const LOBBY = 'fun';
type Session = { kind: 'guest'; nickname: string } | { kind: 'user'; username: string };
export async function requireSession(): Promise<Session> { return { kind: 'guest', nickname: ME }; }
export async function lobbyIsActive(..._a: unknown[]) { return true; }
export async function publishLobby(..._a: unknown[]) { /* single player: nobody to tell */ }
export async function maybeBustPlayer(..._a: unknown[]) { return false; }

type Row = Record<string, any>;
const bets = new Map<string, Row>();
let nextId = 1;
const read = (table: string, id?: string): Row | null => (table === 'bets' ? (id && bets.get(id)) || null : { id: ME, lobby_id: LOBBY, nickname: ME, is_busted: false, balance_cents: getCoins() });

class Query implements PromiseLike<{ data: any; error: { message: string } | null }> {
  private id?: string; private patch?: Row; private row?: Row;
  constructor(private table: string) {}
  select(_c?: string) { return this; }
  eq(col: string, v: unknown) { if (col === 'id') this.id = String(v); return this; }
  insert(row: Row) { this.row = row; return this; }
  update(patch: Row) { this.patch = patch; return this; }
  single() { return this; }
  private run() {
    if (this.row) {
      const row: Row = { ...this.row, id: `b${nextId++}` };
      bets.set(row.id, row);
      if (bets.size > 200) bets.delete(bets.keys().next().value as string);
      return { data: row, error: null };
    }
    const cur = read(this.table, this.id);
    if (this.patch && cur && this.table === 'bets') Object.assign(cur, this.patch);
    return { data: cur ? { ...cur } : null, error: null };
  }
  then<A, B>(ok?: ((v: { data: any; error: { message: string } | null }) => A | PromiseLike<A>) | null, bad?: ((e: unknown) => B | PromiseLike<B>) | null): PromiseLike<A | B> {
    return Promise.resolve().then(() => this.run()).then(ok, bad);
  }
}

export function getServiceSupabase() {
  return {
    from: (table: string) => new Query(table),
    async rpc(fn: string, a: { p_player_id: string; p_amount_cents: number }): Promise<{ data: any; error: { message: string } | null }> {
      const have = getCoins();
      if (fn === 'deduct_balance') { if (have < a.p_amount_cents) return { data: null, error: null }; setCoins(have - a.p_amount_cents); } else setCoins(have + a.p_amount_cents);
      return { data: getCoins(), error: null };
    },
  };
}
