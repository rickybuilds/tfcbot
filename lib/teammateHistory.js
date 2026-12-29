"use strict";

function roster(raw) {
  try {
    let ids = JSON.parse(raw);
    if (typeof ids === "string") ids = JSON.parse(ids);
    return Array.isArray(ids) ? ids.map(String) : [];
  } catch {
    return [];
  }
}

function teammateHistory(db, uid, partnerId) {
  const rows = db.prepare(`
    SELECT r.match_id, r.ts, r.before, r.after, r.delta,
           m.blue_ids, m.red_ids, m.map_name, m.winner
    FROM rating_changes r
    JOIN matches m ON m.match_id = r.match_id
    WHERE r.player_id = ? AND EXISTS (
      SELECT 1 FROM rating_changes p
      WHERE p.match_id = r.match_id AND p.player_id = ?
    )
    ORDER BY r.ts DESC, r.id DESC
  `).all(uid, partnerId);

  const seen = new Set();
  const history = [];
  for (const row of rows) {
    if (seen.has(row.match_id)) continue;
    const team = ["blue", "red"].find(color => {
      const ids = roster(row[color + "_ids"]);
      return ids.includes(uid) && ids.includes(partnerId);
    });
    if (!team) continue;
    seen.add(row.match_id);
    const winner = String(row.winner || "").toLowerCase();
    history.push({
      matchId: row.match_id,
      date: new Date(row.ts * 1000).toLocaleDateString("en-US", {
        month: "2-digit", day: "2-digit", year: "numeric",
      }),
      map: row.map_name ?? "Unknown",
      result: /tie|draw/.test(winner) ? "Tie" : !winner ? "Unknown" : winner === team ? "Win" : "Loss",
      before: row.before,
      delta: row.delta,
      after: row.after,
    });
  }
  return history;
}

module.exports = { teammateHistory };
