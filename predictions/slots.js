const { scoreLine, paylines, scoreWays, wayScale, spyChance, scatterPays } = require("./arcadeRules");
const WILD = 6, FLAG = 7;
const stops = [1800, 3500, 5200, 6800, 8300, 9425, 9602, 10000];

const freeStops = [1800, 3500, 5200, 6800, 8300, 9820, 9820, 10000];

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

function spinSlots(random, lines = 27, tier = null, perLine = 1) {
  if (!Number.isInteger(lines) || lines < 1 || lines > paylines.length)
    throw Error("Choose 1 to 27 lines.");
  const bought = Boolean(tier);
  const scale = tier?.scale ?? wayScale;
  const frames = [];
  let wayUnits = 0, rounding = null, points = 0;
  const wayPoints = () => Math.floor((wayUnits * lines * perLine + (rounding ?? 0)) / scale);
  const locked = new Set();
  let remaining = 0, boost = 1, meter = 0, units = 0, capture = 0, hits = 0;
  const startingReturn = bought ? tier.cost * lines * perLine / 2 : 0;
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
    const strip = free ? freeStops : stops;
    const sticky = [...locked];
    const add = !free ? 0 : spin === 1 ? (tier?.wilds ?? 1)
      : Number(locked.size < 5 && random(100) < spyChance);
    for (let i = 0; i < add; i++) {
      const available = [0,1,2,3,4].filter(col => !locked.has(col));
      locked.add(available[random(available.length)]);
    }
    const grid = Array.from({ length: rows * 5 }, (_, pos) => {
      if (locked.has(Math.floor(pos / 5))) return WILD;
      const roll = random(strip.at(-1));
      return strip.findIndex(end => roll < end);
    });
    const flags = grid.filter(s => s === FLAG).length;
    const scatter = free ? 0 : scatterPays[Math.min(flags, 5)];
    units += scatter * lines;
    const wins = free ? scoreWays(grid) : [];
    if (!free) {
      for (let i = 0; i < lines; i++) {
        const win = scoreLine(grid, paylines[i]);
        if (!win) continue;
        wins.push({line:i, ...win, points: win.pay * perLine});
        units += win.pay;
      }
      hits += wins.length;
    }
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
    // One shared random offset rounds cumulative fractional points without bias.
    if (free && rounding === null) rounding = random(scale);
    if (free) {
      for (const win of wins) {
        const before = wayPoints();
        wayUnits += win.pay * win.ways * boost;
        win.points = wayPoints() - before;
        hits += win.ways;
      }
    }
    points = startingReturn + units * perLine + wayPoints();
    frames.push({ spin, rows, scatter, sticky, wildReels: [...locked], points, grid, wins, boost, meter, remaining, extra, award, defenses, units });
    boost = free ? Math.min(tier?.cap ?? 7, boost + locked.size - sticky.length) : 2;
  } while (remaining);
  const outcome = (bought ? tier.name + " · " : "") + hits + " hits · " + (frames.length > 1 ? "3,125 ways" : lines + " lines") +
    (frames.length > 1 ? " · " + frames.at(-1).spin + " free spins" : "") +
    (frames[0].scatter ? " · Scatter " + frames[0].scatter + "×" : "") +
    (capture ? " · Capture " + capture + "×" : "");
  return { frames, lines, units, startingReturn, points, outcome };
}
module.exports = { spinSlots, stops, freeStops, supplyDrop };
