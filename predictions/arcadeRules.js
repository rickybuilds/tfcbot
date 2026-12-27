const names = {
  slots: "2Fort Slots",
  highlow: "High–Low",
  plinko: "Plinko",
  poker: "Jacks or Better",
};
const symbols = ["Shells", "Medkit", "Armor", "Conc", "RPG", "Sentry", "Spy", "Scatter"];
// Each row pays for three, four or five consecutive reels from the left.
const denominations = [1, 5, 10, 25, 50, 100, 200, 500, 1000];
const scatterPays = [0, 0, 0, 1, 3, 10];
const wayScale = 3375;
const bonusTiers = [
  { name: "Standard", wilds: 1, scale: 3700, cost: 50, spins: 8, extraChance: 14, boost: 2, cap: 7 },
  { name: "Super", wilds: 2, scale: 15140, cost: 100, spins: 9, extraChance: 52, boost: 4, cap: 9 },
  { name: "Ultimate", wilds: 3, scale: 56080, cost: 250, spins: 11, extraChance: 41, boost: 8, cap: 13, defense: true },
];
const linePays = [
  [4, 13, 35], [6, 20, 65], [11, 32, 105],
  [16, 45, 180], [24, 80, 320], [42, 135, 575],
];
// Row numbers converted to column-major cell positions.
const paylines = [
  "11111", "00000", "22222", "01210", "21012", "10101", "12121",
  "01010", "21212", "00122", "22100", "10001", "12221", "01110",
  "21112", "11011", "11211", "02020", "20202", "00200", "22022",
  "02220", "20002", "01222", "21000", "00012", "22210",
].map(path => Array.from(path, (row, col) => 3 * col + Number(row)));

// Free-spin prizes are fractions of the full regular spin stake per winning way.

const wayPays = [[5,12,24],[6,14,28],[7,16,32],[8,18,36],[10,22,44],[12,26,52]];
const spyChance = 5;

function scoreWays(grid) {
  const wins = [];
  let prefix = 0;
  while (prefix < 5 && grid[prefix * 5] === 6) prefix++;
  for (const [symbol, pays] of wayPays.entries()) {
    let count = 0, ways = 1;
    for (let col = 0; col < 5; col++) {
      let matches = 0;
      for (let i = col * 5; i < col * 5 + 5; i++)
        if (grid[i] === symbol || grid[i] === 6) matches++;
      if (!matches) break;
      count++;
      ways *= matches;
    }
    if (count >= 3 && count > prefix)
      wins.push({symbol, count, ways, pay: pays[count - 3]});
  }
  // An all-wild run that cannot extend pays once as Sentry.
  if (!wins.length && prefix >= 3)
    wins.push({symbol: 5, count: prefix, ways: 5 ** prefix, pay: wayPays[5][prefix - 3]});
  return wins;
}

function scoreLine(grid, line) {
  let best = null;
  for (let symbol = 0; symbol < linePays.length; symbol++) {
    let count = 0;
    for (const pos of line) {
      if (grid[pos] !== 6 && grid[pos] !== symbol) break;
      count++;
    }
    const pay = linePays[symbol][count - 3];
    if (pay && (!best || pay > best.pay)) best = { symbol, count, pay };
  }
  return best;
}
const bins = [10, 3, 1.5, 0.75, 0.25, 0.75, 1.5, 3, 10];
const hands = {
  "Royal flush": 800,
  "Straight flush": 50,
  "Four of a kind": 25,
  "Full house": 9,
  Flush: 6,
  Straight: 4,
  "Three of a kind": 3,
  "Two pair": 2,
  "Jacks or better": 1,
};
function pokerHand(cards) {
  const ranks = cards.map((c) => c % 13).sort((a, b) => a - b);
  const distinct = [...new Set(ranks)];
  const count = (r) => ranks.filter((n) => n === r).length;
  const max = Math.max(...distinct.map(count));
  const flush = cards.every(
    (c) => Math.floor(c / 13) === Math.floor(cards[0] / 13),
  );
  const straight =
    distinct.length === 5 &&
    (ranks[4] - ranks[0] === 4 || ranks.join() === "0,1,2,3,12");
  if (flush && straight)
    return ranks[0] === 8 ? "Royal flush" : "Straight flush";
  if (max === 4) return "Four of a kind";
  if (max === 3 && distinct.length === 2) return "Full house";
  if (flush) return "Flush";
  if (straight) return "Straight";
  if (max === 3) return "Three of a kind";
  if (distinct.length === 3) return "Two pair";
  return distinct.some((r) => r >= 9 && count(r) === 2)
    ? "Jacks or better"
    : "No win";
}
function quote(round, direction) {
  const rank = round.cards.at(-1) % 13;
  const wins = direction === "higher" ? 12 - rank : rank;
  return wins
    ? Math.min(25 * round.stake, Math.floor((round.value * 12) / wins))
    : 0;
}
module.exports = { scatterPays, denominations, bonusTiers, paylines, scoreWays, wayScale, wayPays, spyChance, names, symbols, linePays, scoreLine, bins, hands, pokerHand, quote };
