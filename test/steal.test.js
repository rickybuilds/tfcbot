"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { startVote } = require("../lib/vote");
const { register } = require("../commands/queue");
const fs = require("node:fs");
const path = require("node:path");
const stealsLog = require("../lib/stealsLog");

test("steal swaps only missing voters and extends voting once without extending steals", async t => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 100000 });
  t.mock.method(require("../lib/adl"), "unvote", () => {});
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "steals-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "steals.json");
  const { appendSteal } = stealsLog;
  t.mock.method(stealsLog, "appendSteal", (a, b) => appendSteal(a, b, file));
  const ids = Array.from({ length: 5 }, (_, i) => "12345678901234567" + i);
  const queue = ids.slice(0, 2).map(id => ({ id, name: id }));
  const state = { queue, queueSnapshot: queue.slice() };
  const reg = new Map();
  const db = new (require("better-sqlite3"))(":memory:");
  t.after(() => db.close());
  db.exec("CREATE TABLE matches (match_id TEXT, status TEXT, winner TEXT, blue_ids TEXT, red_ids TEXT)");
  require("../lib/dunce").toggleDunce(db, ids[2], "very slow");
  register(reg, { state, elo: { db }, config: { channels: { pickup: "p" } } });
  const posts = [], resets = [], stops = [], handlers = {};
  const collector = {
    on(event, fn) { handlers[event] = fn; },
    resetTimer({ time }) { resets.push(time); },
    stop(reason) { stops.push(reason); },
  };
  const reply = async payload => { posts.push(payload); };
  const channel = {
    id: "p",
    async send(payload) {
      posts.push(payload);
      return { reply, edit: async () => {}, createMessageComponentCollector: () => collector };
    },
  };
  const avatar = "https://cdn.discordapp.com/embed/avatars/1.png";
  const steal = id => reg.get("steal")({
    author: { id, username: id, displayAvatarURL: () => avatar }, channel, reply,
  });
  await startVote(state, { channel }, {
    kind: "server", duration: 90, title: "Server Vote", options: [{ id: "1", name: "East" }],
  });
  const vote = state.vote;
  vote.votedByUser.set(ids[0], "1");
  await steal(ids[2]);
  assert.match(posts.at(-1), /last 30/);
  t.mock.timers.tick(60000);
  assert.match(posts.at(-1).content, /!steal/);
  assert.equal(posts.at(-1).embeds, undefined);
  await steal(ids[0]);
  assert.match(posts.at(-1), /already/);
  t.mock.timers.tick(20000);
  await steal(ids[2]);
  const embed = posts.at(-1).embeds[0].toJSON();
  assert.equal(embed.color, 0x9b59b6);
  assert.equal(embed.thumbnail, undefined);
  assert.match(embed.title, /Spot Stolen — \(2\/8\)/);
  assert.ok(embed.description.includes(`<@${ids[2]}> — very slow`));
  assert.ok(embed.description.includes(`<@${ids[1]}>`));
  assert.doesNotMatch(embed.description, /10 seconds/);
  assert.deepEqual(resets, []);
  assert.deepEqual(vote.eligible, [ids[0], ids[2]]);
  await steal(ids[1]);
  assert.match(posts.at(-1), /back into/);
  t.mock.timers.tick(4000);
  await steal(ids[3]);
  assert.match(posts.at(-1).embeds[0].toJSON().description, /10 seconds added/);
  await steal(ids[4]);
  assert.doesNotMatch(posts.at(-1).embeds[0].toJSON().description, /10 seconds/);
  assert.deepEqual(resets, [16000]);
  assert.deepEqual(queue, state.queueSnapshot);
  assert.deepEqual(queue.map(p => p.id), [ids[0], ids[4]]);
  t.mock.timers.tick(6000);
  await steal(ids[1]);
  assert.match(posts.at(-1), /too late/);
  assert.deepEqual(stops, []);
  for (const id of [ids[3], ids[4]]) {
    await handlers.collect({ user: { id }, customId: "vote_1", deferUpdate: async () => {} });
  }
  assert.equal(vote.votedByUser.has(ids[3]), false);
  assert.equal(vote.votedByUser.has(ids[4]), true);
  t.mock.timers.tick(10000);
  assert.deepEqual(stops, ["timeout"]);
  const entries = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.equal(entries.length, 3);
  for (const [i, entry] of entries.entries()) {
    assert.deepEqual(entry.stealer, { id: ids[i + 2], name: ids[i + 2] });
    assert.deepEqual(entry.replaced, { id: ids[i + 1], name: ids[i + 1] });
    assert.ok(Number.isFinite(Date.parse(entry.timestamp)));
  }
});
