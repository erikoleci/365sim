# Greyhound board

Public page: `/greyhound`. It renders before sign-in and never touches the sportsbook shell.

## Source of the card

The casino's greyhound product runs inside an external provider iframe and exposes no public feed,
so nothing can be read or embedded from it. The board therefore owns its own card:

- real GB/IE tracks with the distances and grades each one cards,
- meeting off times, one race every 12–16 minutes,
- six traps per race with fractional and decimal prices, plus forecast (1st–2nd) combinations,
- a one-second clock that opens the boxes, runs the field and publishes the finishing order,
- a settled race stays on the board for 25 s, then the track's next race replaces it.

Everything is derived from a seed (`track + date + race number`), so every viewer of the same
meeting sees the same runners and the same prices.

## Optional real feed

If you have an endpoint you are licensed to read, set it in `.env`:

```
VITE_GREYHOUND_FEED_URL=https://your-endpoint/races
```

The board then renders those meetings and prices, and the header badge reads `Feed live`.
Accepted shapes are flexible (`races` / `meetings` / `data` or a plain array; runners under
`runners` / `dogs` / `traps`; prices as decimal or as a fraction such as `11/4`; off times as epoch
seconds, epoch milliseconds or ISO). Anything unreadable leaves the local card in place.

## Files

```
utils/greyhound/types.ts    Race, Runner, ForecastPair
utils/greyhound/tracks.ts   tracks, distances, grades, off-time gaps
utils/greyhound/odds.ts     win market, forecast market, fractional prices
utils/greyhound/card.ts     seeded race card, one-second advance, renewal
utils/greyhound/feed.ts     optional feed reader (normalises any accepted shape)
components/greyhound/GreyhoundBoard.tsx   the page: filters, cards, clock
components/greyhound/RaceCard.tsx         one race card
components/greyhound/RaceMarkets.tsx      win + forecast markets for a race
```

## Note on other providers

The main sports feed (LondonPro365) and the secondary ones (1-3plus.org, 1xBet, 365Scores) carry
football only in this repo; none of them supplies greyhound races. That is why the greyhound board
runs on its own card unless a licensed greyhound feed is configured.
