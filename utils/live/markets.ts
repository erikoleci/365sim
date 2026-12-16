import type { MarketGroup, Match } from './types';

/**
 * Builds every displayed market for a match. `id` values match `OddsBook`
 * keys so price flashes can be resolved from a single lookup table.
 */
export function buildMarketGroups(match: Match): MarketGroup[] {
  const { odds } = match;
  const overGoals = match.status === 'finished' ? 2.5 : 2.5;

  return [
    {
      id: '1x2',
      label: 'Rezultati final',
      columns: 3,
      selections: [
        { id: 'home', label: '1', hint: match.home.short, price: odds.home },
        { id: 'draw', label: 'X', hint: 'Barazim', price: odds.draw },
        { id: 'away', label: '2', hint: match.away.short, price: odds.away },
      ],
    },
    {
      id: 'ou',
      label: 'Gola',
      columns: 2,
      selections: [
        { id: 'over25', label: 'Më shumë', hint: `${overGoals.toFixed(1)}`, price: odds.over25 },
        { id: 'under25', label: 'Më pak', hint: `${overGoals.toFixed(1)}`, price: odds.under25 },
      ],
    },
    {
      id: 'btts',
      label: 'Të dyja shënojnë',
      columns: 2,
      selections: [
        { id: 'bttsYes', label: 'Po', hint: 'GG', price: odds.bttsYes },
        { id: 'bttsNo', label: 'Jo', hint: 'NG', price: odds.bttsNo },
      ],
    },
    {
      id: 'next',
      label: 'Goli tjetër',
      columns: 3,
      selections: [
        { id: 'nextHome', label: '1', hint: match.home.short, price: odds.nextHome },
        { id: 'nextNone', label: 'Pa gol', hint: '0', price: odds.nextNone },
        { id: 'nextAway', label: '2', hint: match.away.short, price: odds.nextAway },
      ],
    },
    {
      id: 'corners',
      label: 'Kënde',
      columns: 2,
      selections: [
        { id: 'cornersOver', label: 'Më shumë', hint: odds.cornersLine.toFixed(1), price: odds.cornersOver },
        { id: 'cornersUnder', label: 'Më pak', hint: odds.cornersLine.toFixed(1), price: odds.cornersUnder },
      ],
    },
    {
      id: 'cards',
      label: 'Kartonë',
      columns: 2,
      selections: [
        { id: 'cardsOver', label: 'Më shumë', hint: odds.cardsLine.toFixed(1), price: odds.cardsOver },
        { id: 'cardsUnder', label: 'Më pak', hint: odds.cardsLine.toFixed(1), price: odds.cardsUnder },
      ],
    },
  ];
}

export const compactMarkets = (match: Match) => ({
  oneXtwo: [
    { key: 'home' as const, price: match.odds.home },
    { key: 'draw' as const, price: match.odds.draw },
    { key: 'away' as const, price: match.odds.away },
  ],
  goals: { over: match.odds.over25, under: match.odds.under25 },
  corners: { over: match.odds.cornersOver, under: match.odds.cornersUnder, line: match.odds.cornersLine },
  cards: { over: match.odds.cardsOver, under: match.odds.cardsUnder, line: match.odds.cardsLine },
});
