# Free demo slots

Casino section "Demo falas": 63 free demo slots of Pragmatic Play, Play'n GO and SYNOT, opened through Exactplay's public launcher (no key, no cost). Terms: https://gameserver.exactplay.com/terms

- **No link with credits.** The games use the studio's own play money. The code never reads or writes a balance. Exactplay's terms forbid real-money use, and its demo credits cannot be exchanged. Do not connect these games to 365sim credits.
- **Who sees them:** super admin → Casino → "Kush i sheh demot" (kv `casino_demo_access`: off / super / all, default super). The casino itself must be open too.
- **The list** is fixed in `server/demoslots/games.json`. On 2026-12-28 each game opened in Chrome at desktop and phone size, inside a frame. A real spin was made in one game per studio, not in all of them.
- **Page policy:** `frame-src` names the launcher and the studios' hosts from the same file. If a studio changes host, its games stop opening until the host is added.
- **Left out:** games not served by the studio itself or tied to another operator (Novomatic, NetEnt, Gamomat, Light & Wonder, Playtech), refused in our test location (Amusnet), not allowed in a frame (Wazdan, Blueprint), refused on play (BGaming, 403).
- **Risks:** the games belong to the studios. Exactplay states no endorsement by them, does not guarantee the rights, and feeds can stop at any time. 18+ and local law are the site's responsibility. If a studio asks, set the switch to "Askush" and remove its lines from the list.
