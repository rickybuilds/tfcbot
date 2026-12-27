const names = {
  slots: "2Fort Slots",
  highlow: "High–Low",
  plinko: "Plinko",
  poker: "Jacks or Better",
};
const symbols = ["Shells", "Medkit", "Armor", "Conc", "RPG", "Sentry", "Spy", "Flag"];
// Each row pays for three, four or five consecutive reels from the left.
const linePays = [
  [4, 12, 35], [6, 18, 60], [10, 30, 100],
  [15, 45, 175], [23, 75, 300], [40, 130, 550],
];
// Row numbers converted to column-major cell positions.
const paylines = [
  "11111", "00000", "22222", "01210", "21012", "10101", "12121",
  "01010", "21212", "00122", "22100", "10001", "12221", "01110",
  "21112", "11011", "11211", "02020", "20202", "00200", "22022",
  "02220", "20002", "01222", "21000", "00012", "22210",
].map(path => Array.from(path, (row, col) => 3 * col + Number(row)));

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
module.exports = { paylines, names, symbols, linePays, scoreLine, bins, hands, pokerHand, quote };
