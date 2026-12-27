import { slotAudio } from "./slotAudio";
import { equipment, fortSkyline } from "./equipment";
import {
  names,
  symbols,
  scatterPays, linePays, denominations, bonusTiers,
  paylines, wayScale, wayPays, spyChance,
  bins,
  hands,
  quote,
} from "../predictions/arcadeRules";
const el = (id) => document.getElementById(id);
function make(tag, text = "", className = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}
const rules = {
  slots: "Purchased bonuses include half the purchase price in the final return, plus ways and defense prizes. Paid spins use lines. Each line pays its best run from the left. Spy is wild. Flag scatters pay anywhere, even on the same reel. Spy cannot replace a scatter. Line prizes multiply your bet per line. Theoretical RTP is 96.53% for regular spins and about 96.5% for each bonus tier. Arrows show each added line. " +
    "About 1 in 50 regular spins triggers a bonus. On a regular spin, 3 / 4 / 5+ scatters pay " + scatterPays.slice(3).join("× / ") + "× the total bet plus 5 / 8 / 12 free spins respectively. Free spins start at 2×. Free spins play all 3,125 ways on 5 × 5. Triggered and Standard bonuses start with one wild reel, Super with two and Ultimate with three. Starting reels are random. Each later spin has a " + spyChance + "% chance to lock another random reel until all five are wild. Locked reels stay wild through retriggers. Each new reel adds 1× from the next spin. Two or more free-spin scatters add two spins (15 total max). " +
    "Every three scatters during free spins launch Sentry Defense. Each shot has a 30% hit chance. Hits level up the sentry and restore both attempts. Two consecutive misses or level 3 ends defense. Levels 0–3 open 1 / 2 / 3 / 5 supply reels. Add their prizes and multiply by the regular spin cost. Each reel independently rolls low (45%), standard (50%) or rare (5%). All five together can pay up to 374×. Spare scatters carry until free spins end.",
  plinko: "Eight even left/right bounces. Returns round down to whole points.",
  highlow:
    "Ace high. Each card comes from a fresh deck. Ties push. Collect after a win or keep going to 25×. Returns round down each step.",
  poker:
    "Tap cards to hold them, then draw once. " +
    Object.entries(hands)
      .map(([name, x]) => name + " " + x + "×")
      .join(" · "),
};
function land(tile, id) {
  tile.replaceChildren(equipment(id), make("b", id === 6 ? "Spy • Wild" : symbols[id]));
  tile.dataset.icon = id;
}

async function rollColumn(grid, tiles, column, sound, quick, wild, held) {
  const drum = make("div", "", "fort-drum");
  const tape = make("div", "", "fort-tape");
  drum.append(tape);
  grid.append(drum);
  if (sound && !held) {
    const steps = (quick ? 10 : 16) + column * 4;
    const runway = document.createDocumentFragment();
    for (let i = 0; i < steps; i++) {
      const slot = make("span", "", "solo-reel");
      slot.append(equipment(Math.floor(Math.random() * symbols.length)));
      runway.append(slot);
    }
    tape.append(runway, ...tiles);
    drum.setAttribute("aria-hidden", "true");
    const end = -100 * steps / tiles.length;
    const duration = (quick ? 420 : 1000) + column * (quick ? 80 : 185);
    await tape.animate([
      { transform: "translateY(0)", easing: "cubic-bezier(.28,.04,.44,1)" },
      { transform: "translateY(" + (end - 1.6) + "%)", offset: .92 },
      { transform: "translateY(" + end + "%)" },
    ], { duration, delay: column * 30, fill: "backwards" }).finished;
    sound.play("stop");
    if (tiles.some(tile => tile.dataset.icon === "7")) sound.play("flag");
    drum.removeAttribute("aria-hidden");
  }
  if (wild) {
    const tower = make("div", "", "spy-tower");
    tower.append(make("b", "WILD"), equipment(6), make("span", "LOCKED"));
    if (sound && !held) {
      tower.classList.add("deploy");
      sound.play("flag");
    }
    drum.replaceChildren(tower);
  } else tape.replaceChildren(...tiles);
}

async function celebrate(grid, title, amount, fast) {
  const badge = make("div", "", "fort-award");
  const number = make("strong");
  badge.append(make("b", title), number);
  grid.append(badge);
  const start = performance.now();
  const duration = fast ? 260 : 650;
  await new Promise(resolve => {
    function count(now) {
      const t = Math.min(1, Math.max(0, (now - start) / duration));
      number.textContent = Math.round(amount * (1 - (1 - t) ** 3)).toLocaleString() + " pts";
      if (t === 1 || document.hidden) resolve();
      else requestAnimationFrame(count);
    }
    count(start);
  });
  await new Promise(resolve => setTimeout(resolve, fast ? 200 : 650));
  badge.remove();
}

async function startBonus(result, sound) {
  const first = result.frames[0];
  // Count only the initial award, without revealing later retriggers.
  const spins = result.bought ? first.remaining + 1 - first.extra : first.extra;
  const dialog = make("dialog", "", "fort-unlock");
  const title = make("h2", "Free spins");
  title.id = "fort-bonus-title";
  dialog.setAttribute("aria-labelledby", title.id);
  const start = make("button", "Start bonus");
  const skyline = make("div", "", "fort-banner");
  skyline.style.backgroundImage = fortSkyline();
  skyline.append(make("strong", "2FORT"));
  dialog.append(skyline, make("p", result.bought ? result.tier + " bonus" : "Capture bonus unlocked"),
    make("b", String(spins)), title, make("div", "5 × 5 reels · 3,125 ways"), start);
  document.body.append(dialog);
  dialog.oncancel = event => event.preventDefault();
  try {
    await new Promise(resolve => {
      start.onclick = () => {
        sound.unlock();
        resolve();
      };
      dialog.showModal();
      sound.play("bonus");
    });
  } finally {
    dialog.close();
    dialog.remove();
  }
}

async function showSlots(stage, result, animate, status, sound, fast) {
  const frames = result?.frames || [{ grid: [1,0,3,4,6,2,5,7,1,3,4,0,2,5,7], wins: [] }];
  const header = make("div", "", "fort-hud");
  const grid = make("div", "", "vault-grid");
  const footer = make("div");
  const banner = make("div", "", "fort-banner");
  banner.style.backgroundImage = fortSkyline();
  banner.append(make("strong", "2FORT"));
  footer.className = "fort-readout";
  const defense = make("div", "", "sentry-log");
  stage.append(banner, header, grid, footer, defense);
  const motion = animate && !matchMedia("(prefers-reduced-motion: reduce)").matches;
  let skip = false;
  async function show(index, spin) {
    const f = frames[index];
    const rows = f.rows || 3;
    const wilds = [...(f.wildReels || [])].sort((a,b) => a-b);
    grid.style.setProperty("--rows", rows);
    grid.classList.toggle("expanded", rows === 5);
    defense.replaceChildren();
    footer.dataset.win = "false";
    const metrics = f.spin
      ? [["Spin", f.spin], ["Ways", "3,125"], ["Boost", f.boost + "×"], ["Flags", f.meter + " / 3"]]
      : [["Mode", "CTF"], ["Wild", "Spy"], ["Scatters", "0 / 3"]];
    header.replaceChildren(...metrics.map(([label, value]) => {
      const item = make("span", label);
      item.append(make("b", String(value)));
      return item;
    }));
    footer.textContent = spin ? "Spinning…" : "";
    grid.replaceChildren();
    const tiles = f.grid.map(() => make("span", "", "solo-reel"));
    tiles.forEach((tile, i) => {
      land(tile, f.grid[i]);

    });
    if (spin) sound.play("spin");
    let landed = 0;
    await Promise.all(Array.from({ length: 5 }, async (_, col) => {
      const column = tiles.slice(col * rows, (col + 1) * rows);
      await rollColumn(grid, column, col, spin && sound, fast || f.spin > 0, wilds.includes(col), f.sticky?.includes(col));
      if (!f.spin && result) {
        landed += column.filter(tile => tile.dataset.icon === "7").length;
        header.lastElementChild.lastElementChild.textContent = landed >= 3 ? landed + " ✓" : landed + " / 3";
      }
    }));
    if (!result) {
      footer.textContent = "3+ flag scatters pay anywhere and start free spins";
      return;
    }
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 500 " + rows * 100);
    const ways = f.wins.reduce((sum, win) => sum + (win.ways || 0), 0);
    const towers = [...grid.querySelectorAll(".spy-tower")];
    const entries = f.wins.map(({ line, count, symbol, ways: matches, points }) => {
      const label = matches
        ? matches.toLocaleString() + (matches === 1 ? " way" : " ways")
        : "Line " + (line + 1);
      const cells = matches
        ? f.grid.flatMap((id, pos) => pos < count * rows && id === symbol ? [pos] : [])
        : paylines[line].slice(0, count);
      return { label, cells, count, symbol, points, matches };
    });
    grid.append(svg);
    if (spin && !skip) {
      if (f.extra && f.spin) sound.play("bonus");
      else if (entries.length) sound.play("win");
      for (const entry of entries) {
        if (skip || !stage.offsetWidth || document.hidden) break;
        const { cells, label, count, symbol, points, matches } = entry;
        tiles.forEach((tile, pos) => tile.classList.toggle("hit", cells.includes(pos)));
        towers.forEach((tower, i) => tower.classList.toggle("lit", wilds[i] < count));
        if (!matches) {
          const path = document.createElementNS(svg.namespaceURI, "polyline");
          path.setAttribute("points", cells.map((pos, col) =>
            [50 + col * 100, 50 + pos % rows * 100].join(",")).join(" "));
          svg.replaceChildren(path);
        }
        const badge = make("div", "", "fort-line-win");
        // Keep the prize clear of the middle of the illuminated path.
        if (matches || cells[2] % rows !== 2) badge.classList.add("low");
        const amount = "+" + points.toLocaleString() + " pts";
        badge.append(make("span", label), make("strong", amount));
        footer.textContent = [label, count + " × " + symbols[symbol], amount].join(" · ");
        grid.classList.add("show-win");
        grid.append(badge);
        await new Promise(resolve => setTimeout(resolve, fast ? 450 : f.spin ? 700 : 950));
        badge.remove();
      }
    }
    if (f.scatter) {
      const cells = f.grid.flatMap((id, pos) => id === 7 ? [pos] : []);
      entries.push({ cells });
      if (spin && !skip && stage.offsetWidth && !document.hidden) {
        svg.replaceChildren();
        grid.classList.add("show-win");
        tiles.forEach((tile, pos) => tile.classList.toggle("hit", cells.includes(pos)));
        const badge = make("div", "", "fort-line-win scatter-prize");
        const amount = f.scatter * result.lines * result.perLine;
        badge.append(make("span", cells.length + " scatters"), make("strong", "+" + amount.toLocaleString() + " pts"));
        grid.append(badge);
        footer.textContent = "Scatter · " + f.scatter + "× total bet · +" + f.extra + " free spins";
        sound.play("win");
        await new Promise(resolve => setTimeout(resolve, fast ? 600 : 1150));
        badge.remove();
      }
    }
    grid.classList.remove("show-win");
    svg.remove();
    towers.forEach(tower => tower.classList.remove("lit"));
    const winners = new Set(entries.flatMap(entry => entry.cells));
    tiles.forEach((tile, pos) => tile.classList.toggle("hit", winners.has(pos)));
    for (const round of f.defenses) {
      const log = make("div");
      defense.append(log);
      const supply = make("div", "", "fort-supply");
      const crates = [2, 1, 3, 0, 4].map(col => {
        const crate = make("div", "", "fort-crate");
        crate.style.gridColumn = String(col + 1);
        crate.append(equipment(5), make("b", "LOCK"));
        supply.append(crate);
        return crate;
      });
      const reveal = spin && !skip && round.prizes;
      if (reveal) {
        grid.append(supply);
        footer.textContent = "Sentry Defense · Supply drop";
      }
      let opened = 0;
      for (const [i, shot] of round.shots.entries()) {
        if (!spin && i < round.shots.length - 1) continue;
        if (spin && !skip) sound.play(shot.hit ? "defense" : "stop");
        if (reveal && !skip) {
          const size = shot.level === 3 ? 5 : shot.level + 1;
          while (opened < size) {
            const crate = crates[opened];
            crate.classList.add("open");
            crate.lastElementChild.textContent = round.prizes[opened] + "×";
            opened++;
          }
          footer.textContent = "Sentry Defense · Level " + shot.level + " · " +
            (i === round.shots.length - 1 ? "+" + round.award + "×" : shot.left + " shots left");
        }
        log.dataset.hit = String(shot.hit);
        log.textContent = "SENTRY DEFENSE  /  LV " + shot.level + "  ·  " +
          round.shots.slice(0, i + 1).map(s => s.hit ? "◆" : "○").join(" ") +
          (i === round.shots.length - 1 ? "  +" + round.award + "×" : "  ·  " + shot.left + " left");
        if (spin && !skip) await new Promise(resolve => setTimeout(resolve, fast ? 290 : 620));
      }
      if (reveal && !skip) {
        sound.play("win");
        await new Promise(resolve => setTimeout(resolve, fast ? 250 : 750));
      }
      supply.remove();
    }
    const bank = f.points;
    const gain = bank - (frames[index - 1]?.points ?? result.startingReturn ?? 0);
    footer.dataset.win = String(gain > 0);
    footer.textContent = [f.scatter && "Scatter +" + (f.scatter * result.lines * result.perLine).toLocaleString() + " pts", f.extra && "+" + f.extra + " free spins", f.award && "Defense +" + f.award + "×",
      f.spin ? ways.toLocaleString() + (ways === 1 ? " way" : " ways") : f.wins.length + (f.wins.length === 1 ? " hit" : " hits"), bank.toLocaleString() + " pts total"].filter(Boolean).join(" · ");
    if (spin && !skip && !document.hidden) {
      const base = result.perLine * result.lines;
      if (f.extra && f.spin) {
        const text = "+" + f.extra + " FREE SPINS";
        const ribbon = make("div", text.toUpperCase(), "fort-ribbon");
        grid.append(ribbon);
        await new Promise(resolve => setTimeout(resolve, fast ? 450 : 950));
        ribbon.remove();
      }
      if (!skip && !f.remaining && bank >= result.stake * 5) {
        const ratio = bank / result.stake;
        await celebrate(grid, ratio >= 50 ? "EPIC WIN" : ratio >= 20 ? "MEGA WIN" : "BIG WIN", bank, fast);
      } else if (!skip && f.remaining && gain >= base * 10) {
        await celebrate(grid, "CAPTURE", gain, fast);
      }
    }
    if (spin) status.textContent = f.remaining ? f.remaining + " free spins remaining" : "Settling…";
  }
  const bonus = animate && frames.length > 1;
  const firstFrame = bonus && !result.bought ? 1 : 0;
  if (bonus) {
    if (firstFrame) await show(0, motion);
    status.textContent = "Bonus ready";
    if (!stage.closest("[hidden]")) await startBonus(result, sound);
  }
  if (motion) {
    const finish = make("button", "Show final result");
    finish.onclick = () => { skip = true; };
    if (frames.length > 1 || frames[0].wins.length > 1) status.after(finish);
    try {
      for (let i = firstFrame; i < frames.length; i++) {
        if (skip || !stage.offsetWidth) {
          await show(frames.length - 1, false);
          break;
        }
        await show(i, true);
        if (!skip && i < frames.length - 1) await new Promise(resolve => setTimeout(resolve, fast ? 300 : 850));
      }
    } finally {
      finish.remove();
    }
  } else {
    await show(frames.length - 1, false);
    if (animate) sound.play(result.returned ? "win" : "stop");
  }
  if (frames.length > 1) {
    const review = make("select");
    review.setAttribute("aria-label", "Review bonus spins");
    frames.forEach((f, i) => review.add(new Option((f.spin ? "Free spin " + f.spin : "Trigger") +
      " · " + f.boost + "×" + (f.award ? " · Defense +" + f.award + "×" : ""), i)));
    review.selectedIndex = frames.length - 1;
    review.onchange = () => show(review.selectedIndex, false);
    stage.append(review);
  }
}

function board(stage, result) {
  const field = make("div", "", "pegboard");
  stage.append(field);
  let offset = 0;
  const frames = [{ left: "50%", top: "0%" }];
  for (let row = 0; row < 8; row++) {
    for (let i = 0; i <= row; i++) {
      const peg = make("i");
      peg.style.left = 50 + ((i - row / 2) * 100) / 9 + "%";
      peg.style.top = (row + 0.5) * 12.5 + "%";
      field.append(peg);
    }
    if (result?.path) {
      offset += result.path[row] ? 1 : -1;
      frames.push({
        left: 50 + (offset * 50) / 9 + "%",
        top: (row + 1) * 12.5 + "%",
      });
    }
  }
  const pockets = make("div", "", "pockets");
  bins.forEach((x) => pockets.append(make("span", x + "×")));
  stage.append(pockets);
  if (!result?.path) return;
  const ball = make("b");
  field.append(ball);
  const duration = matchMedia("(prefers-reduced-motion: reduce)").matches
    ? 0
    : 1400;
  return ball
    .animate(frames, { duration, fill: "forwards" })
    .finished.then(() =>
      pockets.children[4 + offset / 2].classList.add("landed"),
    );
}
export function setupArcade(api, refreshHistory = () => {}) {
  async function publishHistory(id) {
    // Reveal is idempotent. Never replay a wager to recover a missed update.
    if (id) {
      for (const delay of [0, 1000, 4000]) {
        if (delay) await new Promise(resolve => setTimeout(resolve, delay));
        try {
          await api("slots", { action: "reveal", id });
          break;
        } catch { /* The server also expires abandoned reveals. */ }
      }
    }
    queueMicrotask(refreshHistory);
  }
  const panels = new Map();
  for (const [game, name] of Object.entries(names)) {
    const tab = make("button", name);
    tab.dataset.game = game;
    const nav = el("casino-games");
    const lobby = nav.querySelector('[data-game="casino"]');
    if (game === "slots" && lobby) lobby.after(tab);
    else nav.append(tab);
    const sound = game === "slots" ? slotAudio() : null;
    const panel = make("section", "", "casino-game");
    panel.id = game;
    panel.hidden = true;
    const stage = make("div", "", "arcade-stage");
    const controls = make("div", "", "casino-controls");
    const status = make("p");
    status.setAttribute("role", "status");
    const stake = make("input");
    Object.assign(stake, { type: "number", min: 1, value: 10, required: true });
    const label = make("label", "Stake (pts)");
    label.append(stake);
    const lines = make("select");
    const perLine = make("select");
    const total = make("output");
    const turbo = make("button", "Turbo");
    turbo.setAttribute("aria-pressed", "false");
    turbo.onclick = () => turbo.setAttribute("aria-pressed", String(turbo.getAttribute("aria-pressed") !== "true"));
    const credit = make("b", "—");
    const win = make("b", "0");
    const meters = make("div", "", "fort-meters");
    for (const [text, field] of [["Balance", credit], ["Win", win]]) {
      const meter = make("div", text);
      meter.append(field);
      meters.append(meter);
    }
    const buy = make("details", "", "bonus-buy");
    const tierSelect = make("select");
    const auto = make("details", "", "bonus-buy");
    const stop = make("button");
    stop.hidden = true;
    const complete = make("div", "", "fort-complete");
    complete.setAttribute("role", "status");
    const pause = make("div", "", "fort-pause");
    function showCompletion(result) {
      const spins = result.frames.at(-1).spin;
      const net = result.returned - result.stake;
      complete.replaceChildren(
        make("strong", "Bonus complete"),
        make("span", spins + " free spins · " + (result.tier || "Capture run")),
        make("b", result.returned.toLocaleString() + " pts returned"),
        make("span", "Cost " + result.stake.toLocaleString() + " · Net " +
          (net > 0 ? "+" : "") + net.toLocaleString() + " pts"),
      );
    }
    let series = null;
    function stopAuto() {
      series?.resume?.();
      series = null;
      pause.replaceChildren();
      stop.hidden = true;
      if (!busy) controls.inert = false;
    }
    const spinCost = () => Number(lines.value) * Number(perLine.value);
    const selectedTier = () => bonusTiers[tierSelect.selectedIndex];
    const lineLabel = make("label", "Lines");
    if (game === "slots") {
      paylines.forEach((path, i) => lines.add(new Option((i + 1) + " · " +
        path.map(pos => ["↑", "–", "↓"][pos % 3]).join(""), i + 1)));
      lines.value = "27";
      lineLabel.append(lines);
      label.replaceChildren("Points per line", perLine);
      for (const points of denominations) {
        perLine.add(new Option(points.toLocaleString() + (points === 1 ? " pt" : " pts"), points));
      }
      const description = make("p");
      const confirm = make("button");
      const count = make("select");
      const startAuto = make("button");
      tierSelect.setAttribute("aria-label", "Bonus tier");
      count.setAttribute("aria-label", "Autospin count");
      for (const n of [10, 25, 50]) count.add(new Option(n + " spins", n));
      for (const tier of bonusTiers)
        tierSelect.add(new Option(tier.name + " · " + tier.cost + "× · " + tier.wilds + (tier.wilds === 1 ? " wild" : " wilds"), tier.name));
      function updatePrices() {
        const cost = spinCost();
        const tier = selectedTier();
        total.replaceChildren("Total bet", make("b", cost.toLocaleString() + " pts"));
        description.textContent = tier.wilds + (tier.wilds === 1 ? " sticky wild reel · " : " sticky wild reels · ") + tier.spins + " free spins starting at " + tier.boost +
          "× (max " + tier.cap + "×). " + tier.extraChance + "% chance of one extra spin. " +
          (tier.defense ? "Guaranteed Sentry Defense on spin one. " : "") +
          "Starts with " + (cost * tier.cost / 2).toLocaleString() + " pts (50% of price) in your return. All 3,125 ways.";
        confirm.textContent = "Buy " + tier.name + " · " + (cost * tier.cost).toLocaleString() + " pts";
        startAuto.textContent = "Start " + count.value + " spins · " +
          (cost * Number(count.value)).toLocaleString() + " pts total";
      }
      lines.onchange = perLine.onchange = () => {
        buy.open = auto.open = false;
        updatePrices();
      };
      tierSelect.onchange = count.onchange = updatePrices;
      confirm.onclick = () => run("buy");
      buy.append(make("summary", "Buy bonus · 50× / 100× / 250×"), tierSelect, description, confirm);
      auto.append(make("summary", "Autospin"), count,
        make("p", "Regular spins only. Autospin pauses after each bonus until you resume."), startAuto);
      updatePrices();
      stop.onclick = stopAuto;
      document.addEventListener("visibilitychange", () => {
        if (document.hidden) stopAuto();
      });
      window.addEventListener("offline", stopAuto);
      window.addEventListener("pagehide", stopAuto);
      startAuto.onclick = async () => {
        if (busy || series || request) return;
        const session = series = {};
        const size = Number(count.value);
        const cost = spinCost();
        stop.hidden = false;
        try {
          for (let i = 1; i <= size; i++) {
            if (session !== series || panel.hidden || document.hidden || !navigator.onLine) break;
            stop.textContent = "Stop autospin · " + i + " / " + size;
            const balance = await run("start");
            if (session !== series || balance == null || i === size) break;
            if (balance < cost) {
              status.textContent += " · Autospin stopped. Insufficient points.";
              break;
            }
            if (last?.frames?.length > 1) {
              const left = size - i;
              const resume = make("button", "Resume autospin");
              pause.replaceChildren(make("span", "Paused · " + left +
                (left === 1 ? " spin left" : " spins left") + " · " +
                cost.toLocaleString() + " pts each"), resume);
              stop.textContent = "Stop autospin";
              await new Promise(resolve => {
                session.resume = resolve;
                resume.onclick = () => resolve();
              });
              if (session !== series) break;
              session.resume = null;
              pause.replaceChildren();
            } else {
              await new Promise(resolve => setTimeout(resolve, 900));
            }
          }
        } finally {
          if (session === series) stopAuto();
        }
      };
    }
    panel.append(
      make("h2", name),
      stage,
      status,
      controls,
      make("small", rules[game]),
    );
    if (game === "slots") {
      const help = make("details");
      const pays = make("div", "", "fort-pays");
      pays.append(make("strong", "Gear"), ...[3,4,5].map(n => make("strong", n + " reels")));
      linePays.forEach((row, i) => {
        pays.append(make("b", symbols[i]), ...row.map(n => make("span", n + "×")));
      });
      const routes = make("details");
      const waysTable = make("div", "", "fort-pays");
      waysTable.append(make("strong", "Gear"), ...[3,4,5].map(n => make("strong", n + " reels")));
      wayPays.forEach((row, i) => waysTable.append(make("b", symbols[i]), ...row.map(n => make("span", String(n)))));
      routes.append(make("summary", "Free spins · 3,125 ways"), make("p",
        "Match 3–5 consecutive reels from the left in any rows. Multiply matching positions on each reel to count ways. Only the longest run per symbol pays. Wild-only runs that cannot extend pay once as Sentry. Each way pays the table value × total regular bet × boost ÷ the bonus divisor. Triggered spins use " + wayScale.toLocaleString() + ". " +
        bonusTiers.map(t => t.name + " " + t.scale.toLocaleString()).join(" · ") + ". Fractional points carry across spins and round up with probability equal to the fraction."), waysTable);
      const drops = make("div", "", "fort-pays");
      for (const heading of ["Supply", "Low", "Standard", "Rare"]) drops.append(make("strong", heading));
      [[2,5,32],[1,3,21],[2,7,52],[3,15,123],[6,20,146]].forEach((row,i) => {
        drops.append(make("b", "Reel " + (i + 1)), ...row.map(n => make("span", n + "×")));
      });
      help.append(make("summary", "Paytable & bonus rules"), pays, panel.lastElementChild, drops, routes);
      const heading = make("div", "", "fort-heading");
      heading.append(panel.firstElementChild, turbo, sound.button);
      panel.prepend(heading);
      const consolePanel = make("div", "", "fort-console");
      panel.append(consolePanel);
      consolePanel.append(meters, complete, pause, status, stop, controls);
      panel.append(help);
    }
    el("casino-history").before(panel);
    let hold,
      busy = false,
      round,
      last,
      request;
    function button(text, action) {
      const node = make("button", text);
      if (game === "slots" && action === "start") node.className = "fort-spin";
      node.onclick = action ? () => run(action) : () => load();
      controls.append(node);
    }
    async function render(result, animate) {
      stage.replaceChildren();
      controls.replaceChildren();
      hold = Array(5).fill(false);
      if (!round) {
        controls.append(label);
        if (game === "slots") controls.append(lineLabel, total);
        button({ slots: "Spin", plinko: "Drop" }[game] || "Deal", "start");
        if (game === "slots") {
          buy.open = auto.open = false;
          controls.append(auto, buy);
        }
      } else if (game === "poker") button("Draw", "draw");
      else {
        if (round.won) button("Collect " + round.value, "collect");
        for (const action of ["higher", "lower"]) {
          const amount = quote(round, action);
          if (amount)
            button(
              (action === "higher" ? "Higher" : "Lower") + " → " + amount,
              action,
            );
        }
      }
      const animations = [];
      if (game === "slots") {
        await showSlots(stage, result, animate, status, sound, turbo.getAttribute("aria-pressed") === "true");
      } else if (game === "plinko") animations.push(board(stage, result));
      else {
        const cards =
          result?.cards || Array(game === "poker" ? 5 : 1).fill(null);
        cards.forEach((card, i) => {
          const canHold = game === "poker" && round;
          const rank = "23456789TJQKA"[card % 13];
          const suit = Math.floor(card / 13);
          const face =
            card === null ? "✦" : (rank === "T" ? "10" : rank) + "♠♥♦♣"[suit];
          const tile = make(canHold ? "button" : "span", face, "solo-card");
          if (card === null) tile.classList.add("back");
          if (suit === 1 || suit === 2) tile.style.color = "#b22b39";
          if (canHold) {
            tile.setAttribute("aria-pressed", "false");
            tile.onclick = () => {
              hold[i] = !hold[i];
              tile.setAttribute("aria-pressed", String(hold[i]));
            };
          }
          stage.append(tile);
        });
      }
      await Promise.all(animations);
      if (round)
        status.textContent =
          game === "poker"
            ? "Stake " + round.stake + " pts · Choose cards to hold."
            : (round.outcome || "Choose higher or lower") +
              " · " +
              round.value +
              " pts";
      else
        status.textContent = result
          ? result.outcome +
            " · Cost " + result.stake.toLocaleString() + " · Returned " +
            result.returned.toLocaleString() +
            " pts · Net " +
            (result.returned - result.stake).toLocaleString() +
            " pts"
          : game === "slots" ? "Choose your points per line." : "Choose your stake.";
    }
    function run(action) {
      if (busy || (game !== "slots" && action === "start" && !stake.reportValidity())) return;
      if (sound) win.textContent = "—";
      sound?.unlock();
      request = {
        id: crypto.randomUUID(),
        action,
        version: round?.version,
        ...(game === "slots" ? {
          lines: Number(lines.value),
          perLine: Number(perLine.value),
          tier: action === "buy" ? selectedTier().name : undefined,
          stake: spinCost() * (action === "buy" ? selectedTier().cost : 1),
        } : { stake: round?.stake ?? stake.valueAsNumber }),
        hold: [...hold],
      };
      return load();
    }
    async function load() {
      if (busy) return;
      busy = true;
      complete.replaceChildren();
      controls.inert = stage.inert = true;
      status.textContent = request ? "Playing…" : "Loading…";
      try {
        const spinId = request?.id;
        const data = await api(game, request);
        if (data.result?.bought) data.result.tier = request?.tier;
        request = undefined;
        round = data.round;
        last = round || data.result || (last?.version ? null : last);
        if (round) stake.value = round.stake;
        await render(last, !!data.result);
        if (game === "slots") {
          if (data.result?.frames?.length > 1) {
            showCompletion(data.result);
            status.textContent = "";
          }
          if (spinId) void publishHistory(data.result?.frames?.length > 1 ? spinId : null);
          credit.textContent = data.balance.toLocaleString();
          win.textContent = (last?.returned || 0).toLocaleString();
        }
        if (!panel.hidden)
          el("balance").textContent = data.balance.toLocaleString();
        return data.balance;
      } catch (error) {
        status.textContent = error.message;
        if (error.status === 400) request = undefined;
        controls.replaceChildren();
        button(request ? "Retry" : "Reload");
      } finally {
        controls.inert = Boolean(series);
        stage.inert = false;
        busy = false;
      }
    }
    panels.set(game, { panel, stake, load, stopAuto, sound });
  }
  return {
    limit(max) {
      for (const { stake } of panels.values()) {
        stake.max = max;
        stake.value = Math.min(max, 10);
      }
    },
    select(game) {
      for (const [name, { panel, load, stopAuto, sound }] of panels) {
        stopAuto();
        panel.hidden = game !== name;
        if (panel.hidden) sound?.silence();
        else {
          sound?.enable();
          void load();
        }
      }
    },
  };
}
