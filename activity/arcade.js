import {
  names,
  symbols,
  triples,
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
  slots:
    triples.map((x, i) => symbols[i] + " × 3 pays " + x + "×").join(" · ") +
    " · Each line count includes all earlier paths. Arrows show top, middle or bottom for the newest line. Total stake splits equally over active lines. Three matching symbols per line pay the listed multiple of that share. Returns round down once. ⚡ substitutes for any fruit, bell, gem or seven. Three wilds pay as sevens. " +
    "🔑 Anywhere on the paid spin, 3 / 4 / 5+ keys unlock 5 / 8 / 12 free spins. Line wins start at 2×. Each wild adds 1× from the next spin up to 8×. Two or more keys add two spins (15 total max). Every three bonus keys open a vault worth 5× (80%), 15× (18%) or 50× (2%) of the total stake. Leftover keys expire.",
  plinko: "Eight even left/right bounces. Returns round down to whole points.",
  highlow:
    "Ace high. Each card comes from a fresh deck. Ties push. Collect after a win or keep going to 25×. Returns round down each step.",
  poker:
    "Tap cards to hold them, then draw once. " +
    Object.entries(hands)
      .map(([name, x]) => name + " " + x + "×")
      .join(" · "),
};
async function spinReel(reel, index, result) {
  const strip = make("span", "", "reel-strip");
  const steps = 10 + index * 5;
  let symbol = Math.floor(Math.random() * symbols.length);
  for (let i = 0; i < steps; i++) {
    strip.append(make("span", symbols[symbol]));
    const offset = 1 + Math.floor(Math.random() * (symbols.length - 1));
    symbol = (symbol + offset) % symbols.length;
  }
  reel.setAttribute("aria-hidden", "true");
  reel.append(strip);
  await strip.animate(
    [{ transform: "translateY(0)" }, { transform: "translateY(-" + (steps - 1) * 100 + "%)" }],
    { duration: steps * 44, easing: "cubic-bezier(.35,0,.4,1)" },
  ).finished;
  reel.textContent = symbols[result];
  reel.removeAttribute("aria-hidden");
}

async function showSlots(stage, result, animate, status) {
  const frames = result?.frames || [{ grid: [1,0,3,4,6,2,5,7,1], wins: [] }];
  const header = make("strong");
  const grid = make("div", "", "vault-grid");
  const footer = make("div");
  stage.append(header, grid, footer);
  const motion = animate && !matchMedia("(prefers-reduced-motion: reduce)").matches;
  async function show(index, spin) {
    const f = frames[index];
    header.textContent = index ? "FREE SPIN " + index + "  ·  " + f.boost + "×  ·  🔑 " + f.meter + "/3"
      : "VAULT 27  /  THREE REELS";
    footer.textContent = spin ? "Spinning…" : "";
    grid.replaceChildren();
    const tiles = f.grid.map(() => make("span", "", "solo-reel"));
    grid.append(...tiles);
    await Promise.all(tiles.map((tile, i) => {
      if (spin) return spinReel(tile, Math.floor(i / 3), f.grid[i]);
      tile.textContent = symbols[f.grid[i]];
    }));
    if (!result) {
      footer.textContent = "⚡ Wild   ·   🔑 Collect 3 to unlock";
      return;
    }
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 300 300");
    for (const line of f.wins) {
      const path = document.createElementNS(svg.namespaceURI, "polyline");
      path.setAttribute("points", paylines[line].map((pos, col) => {
        tiles[pos].classList.add("hit");
        return [50 + col * 100, 50 + pos % 3 * 100].join(",");
      }).join(" "));
      svg.append(path);
    }
    grid.append(svg);
    const bank = Math.floor(result.stake * f.units / result.lines);
    footer.textContent = [f.extra && "+" + f.extra + " free spins", f.award && "Vault +" + f.award + "×",
      f.wins.length + " hits", bank + " pts total"].filter(Boolean).join(" · ");
    if (spin) status.textContent = f.remaining ? f.remaining + " free spins remaining" : "Settling…";
  }
  if (motion) {
    let skip = false;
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
  } else await show(frames.length - 1, false);
  if (frames.length > 1) {
    const review = make("select");
    review.setAttribute("aria-label", "Review bonus spins");
    frames.forEach((f, i) => review.add(new Option((i ? "Free spin " + i : "Trigger") +
      " · " + f.boost + "×" + (f.award ? " · Vault +" + f.award + "×" : ""), i)));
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
    el("casino-games").append(tab);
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
    const lineLabel = make("label", "Lines");
    if (game === "slots") {
      paylines.forEach((path, i) => lines.add(new Option((i + 1) + " · " +
        path.map(pos => ["↑", "–", "↓"][pos % 3]).join(""), i + 1)));
      lines.value = "27";
      lineLabel.append(lines);
      label.firstChild.data = "Total stake (pts)";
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
      help.append(make("summary", "Paytable & bonus rules"), panel.lastElementChild);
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
      node.onclick = action ? () => run(action) : () => load();
      controls.append(node);
    }
    async function render(result, animate) {
      stage.replaceChildren();
      controls.replaceChildren();
      hold = Array(5).fill(false);
      if (!round) {
        controls.append(label);
        if (game === "slots") controls.append(lineLabel);
        button({ slots: "Spin", plinko: "Drop" }[game] || "Deal", "start");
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
        await showSlots(stage, result, animate, status);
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
          : "Choose your stake.";
    }
    function run(action) {
      if (busy || (action === "start" && !stake.reportValidity())) return;
      request = {
        id: crypto.randomUUID(),
        action,
        version: round?.version,
        stake: round?.stake ?? stake.valueAsNumber,
        ...(game === "slots" ? { lines: Number(lines.value) } : {}),
        hold: [...hold],
      };
      void load();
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
      } catch (error) {
        status.textContent = error.message;
        if (error.status === 400) request = undefined;
        controls.replaceChildren();
        button(request ? "Retry" : "Reload");
      } finally {
        controls.inert = stage.inert = false;
        busy = false;
      }
    }
    panels.set(game, { panel, stake, load });
  }
  return {
    limit(max) {
      for (const { stake } of panels.values()) {
        stake.max = max;
        stake.value = Math.min(max, 10);
      }
    },
    select(game) {
      for (const [name, { panel, load }] of panels) {
        panel.hidden = game !== name;
        if (!panel.hidden) void load();
      }
    },
  };
}
