const el = (id) => document.getElementById(id);
const multiplier = (n) => (n / 100).toFixed(2) + "×";
function flightScene(canvas) {
  const ctx = canvas.getContext("2d");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const stars = Array.from({ length: 100 }, () => [
    Math.random(),
    Math.random(),
    Math.random() * 1.3 + 0.3,
  ]);
  function dot(x, y, r, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  return (time, burst) => {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h) return;
    const scale = Math.min(devicePixelRatio, 2);
    if (
      canvas.width !== Math.round(w * scale) ||
      canvas.height !== Math.round(h * scale)
    ) {
      canvas.width = Math.round(w * scale);
      canvas.height = Math.round(h * scale);
    }
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const t = reduced.matches ? 0 : Math.max(0, time);
    for (const [u, v, size] of stars)
      dot((u * w - ((t * 0.018 * size) % w) + w) % w, v * h, size, "#d6ecff99");
    const p = 1 - Math.exp(-t / 8500);
    const x = w * (0.12 + 0.76 * p),
      y = h * (0.84 - 0.67 * p * p);
    ctx.strokeStyle = "#67e3e5";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0.12 * w, 0.84 * h);
    ctx.quadraticCurveTo((x + 0.12 * w) / 2, 0.84 * h, x, y);
    ctx.stroke();
    if (burst != null) {
      const age = reduced.matches ? 0.25 : Math.min(1, burst / 1100);
      ctx.globalAlpha = 1 - age;
      for (let i = 0; i < 60; i++) {
        const radius = age * (40 + (i % 11) * 10);
        dot(
          x + Math.cos(i * 2.4) * radius,
          y + Math.sin(i * 2.4) * radius + age * age * 52,
          2 + (i % 4),
          i % 2 ? "#ff9257" : "#ffe9a1",
        );
      }
      ctx.globalAlpha = 1;
      return;
    }
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-Math.atan2(1.34 * p * h, 0.76 * w) - 0.16);
    const zoom = Math.min(1, w / 450);
    ctx.scale(zoom, zoom);
    if (t > 0) {
      for (let i = 0; i < 12; i++) {
        const d = (t / 15 + i * 8) % 96;
        dot(
          -24 - d,
          Math.sin(d * 0.14) * 4,
          2 + d * 0.08,
          "rgba(175,212,230," + (0.35 - d * 0.0035) + ")",
        );
      }
      ctx.fillStyle = "#ff9745";
      ctx.beginPath();
      ctx.moveTo(-17, -6);
      ctx.lineTo(-46 - 7 * Math.sin(t / 35), 0);
      ctx.lineTo(-17, 6);
      ctx.fill();
      dot(-23, 0, 5, "#ffeb94");
    }
    for (const side of [-1, 1]) {
      ctx.fillStyle = "#fa6954";
      ctx.beginPath();
      ctx.moveTo(-5, side * 7);
      ctx.lineTo(-22, side * 17);
      ctx.lineTo(-18, 0);
      ctx.fill();
    }
    ctx.fillStyle = "#fcf1de";
    ctx.beginPath();
    ctx.moveTo(-18, -7);
    ctx.quadraticCurveTo(10, -14, 27, 0);
    ctx.quadraticCurveTo(10, 14, -18, 7);
    ctx.fill();
    dot(5, 0, 6, "#143249");
    dot(5, 0, 4, "#53dae8");
    dot(6, -1, 1.6, "white");
    ctx.restore();
  };
}
export function setupRocket(api) {
  const panel = el("rocket"),
    stake = el("flight-stake"),
    auto = el("flight-auto"),
    button = el("flight-action");
  const scene = flightScene(el("sky"));
  let state,
    received,
    frame,
    timer,
    revision = 0,
    sending = false,
    warning = "",
    signature;
  function paint() {
    if (panel.hidden) return;
    frame = requestAnimationFrame(paint);
    if (!state) return;
    const now = state.now + performance.now() - received;
    const betting = state.phase === "betting",
      flying = state.phase === "flying";
    const mine = state.players.find((p) => p.you);
    const elapsed = now - state.launch;
    const stale = now - state.now > 3000;
    const rate = flying
      ? Math.min(
          10000,
          Math.floor(
            100 *
              Math.exp((Math.min(now, state.now + 650) - state.launch) / 10000),
          ),
        )
      : state.rate;
    const seconds = Math.max(0, Math.ceil(-elapsed / 1000));
    el("flight-rate").textContent = betting ? seconds + "s" : multiplier(rate);
    el("flight-phase").textContent = stale
      ? "Reconnecting…"
      : betting
        ? "Launch countdown"
        : flying
          ? "In flight"
          : state.phase === "landed"
            ? "Landed"
            : "Crashed";
    const cash = mine && mine.rate === undefined && flying;
    button.disabled =
      sending || stale || !(cash || (!mine && betting && seconds > 0));
    button.textContent = sending
      ? "Confirming…"
      : cash
        ? "Cash out · " + Math.floor((mine.stake * rate) / 100) + " pts"
        : mine
          ? mine.rate === undefined
            ? "Bet placed"
            : "Settled"
          : betting
            ? "Place bet"
            : "Next round";
    scene(
      (state.finish ?? now) - state.launch,
      state.phase === "crashed" ? Math.max(0, now - state.finish) : null,
    );
  }
  function render() {
    const mine = state.players.find((p) => p.you);
    stake.disabled = auto.disabled = !!mine;
    el("balance").textContent = state.balance.toLocaleString();
    el("flight-status").textContent =
      warning ||
      (mine
        ? mine.rate === 0
          ? "Crashed · Lost " + mine.stake + " pts"
          : mine.rate
            ? "Cashed out at " +
              multiplier(mine.rate) +
              " · Returned " +
              mine.returned +
              " pts"
            : "On board · " +
              mine.stake +
              " pts" +
              (mine.auto ? " · Auto at " + multiplier(mine.auto) : "")
        : "One bet per player each round.");
    const key = JSON.stringify([state.history, state.players]);
    if (signature === key) return;
    signature = key;
    el("flight-history").replaceChildren(
      ...state.history.map((item) => {
        const badge = document.createElement("span");
        badge.textContent = multiplier(item.rate);
        badge.className = item.safe ? "safe" : item.rate < 200 ? "low" : "";
        return badge;
      }),
    );
    const list = el("flight-players");
    list.replaceChildren(
      ...state.players.map((p) => {
        const row = document.createElement("li"),
          name = document.createElement("strong"),
          status = document.createElement("span");
        name.textContent = p.name + (p.you ? " (you)" : "") + " · " + p.stake;
        status.textContent =
          p.rate === undefined
            ? "Aboard"
            : p.rate === 0
              ? "Lost"
              : multiplier(p.rate) + " → " + p.returned + " pts";
        if (p.rate) status.className = "safe";
        row.append(name, status);
        return row;
      }),
    );
    if (!state.players.length) list.textContent = "No bets yet.";
  }
  async function update(body) {
    clearTimeout(timer);
    const request = ++revision;
    if (body) {
      sending = true;
      warning = "";
      button.disabled = true;
    }
    try {
      const data = await api("rocket", body);
      if (request !== revision) return;
      if (
        state?.id !== data.id ||
        body ||
        data.players.some((p) => p.you) ||
        warning === "Checking wager status…"
      )
        warning = "";
      state = data;
      received = performance.now();
      render();
    } catch (error) {
      if (request !== revision) return;
      if (body)
        warning = error.status ? error.message : "Checking wager status…";
      el("flight-status").textContent = warning || error.message;
    } finally {
      if (request === revision) {
        sending = false;
        const untilLaunch =
          state?.phase === "betting" ? state.launch - state.now : Infinity;
        timer = setTimeout(
          () => update(),
          Math.min(body ? 100 : 400, untilLaunch),
        );
      }
    }
  }
  el("flight-form").onsubmit = (event) => {
    event.preventDefault();
    if (button.disabled || sending || !state) return;
    const body = {
      id: crypto.randomUUID(),
      roundId: state.id,
      action: state.phase === "betting" ? "bet" : "cash",
    };
    if (body.action === "bet") {
      body.stake = stake.valueAsNumber;
      body.auto = auto.value ? Math.round(auto.valueAsNumber * 100) : null;
    }
    void update(body);
  };
  return {
    limit(max) {
      stake.max = max;
      stake.value = Math.min(10, max);
    },
    select(game) {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      revision++;
      panel.hidden = game !== "rocket";
      if (panel.hidden) return;
      state = null;
      sending = false;
      button.disabled = true;
      void update();
      paint();
    },
  };
}
