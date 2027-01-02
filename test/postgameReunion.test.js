"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const Database = require("better-sqlite3");
const { ChannelType } = require("discord.js");
const { channelIds, createReunion } = require("../services/postgameReunion");

test("reads separate channel files without loading their tokens into the main bot", () => {
  const token = process.env.DISCORD_TOKEN;
  const ids = channelIds({}, file => "DISCORD_TOKEN=unused\nVOICE_CHANNEL_ID=" +
    (file.endsWith(".env.blue") ? "111111111111111111" : "222222222222222222"));
  assert.deepEqual(ids, ["111111111111111111", "222222222222222222", "1427086019169222686"]);
  assert.equal(process.env.DISCORD_TOKEN, token);
  assert.throws(() => channelIds({}, () => "VOICE_CHANNEL_ID=111111111111111111"), /distinct/);
});

function setup(t, duringWait = () => {}) {
  const db = new Database(":memory:");
  t.after(() => db.close());
  db.exec(`CREATE TABLE matches(match_id TEXT, status TEXT);
    INSERT INTO matches VALUES ('game','completed'), ('other','in_progress');`);
  const moves = [], waits = [];
  const locks = new Map();
  const voices = new Map();
  const members = new Map();
  const guild = { voiceStates: { cache: voices }, members: { cache: members } };
  const ids = ["blue", "red", "lobby"];
  const channels = new Map(ids.map(id => [id, { id, guild, type: ChannelType.GuildVoice }]));
  for (const [id, channelId] of Object.entries({
    a: "blue", b: "red", bot: "red", extra: "blue", guest: "red", spectator: "spec", other: "blue2"
  })) {
    const member = { user: { bot: id === "bot" }, voice: { setChannel: async dest => moves.push([id, dest]) } };
    members.set(id, member);
    voices.set(id, { id, member, sessionId: id, channelId });
  }
  const run = createReunion({ channels: { cache: channels } }, db, {
    load: () => ids,
    isLocked: id => locks.has(id),
    wait: async ms => {
      waits.push(ms);
      duringWait({ voices, locks, db });
    }
  });
  return { run, moves, waits, members, db };
}

test("only IDs released for a completed game move after ten seconds", async t => {
  const { run, moves, waits } = setup(t);
  await run("game", ["a", "b", "extra", "bot", "spectator", "other"]);
  assert.deepEqual(waits, [10000]);
  assert.deepEqual(moves, ["a", "b", "extra"].map(id => [id, "lobby"]));
});

test("missing, expired, in-progress and empty unlocks do not start timers", async t => {
  const { run, moves, waits, db } = setup(t);
  db.exec("INSERT INTO matches VALUES ('expired','expired')");
  for (const id of ["deleted", "expired", "other"]) await run(id, ["a"]);
  await run("game", []);
  assert.deepEqual(waits, []);
  assert.deepEqual(moves, []);
});

test("a player locked into another pickup during the delay stays put", async t => {
  const { run, moves } = setup(t, ({ locks }) => locks.set("a", "next"));
  await run("game", ["a", "b"]);
  assert.deepEqual(moves, [["b", "lobby"]]);
});

test("deleting the match during the delay cancels the moves", async t => {
  const { run, moves } = setup(t, ({ db }) => db.exec("DELETE FROM matches"));
  await run("game", ["a"]);
  assert.deepEqual(moves, []);
});

test("skips people who moved, disconnected or rejoined during the delay", async t => {
  const { run, moves } = setup(t, ({ voices }) => {
    voices.delete("a");
    voices.get("b").channelId = "spec";
    voices.get("extra").sessionId = "new";
  });
  await run("game", ["a", "b", "extra"]);
  assert.deepEqual(moves, []);
});

test("a failed move does not stop the remaining moves", async t => {
  const { run, moves, members } = setup(t);
  members.get("a").voice.setChannel = async () => { throw Error("simulated failure"); };
  await run("game", ["a", "b"]);
  assert.deepEqual(moves, [["b", "lobby"]]);
});

test("the report disarm path forwards only locks actually released, once", async t => {
  const { attachAutoRecap } = require("../services/autoRecap");
  const { state } = require("../lib/state");
  const { db, run, moves, waits } = setup(t);
  const original = state.lockedPlayers;
  state.lockedPlayers = new Map([["a", "game"], ["extra", "game"], ["b", "other"]]);
  t.after(() => { state.lockedPlayers = original; });
  const recap = attachAutoRecap({ client: {}, matchesStore: { db } }, {
    recorder: { reconcileAll: async () => {} }, delivery: {}, onPlayersUnlocked: run
  });
  await recap.disarmByMatchId("game");
  await recap.disarmByMatchId("game");
  assert.equal(state.lockedPlayers.get("b"), "other");
  await recap.disarmByMatchId("other");
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(waits, [10000]);
  assert.deepEqual(moves, [["a", "lobby"], ["extra", "lobby"]]);
});
