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
  db.exec(`CREATE TABLE matches(match_id TEXT, status TEXT, blue_ids TEXT, red_ids TEXT, offense_ids TEXT);
    INSERT INTO matches VALUES ('game','in_progress','["a"]','["b"]','{"red":["extra"]}');`);
  const overlap = () => db.exec("INSERT INTO matches VALUES ('other','in_progress','[]','[]',NULL)");
  const moves = [];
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
    wait: async ms => {
      assert.equal(ms, 10000);
      duringWait(voices, overlap);
    }
  });
  return { run, moves, overlap, members, db };
}

test("even a single match excludes unrostered people in team voice", async t => {
  const { run, moves } = setup(t);
  await run("game");
  assert.deepEqual(moves, ["a", "b", "extra"].map(id => [id, "lobby"]));
});

test("missing match never moves anyone", async t => {
  const { run, moves } = setup(t);
  await run("missing");
  assert.deepEqual(moves, []);
});

test("uses the substituted lineup for the exact match", async t => {
  const { db, run, moves } = setup(t);
  db.exec(`UPDATE matches SET blue_ids='["guest"]' WHERE match_id='game'`);
  await run("game");
  assert.deepEqual(moves, ["b", "extra", "guest"].map(id => [id, "lobby"]));
});

test("skips players removed or assigned to another game during the delay", async t => {
  const { db, run, moves } = setup(t, () => {
    db.exec(`UPDATE matches SET status='completed',blue_ids='["guest"]' WHERE match_id='game';
      INSERT INTO matches VALUES ('next','in_progress','["b"]','[]',NULL)`);
  });
  await run("game");
  assert.deepEqual(moves, [["extra", "lobby"]]);
});

test("skips people who moved, disconnected or rejoined during the delay", async t => {
  const { run, moves } = setup(t, voices => {
    voices.delete("a");
    voices.get("b").channelId = "spec";
    voices.get("extra").sessionId = "new";
  });
  await run("game");
  assert.deepEqual(moves, []);
});

for (const timing of ["before", "during"]) {
  test("overlap " + timing + " delay limits moves to current roster including full-time offense", async t => {
    const { run, moves, overlap } = setup(t, (_, start) => { if (timing === "during") start(); });
    if (timing === "before") overlap();
    await run("game");
    assert.deepEqual(moves, ["a", "b", "extra"].map(id => [id, "lobby"]));
  });
}

test("a failed move does not stop the remaining moves", async t => {
  const { run, moves, members } = setup(t);
  members.get("a").voice.setChannel = async () => { throw Error("simulated failure"); };
  await run("game");
  assert.equal(moves.length, 2);
});
