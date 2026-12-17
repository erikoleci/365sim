# Greyhound board (`/greyhound`)

Public page, but the race and the money belong to this site's own server:

- `GET /casino/live-dogs/state` → current race (round), the six traps with prices, the forecast
  matrix, the seconds of betting left, my open bets and **my balance**.
- `POST /casino/live-dogs/bet` → takes the stake from the signed-in player's balance inside a row
  lock and records the bet; the payout is credited back to the same balance when the race settles.

So the credits are the account's own credits, added by you in the casino admin tab. Nothing is
taken from other players and nothing is read from an outside provider.

## How a race works

`server/liveDogs.js` owns the cycle: a shared race every 40 s with 25 s of betting. The finishing
order is drawn on the server (`drawOrder`, stored in `kv_store` per round), so every player watching
the same round sees the same winner, and the settle step (`settle`) pays win bets and forecast
(`F<first>-<second>`) bets at the prices shown before the off.

The browser only draws the race: `components/casino/DogTrack.tsx` puts the six greyhounds over the
local track video (`public/casino/dogs/track-s.mp4` + `run1..6.webp`), driven by the order the
server sends. No stream or feed is taken from another site.

## Files

```
components/greyhound/GreyhoundBoard.tsx   the page: clock, track, win + forecast markets, stake, place bet
components/casino/DogTrack.tsx            reused race view (sprite + track video)
components/casino/StakeInput.tsx          reused stake field
services/api.ts                           casinoLiveDogsState / casinoLiveDogsBet
server/liveDogs.js                        race engine: runnersFor, draw, settle, forecastFor
server/routes/casino.js                   registerLiveRace({ path: 'live-dogs' })
index.tsx                                 routes /greyhound to the board before the sign-in gate
```

## If the casino is closed for a player

`server/routes/casino.js` guards every casino route with `requireAuth` and the casino-access check,
so a player who may not open the casino also cannot bet on the dogs. The board itself is readable to
a signed-in user; without a session it shows the "hyr në llogari" card instead of a balance.
