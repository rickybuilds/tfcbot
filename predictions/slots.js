const { scoreLine, paylines, freePaylines } = require("./arcadeRules");
const WILD = 6, FLAG = 7;
const stops = [18, 35, 52, 68, 83, 95, 97, 100];

const freeStops = [1800, 3500, 5200, 6800, 8300, 9774, 9820, 10000];

// Each added reel keeps its original expected contribution. A 5% rare
// drop offsets the 45% lower drop with nine times the difference.
const supplyReels = [[5, 3], [3, 2], [7, 5], [15, 12], [20, 14]];
function supplyDrop(index, roll) {
  const [base, spread] = supplyReels[index];
  return base + (roll < 50 ? 0 : roll < 95 ? -spread : 9 * spread);
}

// A hit restores both respins until the sentry reaches level three.
function sentryDefense(random) {
  let left = 2, level = 0;
  const shots = [];
  while (left && level < 3) {
    left--;
    const hit = random(100) < 30;
    if (hit) {
      level++;
      left = 2;
    }
    shots.push({ hit, level, left: level === 3 ? 0 : left });
  }
  const size = level === 3 ? 5 : level + 1;
  const prizes = Array.from({ length: size }, (_, i) => supplyDrop(i, random(100)));
  return { shots, prizes, award: prizes.reduce((total, prize) => total + prize, 0) };
}

function spinSlots(random, lines = 27, tier = null) {
  if (!Number.isInteger(lines) || lines < 1 || lines > paylines.length)
    throw Error("Choose 1 to 27 lines.");
  const bought = Boolean(tier);
  const frames = [];
  const locked = new Set();
  let remaining = 0, boost = 1, meter = 0, units = 0, capture = 0, hits = 0;
  if (bought) {
    remaining = tier.spins + Number(random(100) < tier.extraChance);
    boost = tier.boost;
    if (tier.defense) meter = 3; // Guaranteed defense, separate from collected flags.
  }
  do {
    const free = bought || frames.length > 0;
    const spin = frames.length + Number(bought);
    if (free) remaining--;
    const rows = free ? 5 : 3;
    const paths = free ? freePaylines : paylines;
    const strip = free ? freeStops : stops;
    const sticky = [...locked];
    const grid = Array.from({ length: rows * 5 }, (_, pos) => {
      if (locked.has(pos)) return WILD;
      const roll = random(strip.at(-1));
      const symbol = strip.findIndex(end => roll < end);
      if (free && symbol === WILD) locked.add(pos);
      return symbol;
    });
    const flags = grid.filter(s => s === FLAG).length;
    const wins = [];
    for (let i = 0; i < lines; i++) {
      const win = scoreLine(grid, paths[i]);
      if (!win) continue;
      wins.push({ line: i, ...win });
      units += win.pay * boost;
    }
    hits += wins.length;
    const defenses = [];
    let award = 0, extra = 0;
    if (free) {
      meter += flags;
      while (meter >= 3) {
        meter -= 3;
        const defense = sentryDefense(random);
        defenses.push(defense);
        award += defense.award;
      }
      capture += award;
      units += award * lines;
      if (flags >= 2) extra = Math.min(2, 15 - spin - remaining);
    } else if (flags >= 3) extra = flags === 3 ? 5 : flags === 4 ? 8 : 12;
    remaining += extra;
    frames.push({ spin, rows, sticky, grid, wins, boost, meter, remaining, extra, award, defenses, units });
    boost = free ? Math.min(tier?.cap ?? 8, boost + locked.size - sticky.length) : 2;
  } while (remaining);
  const outcome = (bought ? tier.name + " · " : "") + hits + " hits · " + lines + " lines" +
    (frames.length > 1 ? " · " + frames.at(-1).spin + " free spins" : "") +
    (capture ? " · Capture " + capture + "×" : "");
  return { frames, lines, units, outcome };
}
module.exports = { spinSlots, stops, freeStops, supplyDrop };
