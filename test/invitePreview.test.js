"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { card, demo, parseCommand } = require("../scripts/invitePreview");
const { createComponentBuilder, MessageFlags } = require("discord.js");

function container(body) {
  assert.equal(body.flags, MessageFlags.IsComponentsV2);
  assert.equal(body.components.length, 1);
  const box = createComponentBuilder(body.components[0]).toJSON();
  const watch = box.components.at(-1).components[1];
  assert.equal(watch.label, "Watch Live");
  assert.equal(watch.url, "https://nonamepickup.servehalflife.com/live.html");
  assert.equal(watch.disabled, false);
  assert.equal(box.type, 17);
  assert.equal(box.components[1].type, 12);
  assert.match(box.components[3].content, /Blue Team.*Red Team/);
  return box;
}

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

test("demo progresses without server access and keeps Join Game disabled", async () => {
  for (let i = 2; i <= 8; i++) {
    const body = await card(demo(), i, {});
    const box = container(body);
    assert.equal(box.accent_color, i === 8 ? 0x48cf95 : 0xffb64c);
    assert.ok(box.components[2].content.includes(i + "/8"));
    assert.match(box.components[1].items[0].media.url, /openfire_lowgrens\.webp$/);
    assert.ok(box.components.at(-1).components[0].disabled);
    assert.deepEqual(body.allowed_mentions.parse, []);
  }
});

test("preview uses inert predictions, separate silent reminders and a stable countdown", async () => {
  const preview = {};
  const m = demo();
  m.names.Fox = "<@123456789012345678> @everyone";
  const render = async (step, now) => {
    const body = await card(m, step, {}, null, preview, now);
    assert.deepEqual(body.allowed_mentions, { parse: [] });
    const box = container(body);
    const picks = box.components.at(-2).components;
    assert.equal(picks.length, 4);
    assert.match(picks[0].label, /54%/);
    assert.match(picks[1].label, /46%/);
    assert.match(picks[2].label, /Tie/);
    assert.equal(picks[3].label, "My Bet");
    for (const pick of picks) {
      assert.ok(pick.disabled);
      assert.match(pick.custom_id, /^invite_preview_only_/);
    }
    return box.components.map(c => c.content).join(" ");
  };
  await render(5, 0);
  assert.equal(preview.reminder, null);
  const six = await render(6, 4000);
  assert.match(six, /Waiting for\*\* Kix/);
  assert.doesNotMatch(six, /please join/);
  assert.match(preview.reminder.content, /6\/8/);
  assert.doesNotMatch(preview.reminder.content, /@/);
  assert.deepEqual(preview.reminder.allowed_mentions, { parse: [] });
  assert.equal(preview.reminder.flags, MessageFlags.SuppressNotifications);
  await render(7, 8000);
  assert.match(preview.reminder.content, /7\/8/);
  assert.match(await render(8, 12000), /Closes <t:32:R>/);
  assert.equal(preview.reminder, null);
  assert.match(await render(8, 24000), /Closes <t:32:R>/);
  assert.match(await render(8, 32000), /Predictions · Closed/);
  assert.equal(preview.demoFinished, true);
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
  const parts = container(body).components;
  assert.equal(parts.at(-1).components[0].disabled, false);
  assert.equal(parts.at(-1).components[0].url, servers.central.url);
  assert.match(parts[3].content, /🟢 Ricky.*❔ Emilio.*⚪ Aron/s);
  match.map = "other";
  assert.match(container(await render()).components[2].content, /Waiting for map/);
  match.live = true;
  const live = container(await render());
  assert.equal(live.accent_color, 0x4295ff);
  assert.doesNotMatch(JSON.stringify(live), /Unknown/);
  match.active = false;
  const closed = await render();
  const box = container(closed);
  assert.equal(box.accent_color, 0x555963);
  assert.doesNotMatch(JSON.stringify(box), /❔|Unknown/);
  assert.equal(box.components.at(-1).components[0].disabled, false);
  assert.equal(calls.length, 2);
});
