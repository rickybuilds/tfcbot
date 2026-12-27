"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");
const { getRecord } = require("../oneVOne/records");

test("1v1 records follow Discord accounts across opponents, sides and Steam IDs", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE one_v_one_matches (challenger_discord_id, challenged_discord_id,
      player1_steam_id, player2_steam_id, winner_steam_id, loser_steam_id, status);
    INSERT INTO one_v_one_matches VALUES
      ('1','2','A','B','a','B','completed'),
      ('3','1','C','D','C','d','completed'),
      ('2','1','B','D','D','B','completed'),
      ('2','1','B','D','B','D','cancelled'),
      ('1','3','D','C',NULL,NULL,'reserved');
  `);
  assert.deepEqual({...getRecord(db, "1")}, {wins: 2, losses: 1});
  assert.deepEqual({...getRecord(db, "2")}, {wins: 0, losses: 2});
  db.close();
});
