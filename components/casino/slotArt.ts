// Real slot artwork, when it exists. Pictures live in public/slots/sym/<game id>/<SYMBOL KEY>.<ext> (+ optional bg.<ext>) and are
// listed in public/slots/sym/manifest.json (made by `node scripts/slotArtManifest.mjs`). A game or symbol without a picture keeps the
// emoji drawing, so art can be added game by game without breaking anything.
const art = new Map<string, string>(); // symbol as the game shows it (emoji) -> picture url
export interface ArtInfo { keys: string[]; ext: string; bg?: boolean; logo?: boolean }
let manifest: Record<string, ArtInfo> | null = null;

export const getArt = (symbol: string): string | undefined => art.get(symbol);
export const clearSlotArt = () => { art.clear(); };
/** Artwork for a machine that is not in the manifest (the classic Super Slots): symbol as drawn (emoji) -> picture url. */
export const registerSlotArt = (pictures: Record<string, string>) => { for (const [symbol, url] of Object.entries(pictures)) art.set(symbol, url); };

/** What pictures a slot has (null = none, or the list could not be read). */
export async function slotArtInfo(id: string): Promise<ArtInfo | null> {
  for (let n = 0; !manifest && n < 6; n += 1) { // the site may be starting again, or the phone lost the signal for a moment
    if (n) await new Promise((ok) => setTimeout(ok, 700 * 2 ** (n - 1)));
    try { const r = await fetch('/slots/sym/manifest.json', { cache: 'no-cache' }); if (r.ok) manifest = await r.json(); } catch { manifest = null; }
  }
  return manifest?.[id] ?? null;
}
