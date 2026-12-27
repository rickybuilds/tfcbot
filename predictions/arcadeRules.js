const names = {
  slots: "Vault 27 Slots",
  highlow: "High–Low",
  plinko: "Plinko",
  poker: "Jacks or Better",
};
const symbols = ["🍒", "🍋", "🍇", "🔔", "💎", "7️⃣", "⚡", "🔑"];
const triples = [5, 10, 15, 25, 40, 80];
// Column-major positions. Start with horizontals and diagonals.
const paylines = [[1,4,7], [0,3,6], [2,5,8], [0,4,8], [2,4,6]];
for (let a = 0; a < 3; a++)
  for (let b = 3; b < 6; b++)
    for (let c = 6; c < 9; c++)
      if (!paylines.some(([x,y,z]) => x === a && y === b && z === c))
        paylines.push([a,b,c]);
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
module.exports = { paylines, names, symbols, triples, bins, hands, pokerHand, quote };
