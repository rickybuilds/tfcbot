"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const Database = require("better-sqlite3");
const { state } = require("../lib/state");
const { parseLine } = require("../services/hldsLogs");
const { armed, attachAutoRecap } = require("../services/autoRecap");

test("startup restores a second-half pickup and its locks without touching the server", async t => {
  const liveStateDir = fs.mkdtempSync(path.join(os.tmpdir(), "pickup-recovery-"));
  const db = new Database(":memory:");
  const servers = state.servers;
  state.servers = [{ name: "East", ip: "east" }];
  t.after(() => {
    clearTimeout(armed.get("east")?.timeout);
    armed.clear();
    state.lockedServers.clear();
    state.lockedPlayers.clear();
    state.servers = servers;
    db.close();
    fs.rmSync(liveStateDir, { recursive: true, force: true });
  });

  const now = Date.now();
  db.exec(`CREATE TABLE matches (
    match_id TEXT, created_at INTEGER, status TEXT, server_name TEXT,
    map_name TEXT, blue_ids TEXT, red_ids TEXT, offense_ids TEXT
  )`);
  db.prepare("INSERT INTO matches VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(
    "LIVE", Math.floor((now - 20 * 60_000) / 1000), "in_progress", "East",
    "shutdown2", '["blue"]', '["red"]', '{"blue":["offense"],"red":[]}',
  );
  const liveFile = path.join(liveStateDir, "live_east.json");
  const snapshot = {
    active: true, match_id: "LIVE", map: "shutdown2", round: 2,
    halfScores: [{ blue: 30, red: 10 }], currentScore: 10,
    liveCaps: 1, team1Starts: "defense", lastMapSeen: "shutdown2", mapStartTime: now - 60_000,
  };
  fs.writeFileSync(liveFile, JSON.stringify({ ...snapshot, match_id: "OTHER" }));

  const steamLinks = { getDiscordBySteam: async id => [
    { discord_id: id === "STEAM_0:1:42" ? "blue" : "outsider" },
  ] };
  const recap = attachAutoRecap({ client: {}, matchesStore: { db }, steamLinks }, {
    liveStateDir,
    recorder: { reconcileAll: async () => {} },
    delivery: {},
    runRconCommand: () => assert.fail("startup sent an RCON command"),
  });

  recap.restoreActiveMatches();
  assert.equal(armed.size, 0);

  fs.writeFileSync(liveFile, JSON.stringify(snapshot));
  db.prepare("UPDATE matches SET status = 'completed'").run();
  recap.restoreActiveMatches();
  assert.equal(armed.size, 0);

  db.prepare("UPDATE matches SET status = 'in_progress'").run();
  recap.restoreActiveMatches();
  const match = armed.get("east");
  assert.equal(match.half, 1);
  assert.deepEqual(match.halfScores, snapshot.halfScores);
  assert.equal(match.mapStartTime, snapshot.mapStartTime);
  assert.equal(match.team1Starts, "defense");
  assert.equal(match.liveScore, 10);
  assert.equal(state.lockedServers.has(match.serverIp), true);
  assert.deepEqual([...state.lockedPlayers], [["blue", "LIVE"], ["red", "LIVE"], ["offense", "LIVE"]]);

  recap.restoreActiveMatches();
  assert.equal(armed.get("east"), match);

  await recap.onEvent({ type: "logfile", serverKey: "east", file: "L1209001.log" });
  assert.deepEqual(JSON.parse(fs.readFileSync(liveFile)).files, ["L1209001.log"]);

  const classes = () => JSON.parse(fs.readFileSync(liveFile)).playerClasses;
  const player = '"Alias<22><STEAM_0:1:42><Red>"';
  const send = line => recap.onEvent(parseLine(line));
  await send('"Other<23><STEAM_0:1:43><Blue>" changed role to "Spy"');
  assert.equal(classes(), undefined);
  await send(player + ' changed role to "Medic"');
  assert.deepEqual(classes(), { blue: "Medic" });
  await send(player + ' changed role to "Scout"');
  assert.deepEqual(classes(), { blue: "Scout" });
  await send(player + ' joined team "SPECTATOR"');
  assert.deepEqual(classes(), {});
  await send(player + ' changed role to "Soldier"');
  await send(player + ' disconnected');
  assert.deepEqual(classes(), {});
  await send(player + ' changed role to "Medic"');

  clearTimeout(match.timeout);
  armed.clear();
  state.lockedServers.clear();
  state.lockedPlayers.clear();
  fs.writeFileSync(liveFile, JSON.stringify({ active: false }));
  recap.restoreActiveMatches();
  assert.deepEqual(armed.get("east")?.halfScores, [{ blue: 30, red: 10 }]);
  assert.deepEqual(armed.get("east")?.files, ["L1209001.log"]);
  assert.deepEqual(armed.get("east")?.playerClasses, { blue: "Medic" });
  assert.deepEqual(classes(), { blue: "Medic" });

  recap.disarmByIp("east");
  recap.restoreActiveMatches();
  assert.equal(armed.size, 0);
});
