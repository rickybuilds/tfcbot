const ivory = "#fff2cd",
  gold = "#ffc252",
  red = "#ff5467",
  ink = "#132339",
  mint = "#54e6bd",
  blue = "#69c8ff";
export function illustration(game) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 144;
  canvas.setAttribute("aria-hidden", "true");
  const ctx = canvas.getContext("2d");
  ctx.scale(3, 3);
  ctx.lineWidth = 1.6;
  ctx.lineJoin = ctx.lineCap = "round";
  function paint(path, fill, stroke = ink) {
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill(path);
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.stroke(path);
    }
  }
  function box(x, y, w, h, r, color) {
    const path = new Path2D();
    path.roundRect(x, y, w, h, r);
    paint(path, color);
  }
  function circle(x, y, r, color, stroke = ink) {
    const path = new Path2D();
    path.arc(x, y, r, 0, 2 * Math.PI);
    paint(path, color, stroke);
  }
  function shape(d, color, stroke) {
    paint(new Path2D(d), color, stroke);
  }
  function turn(x, y, angle, draw) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    draw();
    ctx.restore();
  }
  function mark(value, x, y, size, color) {
    ctx.font = "900 " + size + "px Georgia, serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = color;
    ctx.fillText(value, x, y + 1);
  }
  function card(x, y, angle, suit, color) {
    turn(x, y, angle, () => {
      box(-11, -15, 22, 30, 3, ivory);
      mark(suit, 0, 1, 19, color);
      mark(suit, -6, -10, 7, color);
    });
  }
  function coin(x, y, r) {
    circle(x, y, r, gold);
    circle(x, y, r * 0.76, "#e68a27", ivory);
    mark("★", x, y, r * 1.23, ivory);
  }
  switch (game) {
    case "brand":
    case "poker":
      card(16, 26, -0.45, "♣", ink);
      card(24, 22, 0, "♦", red);
      card(33, 25, 0.39, "♠", ink);
      if (game === "brand") coin(13, 35, 10);
      break;
    case "casino":
      shape("M4 14L15 23 24 7 33 23 44 14 38 35H10Z", gold);
      box(9, 34, 30, 6, 2, gold);
      for (const [x, y] of [
        [4, 14],
        [24, 7],
        [44, 14],
      ])
        circle(x, y, 3, ivory);
      shape("M24 20L29 26 24 32 19 26Z", red);
      break;
    case "craps":
      turn(17, 18, -0.3, () => {
        box(-12, -12, 24, 24, 5, ivory);
        for (const n of [-6, 0, 6]) circle(n, n, 2.5, ink, null);
      });
      turn(31, 30, 0.24, () => {
        box(-12, -12, 24, 24, 5, red);
        for (const x of [-6, 6])
          for (const y of [-6, 6]) circle(x, y, 2.3, ivory, null);
        circle(0, 0, 2.3, ivory, null);
      });
      break;
    case "blackjack":
      card(16, 24, -0.29, "A", ink);
      card(32, 25, 0.23, "J", red);
      break;
    case "baccarat":
      card(16, 24, -0.29, "♥", red);
      card(32, 25, 0.23, "♦", red);
      break;
    case "roulette":
      circle(24, 24, 21, gold);
      circle(24, 24, 18, ink);
      for (let i = 0; i < 8; i++)
        turn(24, 24, (i * Math.PI) / 4, () =>
          shape("M-3 -17H3L2 -9H-2Z", i ? red : mint, null),
        );
      circle(24, 24, 9, gold);
      circle(24, 24, 4, ink);
      circle(36, 13, 3, ivory);
      break;
    case "keno":
      for (const [x, y, n, c] of [
        [15, 29, "8", mint],
        [24, 15, "2", red],
        [34, 31, "7", gold],
      ]) {
        circle(x, y, 12, c);
        circle(x, y, 8, ivory, null);
        mark(n, x, y, 14, ink);
      }
      break;
    case "coinflip":
      coin(19, 28, 16);
      coin(32, 17, 13);
      break;
    case "duel":
      for (const angle of [-0.76, 0.76])
        turn(24, 24, angle, () => {
          box(-3, 9, 6, 16, 2, gold);
          shape("M-4 11V-16L0 -24 4 -16V11Z", ivory);
          box(-10, 8, 20, 5, 2, gold);
        });
      break;
    case "rocket":
      turn(24, 24, 0.72, () => {
        shape("M-5 10Q-7 17 0 27Q7 17 5 10", gold);
        shape("M-5 -2Q-16 0 -14 15L0 8 14 15Q16 0 5 -2", red);
        shape("M-6 11Q-14 -9 0 -25Q14 -9 6 11Z", ivory);
        shape("M-6 -15L0 -25 6 -15Z", red);
        circle(0, -5, 4, blue);
      });
      break;
    case "slots":
      box(4, 10, 37, 30, 5, red);
      box(7, 16, 31, 17, 2, ivory);
      mark("777", 22, 24, 16, "#c5203b");
      box(15, 36, 15, 4, 1, gold);
      circle(43, 12, 4, gold);
      break;
    case "highlow":
      shape("M4 24L15 7 26 24H20V39H10V24Z", mint);
      shape("M22 24L33 41 44 24H38V9H28V24Z", red);
      break;
    case "plinko":
      for (let row = 0; row < 4; row++)
        for (let i = 0; i <= row; i++)
          circle(24 + (i - row / 2) * 11, 12 + row * 8, 3, ivory);
      circle(34, 10, 6, red);
      box(6, 40, 36, 5, 2, gold);
      break;
  }
  return canvas;
}
export function decorateCasino(buttons) {
  document.querySelector("header h1").before(illustration("brand"));
  for (const button of buttons) {
    const label = document.createElement("span");
    label.textContent = button.textContent;
    button.replaceChildren(illustration(button.dataset.game), label);
  }
}
