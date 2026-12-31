import type * as api from '../../../services/api';

// The words of the model games: the short facts of the opening screen, the rules, and what the free spins do.
type M = Record<api.SlotModel, string>;
export const modelFacts = (g: api.VideoSlotInfo): string[] => {
  const s = g.shape; const size = s ? (new Set(s).size > 1 ? s.join('-') : `${s.length} × ${s[0]}`) : g.model === 'sky' ? '5 × 3 to 6' : `${g.reels} × 2-6`;
  const how: Record<api.SlotModel, string[]> = {
    cluster: ['Groups of 5+', 'Falling symbols'], ways: [`${(g.shape ?? []).reduce((x, y) => x * y, 1)} ways`, 'No lines'], diamond: ['720 ways', 'No lines'], coins: [`${g.lines} lines`, 'Four jackpots'], shifting: ['Up to 46,656 ways', 'Reels change every spin'],
    wheel: ['One line', 'Prize wheel'], walking: [`${g.lines} lines`, 'Walking wilds'], both: [`${g.lines} lines`, 'Pays from both sides'], collect: [`${g.lines} lines`, 'Collect and upgrade'], pick: [`${g.lines} lines`, 'Open 3 of 12'],
    blast: ['Groups of 5+', 'Bombs and colour balls'],
    heads: ['Groups of 5+', 'Cut seven heads'], flight: [`${g.lines} lines`, 'The fairy leaves wilds'], bubbles: ['1024 ways', 'Bubbles up to ×10'], castle: [`${g.lines} lines`, 'Build and multiply'], hole: ['1024 ways', 'The hole swallows'],
    forge: ['Groups of 3+', 'Melt and upgrade'], ages: ['1024 ways', 'Four ages up to ×5'], glass: ['1024 ways', `Breaks up to ×${g.rules?.freeLadder?.slice(-1)[0] ?? 15}`], twin: ['Two boards', 'Both pay: double'], monster: [`${g.lines} lines`, 'Four monsters'],
    map: [`${g.lines} lines`, '14 islands'], magnet: ['Groups of 5+', 'The magnet pulls'], sky: ['Up to 7776 ways', 'Growing reels'], storm: ['Groups of 5+', 'Stripes and bombs'], empire: ['Groups of 8+', 'Lightning up to ×100'], giant: ['One line', 'Second chances'], rings: ['Five rays', 'The rings move on'], mega: [`${g.lines} lines`, 'Giant 3 × 3 symbols'], tower: ['Five lines', 'Lift to the jackpot'],
    book: [`${g.lines} lines`, 'The book opens reels'], lock: [`${g.lines} lines`, 'Lock and spin'], shots: [`${g.lines} lines`, 'Lucky hits'], linked: [g.lines > 1 ? `${g.lines} lines` : 'All ways pay', 'Linked reels'], split: ['All ways pay', 'Symbols split'], swap: [`${g.lines} lines`, 'Reels change places'], sticky: [`${g.lines} lines`, 'Sticky wilds'], purge: [`${g.lines} lines`, 'Small symbols leave'], nudge: [`${g.lines} lines`, 'Reels nudge'], wheels: [`${g.lines} lines`, 'Prize wheel'], cash: [`${g.lines} lines`, 'Collect the cash'], mystery: [`${g.lines} lines`, 'Mystery symbols'], spots: [`${g.lines} lines`, `Places up to ×${g.rules?.top}`], multiwild: [`${g.lines} lines`, 'Wilds with multipliers'], anywhere: [`${g.lines} lines`, 'Pays anywhere on a line'], shuffle: [`${g.lines} lines`, 'The board is mixed'], stampede: [`${g.lines} lines`, 'Whole reels alike'], kicks: [`${g.lines} lines`, 'Penalty kicks'], combo: [`${g.lines} lines`, 'Win and spin again'], heroes: [`${g.lines} lines`, 'Four helpers'],
  };
  return [size, ...how[g.model!]];
};

export const freeNoteOf = (game: api.VideoSlotInfo): string => {
  const rules = game.rules!; const own: Partial<M> = {
    cluster: 'Every fall raises the multiplier', collect: `Every ${rules.need} ${game.scatterName.toLowerCase()}s collected upgrade a symbol`, heads: 'Every fall raises the multiplier, it starts at ×2', flight: 'The fairy flies in every spin', bubbles: 'One to three bubbles in every spin',
    castle: `Every tower symbol is a floor, every floor raises the multiplier. ${rules.need} floors: one more spin`, ages: 'Four ages: ×1, ×2, ×3, ×5', glass: `Breaks in a row: ${(rules.freeLadder ?? []).map((x) => `×${x}`).join(' ')}`, twin: 'The night shows the same as the day', monster: 'Every win hits the monster', sky: 'The reels start with four rows',
    storm: `Explosions in a row: ${(rules.ladder ?? []).map((x) => `×${x}`).join(' ')}`, empire: 'Lightning leaves multipliers up to ×100 in every spin', giant: 'Prizes start at ×2, every win raises the multiplier', rings: 'Two rings move on after every spin', mega: 'A giant symbol falls in every spin',
    book: 'One symbol is chosen, and it opens over its whole reels', linked: 'More reels are linked', split: 'Up to five symbols split in every spin', swap: 'Reels change places twice after every spin', sticky: 'Every wild stays until the end', purge: 'Every win takes the smallest symbol away', mystery: 'Mystery symbols in every spin', spots: `Winning places grow, up to ×${rules.top}`, multiwild: 'The wilds carry ×3, ×5 or ×10', stampede: 'Whole reels alike in every spin', cash: 'The collector may come in every spin', heroes: 'A legend helps in every spin', lock: 'Lock and spin, all prizes ×2', shots: 'Hits after almost every spin', nudge: 'More nudges, all prizes ×2', anywhere: 'All prizes ×2', shuffle: 'The board is mixed up to twice, all prizes ×2',
  };
  return own[game.model!] ?? [game.freeSpinMultiplier > 1 ? `Prizes ×${game.freeSpinMultiplier}` : '', rules.wildDouble ? 'Wins with a wild pay double' : '', rules.freeRise ? 'Every win raises the multiplier' : '', rules.freeWildReel !== null ? 'The middle reel is all wild' : ''].filter(Boolean).join(' · ');
};

export const howItPlays = (game: api.VideoSlotInfo): string => {
  const rules = game.rules!; const s = game.scatterName.toLowerCase(); const ladder = (l: number[] | null) => (l ?? []).map((x) => `×${x}`).join(', ');
  const ways = 'There are no lines: equal symbols on neighbouring reels from the left pay in any row. The prize is multiplied by the number of ways (the symbols on each reel multiplied).';
  const groups = 'Five or more equal symbols that touch each other (side by side or above) pay. They disappear, the others fall and new ones drop in, as long as there are wins.';
  const how: M = {
    cluster: `${groups}${rules.baseRise ? ' Every fall raises the multiplier by one, in normal spins too.' : ''}`,
    ways, diamond: 'The reels have 3, 4, 5, 4 and 3 places. Equal symbols on neighbouring reels from the left pay in any row; the prize is multiplied by the number of ways.',
    shifting: 'Every spin each reel shows 2 to 6 symbols. Equal symbols on neighbouring reels from the left pay in any row; the prize is multiplied by the number of ways.',
    coins: 'Six or more coins stay on the board and start the respins. You have three; every new coin gives the three back. At the end all coins are paid. A full board adds the GRAND jackpot.',
    wheel: `Three equal symbols on the line pay. The ${s} on the third reel turns the wheel, and the wheel always pays.`,
    walking: 'A wild stays, walks one reel to the left and gives a respin, until it has left the reels.', both: 'Lines pay from the left and from the right. A wild opens over its whole reel.',
    collect: `In the free spins every ${s} is collected. Each ${rules.need} of them turn the lowest symbol into the best one and add a free spin.`,
    pick: 'Three or more open a scene with twelve hidden prizes, and you open three of them. Four symbols double the prizes, five triple them. The prizes are shuffled, so every place has the same chance.',
    blast: `Five or more equal pieces that touch each other pay, disappear, and new ones fall in. A bomb beside a winning group clears the places around it. A colour ball takes every piece of the most common colour, and they are paid too. Every fall raises the multiplier by one, up to ×${rules.maxMult}.`,
    heads: `${groups} Every group that pays cuts one head of the dragon, and every ${s} on the board counts as one too. When all seven fall in the same round, ${rules.bonusSpins} free spins begin. Every round starts with seven heads.`,
    flight: `Lines pay from the left. Sometimes the fairy flies over the reels and leaves two to four wilds behind her; the board is paid after her flight.`,
    bubbles: `${ways} Bubbles that rise over the reels carry ×2, ×3, ×5 or ×10. Together they multiply the prize of the spin.`,
    castle: `Lines pay from the left. In the free spins every ${s} adds a floor to the castle, and every floor raises the multiplier by one, up to ×${rules.maxMult}. The towers you have finished stay on your screen as a souvenir; they do not change the chances.`,
    hole: `${ways} A ${s} swallows itself and the three smallest symbols, new ones fall in, and the multiplier rises by one, up to ×${rules.maxMult}.`,
    forge: `Three or more equal symbols that touch each other pay and melt into one symbol of the next value. The rest falls, and it goes on as long as something melts. An anvil on the board doubles the prizes of a melt and is used up.`,
    ages: `${ways} The free spins are a journey through four ages: the present, ancient Egypt, the middle ages and the future.`,
    glass: `${ways} Winning glass breaks, the rest falls and new pieces come in. Breaks in a row multiply more: ${ladder(rules.ladder)}.`,
    twin: 'Two boards of three reels turn together, the day on the left and the night on the right, with five lines each. When both pay in the same spin, all prizes are doubled.',
    monster: `Lines pay from the left. In the free spins every line that pays hits the monster once, a line with a wild twice. When it is beaten you get its prize and three more spins, and a stronger monster comes. After the fourth the hunt is over.`,
    map: `Lines pay from the left. Three or more ${s}s open the map with fourteen islands: every throw of 1 to 3 moves the ship, and the island where it stops is paid. Three symbols give five throws, four give six, five give seven. The treasure lies on the last island; the other prizes are shuffled.`,
    magnet: `${groups} When nothing pays (any more) and a ${s} is on the board, it pulls every piece of the most common symbol to itself, and they are paid.`,
    sky: `${ways} The reels start with three rows. Every win adds a row and gives a respin, up to six rows.`,
    storm: `${groups} A group of 7 or more also makes a striped candy that clears a whole row. A group of 10 or more makes a colour bomb that takes every piece of the most common colour, and they are paid too. Explosions in a row multiply more: ${ladder(rules.ladder)}.`,
    empire: `Eight or more equal symbols that touch each other pay, disappear, and new ones fall in. A giant wild of 2 × 2 or 3 × 3 places can fall on the board. Two wins in a round lead into the clouds, four to the throne, and there ${rules.bonusSpins} free spins begin.`,
    giant: `Three equal symbols on the line pay. When the first two reels are equal and nothing pays, the last reel sometimes turns once more by itself. A ${s} on the middle reel lights the stage: ${rules.bonusSpins} free spins.`,
    rings: `Every ray from the outside to the centre crosses three rings. Three equal symbols on a ray pay. Sometimes the inner ring moves on by one place after the stop, and all five rays are counted again.`,
    mega: `Lines pay from the left. Sometimes the three reels in the middle come together and one giant symbol falls on them: it counts as nine.`,
    tower: `Five lines pay from the left. Two or more ${s}s on the board call the golden lift: two start it on the first floor, every one more a floor higher. It climbs as far as luck takes it, and the floor where it stops is paid. On the tenth floor waits the jackpot.`,
    book: `Lines pay from the left. Three or more ${s}s start the free spins. The book then chooses one symbol, and whenever it lands on two reels or more it opens over those whole reels.`,
    lock: 'Lines pay from the left. The symbols of a win are locked, and all the other places turn again. This goes on as long as the prize grows, and the last board is paid.',
    shots: `Lines pay from the left. When nothing pays, some symbols may be hit: they turn into ${game.id === 'desert-explorer' ? 'one and the same symbol' : 'wilds'} and the board is paid again.`,
    linked: `${game.lines > 1 ? 'Lines pay from the left.' : ways} ${game.id === 'golden-lady' ? 'Sometimes a mirror stands in the middle, and the right reels show the same as the left ones.' : 'Neighbouring reels are often linked and show exactly the same symbols.'}`,
    split: `${ways} Sometimes a blade splits symbols, and each of them counts as two.`,
    swap: 'Seven reels, lines pay from the left. Sometimes two reels change places after the stop, and the board is paid once more.',
    sticky: 'Lines pay from the left. In the free spins every wild stays on its place until the last spin.',
    purge: 'Lines pay from the left. In the free spins every win takes the smallest symbol away for the rest of the round, up to four kinds.',
    nudge: 'Lines pay from the left. When nothing pays, a reel may slip down by one place, sometimes twice.',
    wheels: `Lines pay from the left. Three ${s}s turn the wheel once, four turn it twice, five three times. The wheel always pays.`,
    cash: `Lines pay from the left. Every ${s} carries an amount. When the ${game.wildName.toLowerCase()} lands on the last reel, it collects them all. Collecting three or more at once also gives ${rules.bonusSpins} free spins.`,
    mystery: 'Lines pay from the left. Sometimes covered places land together. They all open as the same symbol.',
    spots: `Lines pay from the left. In the free spins every place of a win gets a multiplier that grows with each win there, up to ×${rules.top}. The multipliers of the places in a win are added.`,
    multiwild: 'Lines pay from the left. Every wild carries a number, and a win is multiplied by all the wilds in it.',
    anywhere: 'Three or more equal symbols side by side pay anywhere on a line, not only from the left. On every line the best win counts.',
    shuffle: `Lines pay from the left. When nothing pays, the ${game.wildName.toLowerCase()} may mix the whole board, and it is paid again.`,
    stampede: 'Lines pay from the left. Sometimes one symbol runs over two or more whole reels.',
    kicks: `Lines pay from the left. Three ${s}s give five penalty kicks, four give six, five give seven. A goal pays, and every goal in a row pays more. More than half of the kicks go in.`,
    combo: `Lines pay from the left. Every win gives another spin at once and a higher multiplier: ${ladder(rules.gears)}. It goes on until nothing pays. Three ${s}s start a race at ×${rules.gears?.[2]}.`,
    heroes: 'Lines pay from the left. Any of the four legends may appear: one brings wilds, one a whole wild reel, one turns the small symbols into great ones, one multiplies the prize by 2 to 5.',
  };
  return how[game.model!];
};
