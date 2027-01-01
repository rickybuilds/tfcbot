"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");
const { DuelManager } = require("../oneVOne/manager");

test("late disconnects cannot cancel a verified duel", () => {
  const manager = new DuelManager({ config: {} });
  for (const status of ["finishing", "processing_failed"]) {
    manager.reservationFromSource = () => ["central", { status, id: "example", playerSteamIds: ["A", "B"] }];
    manager.handleLifecycle({ type: "one_v_one_player_disconnect", steamid: "A" });
    manager.handleHldsActivity({ type: "disconnect", steamid: "B" });
    assert.equal(manager.timers.size, 0);
  }
});

test("recover a cancelled duel exactly once", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE matches(match_id, map_name, match_type, hampalyzer_url, tfcstats_url, status, processed_at);
    INSERT INTO matches VALUES ('ESYDQB','ass_dm2','1v1',NULL,NULL,'reserved',NULL);
    CREATE TABLE one_v_one_matches(match_id, status, server_key, challenger_discord_id, challenged_discord_id,
      player1_steam_id, player2_steam_id, winner_steam_id, loser_steam_id, winner_score, loser_score,
      duration_seconds, completed_at, cancelled_at, cancellation_reason);
    INSERT INTO one_v_one_matches VALUES ('ESYDQB','cancelled','central','1','2','STEAM_0:1:1','STEAM_0:1:2',
      NULL,NULL,NULL,NULL,NULL,NULL,1,'disconnect_timeout');
  `);
  const log = Buffer.from('L 12/31/2026 - 19:50:58: [TFCBOT] 1V1_MATCH_END server=central map=ass_dm2 winner=STEAM_0:1:1 loser=STEAM_0:1:2 winner_score=50 loser_score=49 duration=562 kill_goal=50 rounds_won=1 rounds_required=1\n');
  const transfer = require("../services/hldsTransfer");
  t.mock.method(transfer, "sftpConnect", async () => ({ get: async () => log, end: async () => {} }));
  const upload = async () => ({ ok: true, url: "https://example.com/stats" });
  t.mock.method(transfer, "uploadToHampalyzer", upload);
  t.mock.method(transfer, "uploadToTFCStats", upload);
  t.mock.method(require("../services/noNameParser"), "uploadToNoNameParser", upload);
  const { recover } = require("../scripts/recover-ESYDQB");
  const messages = [];
  const rest = {
    get: async route => route.endsWith("@me") ? { id: "bot" } : route.endsWith("/123") ? messages[0] : messages,
    post: async (_, { body }) => {
      messages.push({ ...body, id: "123", author: { id: "bot" } });
      return messages[0];
    },
  };
  await recover(db, rest, "456", true, "missing-fixture");
  await recover(db, rest, "456", true, "missing-fixture");
  assert.equal(messages.length, 1);
  assert.match(JSON.stringify(messages), /50–49/);
  const row = db.prepare("SELECT * FROM one_v_one_matches").get();
  assert.equal(row.status, "completed");
  assert.equal(row.cancelled_at, null);
  assert.equal(row.winner_score, 50);
});

test("East lookup requires a unique reservation near the Central duel", () => {
  const { findEastId } = require("../scripts/recover-ESYDQB");
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE matches(match_id, map_name, match_type);
    CREATE TABLE one_v_one_matches(match_id, server_key, reserved_at, player1_steam_id, player2_steam_id);
    INSERT INTO matches VALUES ('EARLY','ass_dm2','1v1'), ('OTHER','ass_dm2','1v1');
    INSERT INTO one_v_one_matches VALUES
      ('ESYDQB','central',2000000,'A','B'),
      ('OTHER','east',10000,'STEAM_0:0:18619424','STEAM_0:1:77878');
  `);
  assert.throws(() => findEastId(db), /found 0/);
  db.exec("INSERT INTO one_v_one_matches VALUES ('EARLY','east',1100000,'STEAM_0:0:18619424','STEAM_0:1:77878')");
  assert.equal(findEastId(db), "EARLY");
  db.exec("UPDATE one_v_one_matches SET reserved_at=1100000 WHERE match_id='OTHER'");
  assert.throws(() => findEastId(db), /found 2/);
  db.close();
});
