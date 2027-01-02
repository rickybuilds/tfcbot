"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Database = require("better-sqlite3");
const { armed, attachAutoRecap } = require("../services/autoRecap");
const { parseLine, updateScorePair } = require("../services/hldsLogs");

function setup(t) {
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
  const recap = attachAutoRecap({ client, matchesStore: { db } }, {
    liveStateDir: dir,
    postgameReunion: async id => moves.push(id),
    recorder: { reconcileAll: async () => {}, start: async () => {}, stop: async () => {} },
    // End the fixture at the final delivery boundary, before any real uploads.
    delivery: { begin: () => { throw Error("fixture reached delivery"); } },
    runRconCommand: async () => {}
  });
  const match = { matchId: "TEST", serverKey: "east", map: "shutdown2", lastMapSeen: "shutdown2",
    t0: Date.now() - 1200000, half: 0, halfScores: [], voiceArmed: true, team1Starts: "offense" };
  armed.set("east", match);
  const send = evt => recap.onEvent({ serverKey: "east", ...evt });
  const map = () => send(parseLine('L 01/01/2027 - 15:00:03: Started map "shutdown2"'));
  return { match, moves, send, map, db };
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

test("repeated, delayed and mixed halftime logs cannot end the pickup; equal second-half scores can", async t => {
  const { send, map, match, moves, db } = setup(t);
  const first = pair("15:00:00");
  await send(first);
  await send(first);
  await send(pair("15:00:01"));
  const snapshot = () => JSON.parse(db.prepare("SELECT snapshot FROM pickup_recap_checkpoints").get().snapshot);
  assert.equal(snapshot().secondHalf.reloaded, false);
  await map();
  assert.equal(snapshot().secondHalf.reloaded, true);
  await send(first);
  await send(pair("15:00:08"));
  await send(pair("15:00:00", "15:15:00"));
  await send(pair("15:15:00", "15:00:00"));
  assert.equal(match.half, 1);
  assert.deepEqual(moves, []);
  const final = pair("15:15:00");
  await assert.rejects(send(final), /fixture reached delivery/);
  await send(final);
  assert.equal(match.halfScores.length, 2);
  assert.deepEqual(moves, ["TEST"]);
});

test("without server timestamps, wait for the expected reload and live evidence", async t => {
  const { send, map, moves, match } = setup(t);
  const score = { type: "score_pair", blue: 20, red: 10 };
  await send(score);
  await send({ type: "prediction_live_start" });
  await send(score);
  await map();
  await send(score);
  await send({ ...score, ts: match.mapStartTime + 90000 });
  assert.deepEqual(moves, []);
  await send({ type: "prediction_live_start" });
  await send(score);
  assert.deepEqual(moves, []);
  await assert.rejects(send({ ...score, ts: match.mapStartTime + 900000 }), /fixture reached delivery/);
  assert.deepEqual(moves, ["TEST"]);
});
