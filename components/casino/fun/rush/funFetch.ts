/// <reference types="vite/client" />
// Takes the place of fetch() inside the games: the "request" is answered by the game's own handler, in the page.
import { NextRequest } from './shims/server';
type Handler = (req: NextRequest) => Promise<Response>;
const modules = import.meta.glob<{ POST: Handler }>('./api/**/route.ts');
export async function funFetch(url: string, init?: RequestInit): Promise<Response> {
  const load = modules[`${url.replace('/api/games/', './api/')}/route.ts`];
  if (!load) return new Response(JSON.stringify({ error: 'not found' }), { status: 404 });
  const { POST } = await load();
  return POST(new NextRequest(JSON.parse(String(init?.body ?? '{}'))));
}
