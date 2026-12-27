const { triples, paylines } = require("./arcadeRules");
const WILD = 6, KEY = 7;
const stops = [17, 34, 50, 65, 80, 93, 95, 100];

function spinSlots(random, lines = 27) {
  if (!Number.isInteger(lines) || lines < 1 || lines > paylines.length)
    throw Error("Choose 1 to 27 lines.");
  const frames = [];
  let remaining = 0, boost = 1, meter = 0, units = 0, vault = 0, hits = 0;
  do {
    const free = frames.length > 0;
    if (free) remaining--;
    const grid = Array.from({ length: 9 }, () => {
      const roll = random(100);
      return stops.findIndex(end => roll < end);
    });
    const keys = grid.filter(s => s === KEY).length;
    const wins = [];
    for (let i = 0; i < lines; i++) {
      const cells = paylines[i].map(pos => grid[pos]);
      const symbol = cells.find(s => s !== WILD) ?? 5;
      if (symbol === KEY || !cells.every(s => s === symbol || s === WILD)) continue;
      wins.push(i);
      units += triples[symbol] * boost;
    }
    hits += wins.length;
    let award = 0, extra = 0;
    if (free) {
      meter += keys;
      while (meter >= 3) {
        meter -= 3;
        const roll = random(100);
        award += roll < 80 ? 5 : roll < 98 ? 15 : 50;
      }
      vault += award;
      units += award * lines;
      if (keys >= 2) extra = Math.min(2, 15 - frames.length - remaining);
    } else if (keys >= 3) extra = keys === 3 ? 5 : keys === 4 ? 8 : 12;
    remaining += extra;
    frames.push({ grid, wins, boost, meter, remaining, extra, award, units });
    boost = free ? Math.min(8, boost + grid.filter(s => s === WILD).length) : 2;
  } while (remaining);
  const outcome = hits + " hits · " + lines + " lines" +
    (frames.length > 1 ? " · " + (frames.length - 1) + " free spins" : "") +
    (vault ? " · Vault " + vault + "×" : "");
  return { frames, lines, units, multiplier: units / lines, outcome };
}
module.exports = { spinSlots };
