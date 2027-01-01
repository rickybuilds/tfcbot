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
  assert.equal(posts[0].embed.fields.at(-1).value, "1");
  assert.equal(posts[2].embed.fields.at(-1).value, "2");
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

test("public !left accepts raw IDs and mentions without a member lookup and pages by guild", async t => {
  const { file } = fixture(t);
  const leaveHistory = createHistory(file);
  const userId = "123456789012345678";
  for (let i = 1; i <= 26; i++) leaveHistory.record({ guildId: "g", userId, leftAt: i * 1000 });
  leaveHistory.record({ guildId: "another", userId, leftAt: 27000 });
  const reg = new Map();
  require("../commands/moderation").register(reg, {
    leaveHistory, state: {}, config: { roles: { admin: "admin" } },
  });
  const posts = [];
  const message = { guild: { id: "g" }, member: { roles: { cache: new Set() } },
    channel: { send: payload => posts.push(payload) } };
  assert.equal(reg.get("leaves"), reg.get("left"));
  const embed = i => posts[i].embeds[0].toJSON();
  const run = (...args) => reg.get("left")(message, args);
  await run(userId);
  assert.match(embed(0).description, /26 recorded departures.*\n\n• <t:26:F>/);
  assert.equal(embed(0).description.match(/:F>/g).length, 25);
  assert.deepEqual(posts[0].allowedMentions.parse, []);
  await run(`<@!${userId}>`, "2");
  assert.match(embed(1).description, /<t:1:F>/);
  assert.match(embed(1).footer.text, /Page 2\/2/);
  await run("<@123456789012345679>");
  assert.match(embed(2).description, /0 recorded departures/);
  await run("invalid");
  assert.match(posts[3], /Usage/);
});

test("returning members get a week-long nickname, restored across restarts", async t => {
  const { file, guild, leave } = fixture(t);
  const { markReturn, expireReturns } = require("../lib/rejoinNicknames");
  const now = 1800000000000;
  const week = 7 * 86400000;
  t.mock.timers.enable({ apis: ["Date"], now });
  const member = { id: "123", user: {}, guild, joinedTimestamp: now, displayName: "Ricky",
    nickname: null, async setNickname(name) { this.nickname = name; } };
  guild.available = true;
  guild.members = { fetch: async () => member };
  const client = { guilds: { cache: new Map([[guild.id, guild]]) } };
  await markReturn(member, createHistory(file));
  assert.equal(member.nickname, null);
  await leave();
  await markReturn(member, createHistory(file));
  assert.equal(member.nickname, "Ricky 🤡");
  const restarted = createHistory(file);
  t.mock.timers.tick(week - 1);
  await expireReturns(client, restarted);
  assert.equal(member.nickname, "Ricky 🤡");
  t.mock.timers.tick(1);
  await expireReturns(client, restarted);
  assert.equal(member.nickname, null);
  assert.deepEqual(createHistory(file).rejoins(), []);
});

test("a new departure cancels the old timer and expiry preserves later nickname edits", async t => {
  const { file, guild } = fixture(t);
  const { markReturn, expireReturns } = require("../lib/rejoinNicknames");
  const history = createHistory(file);
  const now = 1800000000000;
  t.mock.timers.enable({ apis: ["Date"], now });
  const member = { id: "123", user: {}, guild, joinedTimestamp: now, displayName: "A".repeat(32),
    nickname: "A".repeat(32), async setNickname(name) { this.nickname = name; } };
  guild.available = true;
  guild.members = { fetch: async () => member };
  const client = { guilds: { cache: new Map([[guild.id, guild]]) } };
  const departure = { guildId: guild.id, userId: member.id, leftAt: now - 1 };
  history.record(departure);
  await markReturn(member, history);
  assert.equal(member.nickname.length, 32);
  assert.ok(member.nickname.endsWith(" 🤡"));
  history.record(departure);
  assert.deepEqual(history.rejoins(), []);
  member.nickname = "Ricky";
  member.displayName = "Ricky";
  await markReturn(member, history);
  member.nickname = "Edited";
  t.mock.timers.tick(7 * 86400000);
  await expireReturns(client, history);
  assert.equal(member.nickname, "Edited");
  assert.deepEqual(history.rejoins(), []);
});

test("nickname edits reapply one clown, including offline changes, until the original deadline", async t => {
  const { file, guild } = fixture(t);
  const nicknames = require("../lib/rejoinNicknames");
  const now = 1800000000000;
  const week = 7 * 86400000;
  t.mock.timers.enable({ apis: ["Date"], now });
  const history = createHistory(file);
  history.record({ guildId: guild.id, userId: "123", leftAt: now - 1 });
  const handlers = {};
  const writes = [];
  const member = { id: "123", guild, joinedTimestamp: now, user: { displayName: "Ricky" },
    nickname: null, async setNickname(name) { writes.push(name); this.nickname = name; } };
  guild.available = true;
  guild.members = { fetch: async () => member };
  const client = { guilds: { cache: new Map([[guild.id, guild]]) },
    on: (key, handler) => handlers[key] = handler, once: () => {} };
  nicknames.register(client, history);
  await handlers.guildMemberAdd(member);
  const change = async nickname => {
    const before = { nickname: member.nickname };
    member.nickname = nickname;
    await handlers.guildMemberUpdate(before, member);
  };
  t.mock.timers.tick(week - 1000);
  await change("Rick");
  await handlers.guildMemberUpdate({ nickname: "Rick" }, member);
  await change(null);
  await change("New name 🤡");
  assert.deepEqual(writes, ["Ricky 🤡", "Rick 🤡", "Ricky 🤡"]);
  assert.equal(history.rejoin(guild.id, member.id).original, "New name");
  member.nickname = "Offline";
  const restarted = createHistory(file);
  await nicknames.expireReturns(client, restarted, true);
  assert.equal(member.nickname, "Offline 🤡");
  t.mock.timers.tick(1000);
  await nicknames.expireReturns(client, restarted);
  assert.equal(member.nickname, "Offline");
  assert.equal(restarted.rejoins().length, 0);
});

test("2026 jail history rescans old leave checkpoints and counts only timed stays", async t => {
  const { file } = fixture(t);
  fs.writeFileSync(file, JSON.stringify({ auditChannelId: "a", lastMessageId: "99", leaves: [] }));
  const start = Date.parse("2026-01-01T05:00:00Z");
  const end = Date.parse("2027-01-01T05:00:00Z");
  const page = new Collection();
  function add(at, content, embeds = [], id = "bot") {
    const key = String(page.size + 1);
    page.set(key, { id: key, guildId: "g", author: { id }, content, embeds, createdTimestamp: at });
  }
  add(start - 60000, '⛓️ JAIL: <@9> jailed <@1> for 1d — "test"');
  add(start + 20000, '⛓️ JAIL: <@9> jailed <@!1> for 6h — "test"');
  add(start + 30000, "✅ MANUAL UNJAIL: <@9> unjailed <@1>", [], "fake");
  add(start + 60000, "✅ MANUAL UNJAIL: <@9> unjailed <@1>");
  add(start + 80000, "⚖️ RULE 8: <@9> issued an infraction to <@2>; Elo transferred; total 5");
  add(start + 110000, "", [{ title: "🚪 Member Left Server", description: "<@2>", fields: [] }]);
  add(start + 140000, "🔒 <@2> rejoined and was automatically **re-jailed** (indefinite until manual !unjail).");
  add(start + 180000, "✅ UNJAIL: <@2> has been released");
  add(start + 210000, "⛓️ JAIL: <@9> jailed <@3> for 2h");
  add(start + 220000, "⛓️ JAIL: <@9> jailed <@4> for 2h");
  add(end - 45000, "⛓️ JAIL: <@9> jailed <@4> for 2h");
  add(end + 10000, "JAIL REDUCTION: <@9> reduced <@4>'s sentence by 3h — \"test\"; released immediately. Previous release: <t:123:F>");
  const channel = { id: "a", messages: { fetch: async () => new Collection([...page].reverse()) } };
  for (let i = 0; i < 2; i++) {
    const history = createHistory(file);
    await history.importAudit(channel, "bot");
    const rows = history.jailStats("g");
    assert.deepEqual(rows.find(r => r.id === "2" && r.period === "all"),
      { id: "2", period: "all", stays: 2, seconds: 70, longest: 40 });
    assert.equal(rows.find(r => r.id === "1" && r.period === "all").seconds, 120);
    assert.deepEqual(require("../lib/wrappedJail").wrappedTotals(rows), { 1: 60, 2: 70, 4: 45, community: 175 });
  }
  assert.ok(!fs.readFileSync(file, "utf8").includes("test"));
});

test("both jail periods and Wrapped totals require a rated 2026 pickup in Eastern time", t => {
  const db = new (require("better-sqlite3"))(":memory:");
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE matches(match_id TEXT, created_at INTEGER, status TEXT, match_type TEXT, blue_ids TEXT, red_ids TEXT);
    CREATE TABLE rating_changes(match_id TEXT, player_id TEXT);
    INSERT INTO rating_changes VALUES ('start','1'),('start','2'),('start','3'),('late','4'),('other','5'),('open','6');
  `);
  const add = db.prepare("INSERT INTO matches VALUES(?,?,?,?,?,?)");
  const start = Date.parse("2026-01-01T05:00:00Z") / 1000;
  add.run("start", start, "completed", "pickup", '["1","7"]', '["2"]');
  add.run("late", Date.parse("2027-01-01T05:00:00Z") / 1000, "completed", "pickup", '["4"]', "[]");
  add.run("other", start, "completed", "casual", "[]", '["5"]');
  add.run("open", start, "active", "pickup", "[]", '["6"]');
  const { activeJailRows, wrappedTotals } = require("../lib/wrappedJail");
  const rows = activeJailRows(db, Array.from("1234567").flatMap(id =>
    ["all", "2026"].map(period => ({ id, period, seconds: 100 }))));
  assert.deepEqual(rows.map(r => r.id), ["1", "1", "2", "2"]);
  assert.deepEqual(wrappedTotals(rows), { 1: 100, 2: 100, community: 200 });
});
