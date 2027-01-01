"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { Collection } = require("discord.js");
const { createHistory } = require("../lib/leaveHistory");
const { register } = require("../commands/memberLeaves");

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "leaves-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "leave.json");
  const handlers = {};
  const client = { on: (key, fn) => handlers[key] = fn, once: () => {} };
  const channels = { audit: "a", request: "r" };
  const posts = [];
  const guild = { id: "g", channels: {
    cache: new Set(["a", "r"]),
    fetch: async id => ({ isTextBased: () => true, send: async payload => {
      posts.push({ id, embed: payload.embeds[0].toJSON() });
    } }),
  } };
  register(client, { channels }, createHistory(file));
  const user = { id: "123", tag: "Ricky", displayAvatarURL: () => "https://example.org/avatar.png" };
  return { file, guild, posts, leave: () => handlers.guildMemberRemove({ guild, user }),
    read: () => JSON.parse(fs.readFileSync(file, "utf8")).leaves };
}

test("uncached member sent to both channels and repeated departures retained", async t => {
  const { guild, posts, leave, read } = fixture(t);
  await leave();
  assert.deepEqual(posts.map(p => p.id), ["a", "r"]);
  assert.deepEqual(posts[0].embed, posts[1].embed);
  assert.equal(read()[0].joinedAt, null);
  const fetch = guild.channels.fetch;
  guild.channels.fetch = id => id === "a" ? Promise.reject(new Error("denied")) : fetch(id);
  t.mock.method(console, "error", () => {});
  await leave();
  assert.equal(posts[2].id, "r");
  assert.equal(read().length, 2);
});

test("audit pagination matches live posts, ignores unrelated authors and resumes after restart", async t => {
  const { file, posts, leave, read } = fixture(t);
  await leave();
  const live = posts[0].embed;
  const old = { ...live, fields: [{ name: "Left", value: "<t:1234:f>" }] };
  const page = new Collection();
  for (let i = 101; i > 1; i--) {
    page.set(String(i), { id: String(i), author: { id: i === 99 ? "other" : "bot" },
      guildId: "g", embeds: i === 101 ? [live] : i === 99 ? [old] : [] });
  }
  const last = new Collection([["1", { id: "1", author: { id: "bot" }, guildId: "g", embeds: [old] }]]);
  const calls = [];
  const channel = { id: "a", messages: { fetch: async ({ before }) => {
    calls.push(before);
    return before ? last : page;
  } } };
  assert.equal(await createHistory(file).importAudit(channel, "bot"), 1);
  assert.equal(await createHistory(file).importAudit(channel, "bot"), 0);
  assert.deepEqual(calls, [undefined, "2", undefined]);
  assert.deepEqual(read().map(e => e.auditMessageId), ["101", "1"]);
  assert.equal(read()[1].leftAt, 1234000);
  assert.equal(posts.length, 2);
});
