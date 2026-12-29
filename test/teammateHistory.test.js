"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");
const { teammateHistory } = require("../lib/teammateHistory");

test("includes recent and older rated teammates, excluding opponents and missing ratings", t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE matches(match_id TEXT PRIMARY KEY, blue_ids, red_ids, map_name, winner);
    CREATE TABLE rating_changes(id INTEGER PRIMARY KEY, match_id TEXT, ts, player_id, before, after, delta);
  `);
  for (let i = 0; i <= 52; i++) {
    const blue = i === 0 ? [] : i === 52 || i === 51 ? ["a","b"] : ["a"];
    db.prepare("INSERT INTO matches VALUES (?, ?, ?, '2fort', 'BLUE')")
      .run(String(i), JSON.stringify(blue), JSON.stringify(i === 0 ? ["a","b"] : i < 51 ? ["b"] : ["c"]));
    const add = db.prepare("INSERT INTO rating_changes VALUES (NULL, ?, ?, ?, 1000, ?, ?)");
    add.run(String(i), i, "a", 1010, 10);
    if (i !== 51) add.run(String(i), i, "b", 1020, 20);
  }
  const history = teammateHistory(db, "a", "b");
  assert.deepEqual(history.map(r => [r.matchId, r.result]), [["52","Win"],["0","Loss"]]);
  assert.equal(history[0].delta, 10);
  assert.equal(teammateHistory(db, "b", "a")[0].delta, 20);
});
