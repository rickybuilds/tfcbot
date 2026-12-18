import {
  names,
  symbols,
  triples,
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
    " · Any two cherries pay 2×.",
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
  const steps = 12 + index * 5 + Math.floor(Math.random() * 3);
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
    { duration: steps * 70, easing: "cubic-bezier(.35,0,.4,1)" },
  ).finished;
  reel.textContent = symbols[result];
  reel.removeAttribute("aria-hidden");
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
    panel.append(
      make("h2", name),
      stage,
      status,
      controls,
      make("small", rules[game]),
    );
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
        const spin = animate && !matchMedia("(prefers-reduced-motion: reduce)").matches;
        (result?.reels || [0, 3, 4]).forEach((r, i) => {
          const reel = make("span", "", "solo-reel");
          stage.append(reel);
          if (spin) animations.push(spinReel(reel, i, r));
          else reel.textContent = symbols[r];
        });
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
