"use strict";

// Uploaded TFC class emojis. IDs keep mentions working even if renamed.
const TIERS = [
  [0, "Civilianold_tfc", "1564293690971652228"],
  [25, "Scoutold_tfc", "1564293700115234856"],
  [50, "Pyroold_tfc", "1564293698160824360"],
  [75, "Medicold_tfc", "1564293696659128322"],
  [100, "Spyold_tfc", "1564293703584059534"],
  [150, "Sniperold_tfc", "1564293701537239181"],
  [375, "Engineerold_tfc", "1564293694125903925"],
  [750, "Soldierold_tfc", "1564293702590009435"],
  [1125, "Demomanold_tfc", "1564293693098168400"],
  [1500, "Heavyold_tfc", "1564293696147689643"],
];

function winEmblem(wins) {
  const tier = TIERS.findLast(([minimum]) => Number(wins) >= minimum) || TIERS[0];
  return `<:${tier[1]}:${tier[2]}>`;
}

const statements = new WeakMap();
const PLAYER_EMBLEMS = new Map([
  ["700890663385956393", "<:6849_pepeold:1564391283227631666> "],
  ["1291623909950754817", "<:cholo:1569510447953092750> "],
  ["632763785446424577", "<:coca:1569539336104452106> "],
  ["151144734579097601", "<:eddy:1569596822815772733> "],
  ["562854514860752897", "<:slick:1569597331400294471> "],
  ["914321613862875176", "<:karms:1570227699534799040> "],
  ["339782214562873344", "<:koolaid:1577474258240676041> "],
  ["468578577537826831", "<:rufi0:1583202530635292804> "],
]);

function queueWinEmblems(elo, playerIds) {
  const ids = [...new Set(playerIds.map(String))];
  const emblems = new Map(ids.filter(id => PLAYER_EMBLEMS.has(id))
    .map(id => [id, PLAYER_EMBLEMS.get(id)]));
  if (!elo?.db || !ids.length) return emblems;
  try {
    let statement = statements.get(elo.db);
    if (!statement) {
      // Count outcomes, not positive Elo deltas; a duplicated roster ID is one win.
      statement = elo.db.prepare(`
        SELECT CAST(roster.value AS TEXT) AS player_id,
               COUNT(DISTINCT m.match_id) AS wins
        FROM matches m,
             json_each(CASE m.winner WHEN 'BLUE' THEN m.blue_ids
                                    WHEN 'RED' THEN m.red_ids ELSE '[]' END) roster
        WHERE m.status = 'completed'
          AND CAST(roster.value AS TEXT) IN (SELECT value FROM json_each(?))
        GROUP BY CAST(roster.value AS TEXT)
      `);
      statements.set(elo.db, statement);
    }
    const wins = new Map(statement.all(JSON.stringify(ids)).map(row => [row.player_id, row.wins]));
    for (const id of ids) {
      if (!emblems.has(id)) emblems.set(id, `${winEmblem(wins.get(id) || 0)} `);
    }
    return emblems;
  } catch (error) {
    console.warn("[queue win emblems] Win history unavailable:", error.message);
    return emblems;
  }
}

module.exports = { winEmblem, queueWinEmblems };
