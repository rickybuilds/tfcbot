import { slotAudio } from "./slotAudio";
import { equipment, fortSkyline } from "./equipment";
import {
  names,
  symbols,
  linePays, denominations, bonusTiers,
  paylines,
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
  slots: "Each line pays its best run from the left. Spy is wild. Flags only count toward bonuses. Each win multiplies your bet per line. Theoretical RTP is 96.62% for regular spins and about 96.5% for each bonus tier. Arrows show each added line. " +
    "3 / 4 / 5+ flags anywhere start 5 / 8 / 12 free spins at 2×. Each bonus Spy adds 1× from the next spin (max 8× for regular spins, tier cap for purchases). Two or more bonus flags add two spins (15 total max). " +
    "Every three flags during free spins launch Sentry Defense. Each shot has a 30% hit chance. Hits level up the sentry and restore both attempts. Two consecutive misses or level 3 ends defense. Levels 0–3 pay 5× / 8× / 15× / 50× the regular spin cost, independent of the line multiplier. Spare flags carry until free spins end.",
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

async function rollColumn(grid, tiles, column, sound, quick) {
  const drum = make("div", "", "fort-drum");
  const tape = make("div", "", "fort-tape");
  drum.append(tape);
  grid.append(drum);
  if (sound) {
    const steps = (quick ? 10 : 16) + column * 4;
    const runway = document.createDocumentFragment();
    for (let i = 0; i < steps; i++) {
      const slot = make("span", "", "solo-reel");
      slot.append(equipment(Math.floor(Math.random() * symbols.length)));
      runway.append(slot);
    }
    tape.append(runway, ...tiles);
    drum.setAttribute("aria-hidden", "true");
    const end = -100 * steps / 3;
    const duration = (quick ? 620 : 1000) + column * (quick ? 115 : 185);
    await tape.animate([
      { transform: "translateY(0)", easing: "cubic-bezier(.28,.04,.44,1)" },
      { transform: "translateY(" + (end - 1.6) + "%)", offset: .92 },
      { transform: "translateY(" + end + "%)" },
    ], { duration, delay: column * 30, fill: "backwards" }).finished;
    sound.play("stop");
    if (tiles.some(tile => tile.dataset.icon === "7")) sound.play("flag");
    drum.removeAttribute("aria-hidden");
  }
  tape.replaceChildren(...tiles);
}

async function showSlots(stage, result, animate, status, sound) {
  const frames = result?.frames || [{ grid: [1,0,3,4,6,2,5,7,1,3,4,0,2,5,7], wins: [] }];
  const header = make("strong");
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
    defense.replaceChildren();
    footer.dataset.win = "false";
    header.textContent = f.spin ? "FREE SPIN " + f.spin + "  ·  " + f.boost + "×  ·  FLAGS " + f.meter + "/3"
      : "TEAM FORTRESS CLASSIC   •   1.6";
    footer.textContent = spin ? "Spinning…" : "";
    grid.replaceChildren();
    const tiles = f.grid.map(() => make("span", "", "solo-reel"));
    tiles.forEach((tile, i) => land(tile, f.grid[i]));
    if (spin) sound.play("spin");
    await Promise.all(Array.from({ length: 5 }, (_, col) =>
      rollColumn(grid, tiles.slice(col * 3, col * 3 + 3), col, spin && sound, f.spin > 0)
    ));
    if (!result) {
      footer.textContent = "Spy is wild   ·   3 flags start a capture run";
      return;
    }
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 500 300");
    for (const { line, count } of f.wins) {
      const path = document.createElementNS(svg.namespaceURI, "polyline");
      path.setAttribute("points", paylines[line].slice(0, count).map((pos, col) => {
        tiles[pos].classList.add("hit");
        return [50 + col * 100, 50 + pos % 3 * 100].join(",");
      }).join(" "));
      svg.append(path);
    }
    grid.append(svg);
    if (spin && !skip) {
      if (f.extra) sound.play("bonus");
      else if (f.wins.length) sound.play("win");
    }
    for (const round of f.defenses) {
      const log = make("div");
      defense.append(log);
      for (const [i, shot] of round.shots.entries()) {
        if (!spin && i < round.shots.length - 1) continue;
        if (spin && !skip) sound.play(shot.hit ? "defense" : "stop");
        log.dataset.hit = String(shot.hit);
        log.textContent = "SENTRY DEFENSE  /  LV " + shot.level + "  ·  " +
          round.shots.slice(0, i + 1).map(s => s.hit ? "◆" : "○").join(" ") +
          (i === round.shots.length - 1 ? "  +" + round.award + "×" : "  ·  " + shot.left + " left");
        if (spin && !skip) await new Promise(resolve => setTimeout(resolve, 500));
      }
    }
    const bank = result.perLine * f.units;
    const gain = bank - (frames[index - 1]?.units || 0) * result.perLine;
    footer.dataset.win = String(gain > 0);
    footer.textContent = [f.extra && "+" + f.extra + " free spins", f.award && "Defense +" + f.award + "×",
      f.wins.length + (f.wins.length === 1 ? " hit" : " hits"), bank.toLocaleString() + " pts total"].filter(Boolean).join(" · ");
    if (spin) status.textContent = f.remaining ? f.remaining + " free spins remaining" : "Settling…";
  }
  if (motion) {
    const finish = make("button", "Show final result");
    finish.onclick = () => { skip = true; };
    if (frames.length > 1) status.after(finish);
    try {
      for (let i = 0; i < frames.length; i++) {
        if (skip || !stage.offsetWidth) {
          await show(frames.length - 1, false);
          break;
        }
        await show(i, true);
        if (!skip && i < frames.length - 1) await new Promise(resolve => setTimeout(resolve, 850));
      }
    } finally {
      finish.remove();
    }
  } else {
    await show(frames.length - 1, false);
    if (animate) sound.play(frames.length > 1 ? "bonus" : result.returned ? "win" : "stop");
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
export function setupArcade(api) {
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
    const buy = make("details", "", "bonus-buy");
    const tierSelect = make("select");
    const auto = make("details", "", "bonus-buy");
    const stop = make("button");
    stop.hidden = true;
    let series = null;
    function stopAuto() {
      series = null;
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
      label.replaceChildren("Bet per line", perLine);
      for (const cents of denominations) {
        const amount = cents < 100 ? cents + "¢" : "$" + cents / 100;
        perLine.add(new Option(amount + " · " + cents + (cents === 1 ? " pt" : " pts"), cents));
      }
      const description = make("p");
      const confirm = make("button");
      const count = make("select");
      const startAuto = make("button");
      tierSelect.setAttribute("aria-label", "Bonus tier");
      count.setAttribute("aria-label", "Autospin count");
      for (const n of [10, 25, 50]) count.add(new Option(n + " spins", n));
      for (const tier of bonusTiers)
        tierSelect.add(new Option(tier.name + " · " + tier.cost + "×", tier.name));
      function updatePrices() {
        const cost = spinCost();
        const tier = selectedTier();
        total.textContent = "Total " + cost.toLocaleString() + " pts";
        description.textContent = tier.spins + " free spins starting at " + tier.boost +
          "× (max " + tier.cap + "×). " + tier.extraChance + "% chance of one extra spin. " +
          (tier.defense ? "Guaranteed Sentry Defense on spin one. " : "") +
          "Uses your selected lines and bet per line.";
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
        make("p", "Regular spins only. Stop after the current spin and its bonuses."), startAuto);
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
            await new Promise(resolve => setTimeout(resolve, 900));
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
      help.append(make("summary", "Paytable & bonus rules"), pays, panel.lastElementChild);
      const heading = make("div", "", "fort-heading");
      heading.append(panel.firstElementChild, sound.button);
      panel.prepend(heading);
      controls.before(stop);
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
          controls.append(make("small", "Virtual credits · 1¢ = 1 point"), auto, buy);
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
        await showSlots(stage, result, animate, status, sound);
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
            " · Returned " +
            result.returned +
            " pts · Net " +
            (result.returned - result.stake) +
            " pts"
          : game === "slots" ? "Choose your bet per line." : "Choose your stake.";
    }
    function run(action) {
      if (busy || (game !== "slots" && action === "start" && !stake.reportValidity())) return;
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
      controls.inert = stage.inert = true;
      status.textContent = request ? "Playing…" : "Loading…";
      try {
        const data = await api(game, request);
        request = undefined;
        round = data.round;
        last = round || data.result || (last?.version ? null : last);
        if (round) stake.value = round.stake;
        await render(last, !!data.result);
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
