"use strict";
const { createCanvas, GlobalFonts } = require("@napi-rs/canvas");
for (const weight of [500, 700]) {
  const file = require.resolve("@fontsource/inter/files/inter-latin-" + weight + "-normal.woff");
  GlobalFonts.registerFromPath(file, "Roster" + weight);
}

function renderRoster(teams) {
  const height = 32 + 21 * Math.max(...teams.map(t => t.players.length));
  const canvas = createCanvas(1120, height * 2);
  const ctx = canvas.getContext("2d");
  ctx.scale(2, 2);
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  function draw(text, x, y, heading) {
    ctx.font = (heading ? "15px Roster700" : "15px Roster500") + ", sans-serif";
    const chars = Array.from(text);
    while (chars.length && ctx.measureText(text).width > 249) {
      chars.pop();
      text = chars.join("") + "…";
    }
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = "rgba(17,19,29,0.8)";
    ctx.strokeText(text, x, y);
    ctx.fillStyle = heading ? "#f7f8ff" : "#dadce8";
    ctx.fillText(text, x, y);
  }
  function circle(x, y, radius, fill) {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
  }
  teams.forEach(({ title, players }, i) => {
    const x = 3 + i * 280;
    circle(x + 8, 13, 8, i ? "#ef465b" : "#55aff5");
    draw(title, x + 22, 13, true);
    players.forEach(({ name, mark }, row) => {
      const y = 38 + row * 21;
      if (mark === "❔") draw("?", x + 3, y, true);
      else if (mark) circle(x + 7, y, 5, mark === "🟢" ? "#43ce93" : "#c6c8d3");
      draw(name, x + (mark ? 22 : 0), y, false);
    });
  });
  return canvas.toBuffer("image/png");
}

module.exports = { renderRoster };
