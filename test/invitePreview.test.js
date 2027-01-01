"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { card, demo, parseCommand } = require("../scripts/invitePreview");
const { EmbedBuilder, ButtonBuilder } = require("discord.js");

test("only human commands from the configured channel are accepted", () => {
  const msg = { channel_id: "settings", author: {}, content: "!testinvite demo" };
  const parse = overrides => parseCommand({ ...msg, ...overrides }, "settings");
  assert.equal(parse({}), "DEMO");
  assert.equal(parse({ content: "!testinvite" }), "");
  assert.equal(parse({ content: "!testinvite stop" }), "STOP");
  assert.equal(parse({ content: "!testinvite xbfkgm" }), "XBFKGM");
  assert.equal(parse({ channel_id: "pickup" }), null);
  assert.equal(parse({ author: { bot: true } }), null);
  assert.equal(parse({ webhook_id: "1" }), null);
  assert.equal(parse({ content: "!testinvite abcdef extra" }), null);
});

test("demo progresses without server access and keeps both links disabled", async () => {
  for (let i = 2; i <= 8; i++) {
    const body = await card(demo(), i, {});
    assert.equal(body.embeds.length, 1);
    assert.ok(body.embeds[0].description.includes(i + "/8"));
    assert.match(body.embeds[0].image.url, /openfire_lowgrens\.webp$/);
    assert.equal(body.embeds[0].fields.length, 2);
    for (const embed of body.embeds) new EmbedBuilder(embed).toJSON();
    for (const button of body.components[0].components) assert.ok(new ButtonBuilder(button).toJSON().disabled);
    assert.deepEqual(body.allowed_mentions.parse, []);
  }
});

test("live roster verifies map and Steam identity, closed matches never query", async () => {
  const match = { ...demo(), demo: false, active: true, id: "XBFKGM",
    links: { Ricky: ["STEAM_0:0:1"], Aron: ["STEAM_0:0:2"] } };
  const servers = { central: { name: "Chicago", url: "https://example.org" } };
  const calls = [];
  const query = async (...args) => {
    calls.push(args);
    return 'map : openfire_lowgrens\nplayers : 1 active\n# 1 "Alias" 5 STEAM_0:0:1\n1 user';
  };
  const render = () => card(match, 0, servers, query);
  const body = await render();
  assert.deepEqual(calls, [["central", "status", 1]]);
  assert.equal(body.embeds.length, 1);
  assert.equal(body.components[0].components[0].disabled, false);
  assert.equal(body.components[0].components[0].url, servers.central.url);
  assert.match(body.embeds[0].fields[0].value, /🟢 Ricky.*❔ Emilio.*⚪ Aron/s);
  match.map = "other";
  assert.match((await render()).embeds[0].description, /Waiting for map/);
  match.active = false;
  const closed = await render();
  assert.equal(closed.embeds.length, 1);
  assert.ok(closed.components[0].components[0].disabled);
  assert.equal(calls.length, 2);
});
