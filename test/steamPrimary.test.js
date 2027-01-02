"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { Collection, MessageFlags } = require("discord.js");
const { SteamLinks } = require("../lib/steamLinks");
const { DuelManager } = require("../oneVOne/manager");
const steamids = require("../commands/steam/steamids");
const linksteam = require("../commands/steam/linksteam");

const id = "184467143520288768";
const a = "STEAM_0:0:15461971";
const b = "STEAM_0:1:5382099";
const member = { roles: { cache: new Set(["admin"]) } };

async function setup(t) {
  const previous = process.env.ADMIN_ROLE_ID;
  process.env.ADMIN_ROLE_ID = "admin";
  const steamLinks = new SteamLinks(":memory:");
  t.after(() => {
    steamLinks.close();
    if (previous === undefined) delete process.env.ADMIN_ROLE_ID;
    else process.env.ADMIN_ROLE_ID = previous;
  });
  await steamLinks.run(`CREATE TABLE player_steam_ids(discord_id TEXT, steam_id TEXT, display_name TEXT,
    is_primary INTEGER, notes TEXT, created_at INTEGER, updated_at INTEGER, PRIMARY KEY(discord_id,steam_id))`);
  await steamLinks.run("CREATE TABLE player_identities(steam_id TEXT, discord_id TEXT)");
  await steamLinks.run("CREATE TABLE ratings(player_id TEXT, display_name TEXT)");
  await steamLinks.run("INSERT INTO ratings VALUES (?, 'davjs')", [id]);
  const sent = [];
  const message = { member, author: { id }, mentions: { users: new Collection() }, channel: { send: body => sent.push(body) } };
  const run = async (command, args, admin = true) => {
    await command.execute({ ...message, member: admin ? member : null }, args, { steamLinks });
    return sent.at(-1);
  };
  const click = async (customId, admin = true) => {
    const result = {};
    await steamids.handleInteraction({
      customId, member: admin ? member : null, isButton: () => true,
      deferUpdate: async () => {}, editReply: body => { result.card = body; },
      followUp: body => { result.notice = body; }, reply: body => { result.notice = body; }
    }, { steamLinks });
    return result;
  };
  return { steamLinks, run, click, duel: new DuelManager({ steamLinks }) };
}

test("linksteam keeps the first primary on later links and re-links", async t => {
  const { run, steamLinks, duel } = await setup(t);
  assert.equal(await run(linksteam, [id, a], false), "❌ Admin only.");
  const first = await run(linksteam, [id, a]);
  assert.equal(first.embeds[0].data.fields[1].name, "Primary Steam ID");
  const next = await run(linksteam, [id, b]);
  assert.equal(next.embeds[0].data.fields[1].name, "Secondary Steam ID");
  await run(linksteam, [id, b]);
  await run(linksteam, [id, a]);
  assert.equal((await steamLinks.getSteamIds(id)).length, 2);
  assert.deepEqual(await duel.primarySteamId(id), { ok: true, steamId: a });
});

test("admins can repair double or missing primaries without unlinking, other users cannot", async t => {
  const { run, steamLinks, click, duel } = await setup(t);
  await steamLinks.linkSteam(id, a);
  await steamLinks.linkSteam(id, b);
  await steamLinks.linkSteam("other", a);
  for (const flag of [1, 0]) {
    await steamLinks.run("UPDATE player_steam_ids SET is_primary=? WHERE discord_id=?", [flag, id]);
    const card = await run(steamids, [id]);
    assert.match(card.embeds[0].toJSON().fields[0].value, /1v1 is unavailable/);
    assert.equal((await run(steamids, [], false)).components.length, 0);
    const buttons = card.components[0].toJSON().components;
    assert.equal(buttons.length, 2);
    const key = buttons.find(btn => btn.custom_id.endsWith(b)).custom_id;
    assert.equal((await click(key, false)).notice.flags, MessageFlags.Ephemeral);
    assert.equal((await duel.primarySteamId(id)).reason, "ambiguous");
    const updated = await click(key);
    assert.equal(updated.card.components[0].components.length, 1);
    assert.equal(updated.notice.flags, MessageFlags.Ephemeral);
    assert.deepEqual(await duel.primarySteamId(id), { ok: true, steamId: b });
    assert.equal((await steamLinks.getSteamIds(id)).length, 2);
    assert.equal((await steamLinks.getSteamIds("other"))[0].is_primary, 1);
  }
});

test("activity counts completed games once and stale buttons cannot clear the primary", async t => {
  const { run, steamLinks, click } = await setup(t);
  await steamLinks.linkSteam(id, a);
  await steamLinks.linkSteam(id, b);
  await steamLinks.run("CREATE TABLE matches(match_id TEXT, created_at INTEGER, status TEXT)");
  await steamLinks.run("CREATE TABLE match_player_stats(match_id TEXT, steam_id TEXT)");
  await steamLinks.run("INSERT INTO matches VALUES ('old',100,'completed'),('live',200,'in_progress')");
  await steamLinks.run("INSERT INTO match_player_stats VALUES ('old',?),('old',?),('live',?)", [a,a,a]);
  const card = await run(steamids, [id]);
  assert.match(card.embeds[0].data.fields[0].value, /1 game · Last played <t:100:R>/);
  const key = card.components[0].toJSON().components[0].custom_id;
  await steamLinks.unlinkSteam(id, b);
  assert.match((await click(key)).notice.content, /no longer linked/);
  assert.equal((await steamLinks.getSteamIds(id))[0].is_primary, 1);
});
