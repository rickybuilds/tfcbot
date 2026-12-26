"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { classTag, classBadge, registerClassEmojis } = require("../services/classEmojis");

test("class badges reuse application emojis and fall back until registered", async () => {
  assert.equal(classBadge(classTag("Medic")), "`MED`");
  assert.equal(classBadge(classTag("unknown")), "`—`");
  const items = [];
  const application = { emojis: {
    fetch: async () => items.slice(),
    async create({ name, attachment }) {
      const png = fs.readFileSync(attachment);
      assert.equal(png.readUInt32BE(16), 128);
      assert.equal(png.readUInt32BE(20), 128);
      assert.ok(png.length < 256 * 1024);
      const emoji = { name, toString: () => `<:${name}:123>` };
      items.push(emoji);
      return emoji;
    },
  } };
  await registerClassEmojis(application);
  assert.equal(items.length, 10);
  await registerClassEmojis(application);
  assert.equal(items.length, 10);
  assert.equal(classBadge(classTag("Medic")), "<:tfc_medic:123>");
  assert.equal(classBadge(classTag("hwguy")), "<:tfc_heavy:123>");
});
