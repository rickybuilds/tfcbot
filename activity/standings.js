import { illustration } from "./marquee";
const el = (id) => document.getElementById("rank-" + id);
const format = (n) => n.toLocaleString("en-US");
const signed = (n) => (n > 0 ? "+" : "") + format(n);
function node(tag, text, style = "") {
  const element = document.createElement(tag);
  element.textContent = text;
  element.className = style;
  return element;
}
function total(games) {
  return games.reduce(
    (sum, g) => ({
      profit: sum.profit + g.profit,
      volume: sum.volume + g.volume,
    }),
    { profit: 0, volume: 0 },
  );
}
export function setupStandings(api, buttons) {
  const names = new Map();
  for (const button of buttons) {
    const game = button.dataset.game;
    if (game === "casino") continue;
    names.set(game, button.textContent);
    el("game").add(new Option(button.textContent, game));
  }
  el("title").prepend(illustration("casino"));
  let players = [],
    metric = "profit",
    limit = 10,
    timer,
    revision = 0,
    signature;
  function scorecard(player) {
    el("name").textContent = player.name;
    const games = [...player.games].sort((a, b) => b.profit - a.profit);
    const rows = [{ game: "", ...total(games) }, ...games].map(
      ({ game, profit, volume }) => {
        const row = node("div", "", "score-line");
        const title = node("strong", game ? names.get(game) || game : "Total");
        if (names.has(game)) title.prepend(illustration(game));
        row.append(
          title,
          node("span", format(volume)),
          node("b", signed(profit), profit < 0 ? "loss" : "gain"),
        );
        return row;
      },
    );
    const labels = node("div", "", "score-line");
    labels.append(
      ...["Game", "Wagered", "Net pts"].map((label) => node("small", label)),
    );
    el("breakdown").replaceChildren(labels, ...rows);
    el("card").showModal();
  }
  function render() {
    const game = el("game").value;
    const ranked = [];
    for (const player of players) {
      const games = player.games.filter((g) => !game || game === g.game);
      if (!games.length) continue;
      const best = games.reduce((a, b) => (a[metric] >= b[metric] ? a : b));
      ranked.push({ ...player, ...total(games), best });
    }
    ranked.sort(
      (a, b) => b[metric] - a[metric] || a.name.localeCompare(b.name),
    );
    ranked.forEach(
      (p, i) =>
        (p.rank =
          i && p[metric] === ranked[i - 1][metric]
            ? ranked[i - 1].rank
            : i + 1),
    );
    el("count").textContent =
      "All time · " +
      format(ranked.length) +
      (ranked.length === 1 ? " player" : " players");
    function row(p, kind) {
      const button = node("button", "", kind);
      button.type = "button";
      button.onclick = () => scorecard(p);
      button.dataset.place = p.rank;
      const rank = node("span", "#" + p.rank, "rank-number");
      const name = node("strong", p.name + (p.you ? " (you)" : ""));
      name.dir = "auto";
      const score = node(
        "b",
        metric === "profit" ? signed(p.profit) : format(p.volume),
        p[metric] < 0 ? "loss" : "gain",
      );
      if (kind === "medalist") {
        rank.prepend(illustration("casino"));
        button.append(rank, name, score);
      } else {
        const best = node(
          "span",
          names.get(p.best.game) || p.best.game,
          "rank-best",
        );
        if (names.has(p.best.game)) best.prepend(illustration(p.best.game));
        best.title = metric === "profit" ? "Best net result" : "Most wagered";
        button.append(rank, name, best, score);
      }
      return button;
    }
    el("podium").replaceChildren(
      ...ranked.slice(0, 3).map((p) => row(p, "medalist")),
    );
    const self = ranked.find((p) => p.you);
    const mine = el("self");
    mine.hidden = !self;
    if (self) {
      mine.textContent =
        "Your rank   #" +
        self.rank +
        "   ·   " +
        (metric === "profit" ? signed(self.profit) : format(self.volume)) +
        " pts   ·   View scorecard  ›";
      mine.onclick = () => scorecard(self);
    }
    const query = el("search").value.trim().toLowerCase();
    const matches = ranked.filter((p) => p.name.toLowerCase().includes(query));
    el("message").textContent = !ranked.length
      ? "No settled wagers yet. Play a round to claim the first spot."
      : !matches.length
        ? "No matching players."
        : "";
    el("list").replaceChildren(
      ...matches.slice(0, limit).map((p) => row(p, "standing")),
    );
    el("more").hidden = matches.length <= limit;
  }
  function reset() {
    limit = 10;
    render();
  }
  el("game").onchange = el("search").oninput = reset;
  el("more").onclick = () => {
    limit += 20;
    render();
  };
  for (const button of el("mode").children)
    button.onclick = () => {
      metric = button.dataset.stat;
      for (const choice of el("mode").children)
        choice.setAttribute("aria-pressed", choice === button);
      reset();
    };
  return function select(visible) {
    clearTimeout(timer);
    const request = ++revision;
    if (!visible) return;
    async function refresh() {
      try {
        const data = await api("leaderboard");
        if (request !== revision) return;
        const key = JSON.stringify(data.players);
        if (key !== signature) {
          players = data.players;
          signature = key;
          render();
        }
      } catch {
        if (request === revision) {
          signature = null;
          el("message").textContent = "Standings unavailable. Retrying…";
        }
      } finally {
        if (request === revision) timer = setTimeout(refresh, 10000);
      }
    }
    void refresh();
  };
}
