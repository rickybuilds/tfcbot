"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Database = require("better-sqlite3");
const { armed, attachAutoRecap } = require("../services/autoRecap");
const { parseLine, updateScorePair } = require("../services/hldsLogs");

function setup(t, onReunion) {
  const db = new Database(":memory:");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "half-guard-"));
  t.after(() => {
    armed.clear();
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const moves = [];
  const channel = { send: async () => {} };
  const client = { channels: { cache: { get: () => channel } } };
  const reported = Promise.withResolvers();
  // Pause at the actual report command so the fixture never starts external uploads.
  const registry = new Map([["report", (message, args) => {
    reported.resolve({ message, args });
    return new Promise(() => {});
  }]]);
  const recap = attachAutoRecap({ client, registry, matchesStore: { db } }, {
    liveStateDir: dir,
    postgameReunion: onReunion || (async id => moves.push(id)),
    recorder: { reconcileAll: async () => {}, start: async () => {}, stop: async () => {} },
    delivery: { begin: () => {} },
    runRconCommand: async () => {}
  });
  const match = { matchId: "TEST", serverKey: "east", map: "shutdown2", lastMapSeen: "shutdown2",
    t0: Date.now() - 1200000, half: 0, halfScores: [], voiceArmed: true, team1Starts: "offense" };
  armed.set("east", match);
  const send = evt => recap.onEvent({ serverKey: "east", ...evt });
  const map = () => send(parseLine('L 01/01/2027 - 15:00:03: Started map "shutdown2"'));
  async function finish(evt) {
    const { message, args } = await Promise.race([reported.promise, send(evt).then(() => assert.fail("report skipped"))]);
    assert.equal(message.internalAutoReport, true);
    assert.equal(args[0], match.matchId);
    assert.equal(args[2], "--auto");
    assert.equal(match.halfScores.length, 2);
    return args;
  }
  return { match, moves, send, map, db, finish };
}

function pair(blue, red = blue) {
  const scores = new Map();
  const record = (team, time) => updateScorePair(scores, {
    ...parseLine('L 01/01/2027 - ' + time + ': Team "' + team + '" scored "10"'),
    ts: Date.now(), sourceKey: "east"
  });
  record("Blue", blue);
  return record("Red", red);
}

for (const [scenario, reload, score] of [
  ["missing map reload", false, pair("15:15:00")],
  ["duplicate halftime packet", false, pair("15:00:00")],
  ["delayed duplicate", true, pair("15:00:00")],
  ["restart chatter", true, pair("15:00:08")],
  ["stale Blue score", true, pair("15:00:00", "15:15:00")],
  ["stale Red score", true, pair("15:15:00", "15:00:00")],
  ["missing live marker and timestamps", true, { type: "score_pair", blue: 10, red: 10, ts: Date.now() + 900000 }]
]) {
  test(scenario + ": skip voice without changing the existing auto-report path", async t => {
    const { send, map, moves, finish } = setup(t);
    await send(pair("15:00:00"));
    if (reload) await map();
    const args = await finish(score);
    assert.deepEqual(args, ["TEST", "tie", "--auto", "--score-blue=20", "--score-red=20"]);
    assert.deepEqual(moves, []);
  });
}

test("equal scores in separate verified halves still trigger a reunion", async t => {
  const { send, map, moves, db, finish } = setup(t);
  await send(pair("15:00:00"));
  const snapshot = () => JSON.parse(db.prepare("SELECT snapshot FROM pickup_recap_checkpoints").get().snapshot);
  assert.equal(snapshot().secondHalf.reloaded, false);
  await map();
  assert.equal(snapshot().secondHalf.reloaded, true);
  await finish(pair("15:15:00"));
  assert.deepEqual(moves, ["TEST"]);
});

test("live evidence allows a reunion without server timestamps", async t => {
  const { send, map, moves, match, finish } = setup(t);
  const score = { type: "score_pair", blue: 20, red: 10 };
  await send(score);
  await map();
  await send({ type: "prediction_live_start" });
  await finish({ ...score, ts: match.mapStartTime + 900000 });
  assert.deepEqual(moves, ["TEST"]);
});

test("a failing voice handler cannot block reporting", async t => {
  const { send, map, finish } = setup(t, () => { throw Error("voice unavailable"); });
  await send(pair("15:00:00"));
  await map();
  await finish(pair("15:15:00"));
});
