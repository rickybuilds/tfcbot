"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createCanvas, loadImage } = require("@napi-rs/canvas");
const { renderRoster } = require("./index");
const { card, demo } = require("../invitePreview");

test("red column pixels stay fixed regardless of blue names", async () => {
  const preview = {};
  await card(demo(), 6, {}, null, preview);
  const read = async () => {
    const image = await loadImage(renderRoster(preview.teams));
    const ctx = createCanvas(image.width, image.height).getContext("2d");
    ctx.drawImage(image, 0, 0);
    assert.equal(ctx.getImageData(0, 0, 1, 1).data[3], 0);
    return ctx.getImageData(560, 0, 560, image.height).data;
  };
  const before = await read();
  assert.ok(before.some(Boolean));
  preview.teams[0].players[0].name = "W".repeat(60);
  preview.teams[0].players[1].name = "i";
  assert.deepEqual(await read(), before);
});
