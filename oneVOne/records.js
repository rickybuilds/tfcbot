"use strict";

function getRecord(db, discordId) {
  return db.prepare(`
    SELECT COUNT(CASE WHEN winner_steam_id = steam_id COLLATE NOCASE THEN 1 END) AS wins,
           COUNT(CASE WHEN loser_steam_id = steam_id COLLATE NOCASE THEN 1 END) AS losses
    FROM (
      SELECT winner_steam_id, loser_steam_id,
             CASE WHEN challenger_discord_id = ? THEN player1_steam_id ELSE player2_steam_id END AS steam_id
      FROM one_v_one_matches
      WHERE status = 'completed' AND (challenger_discord_id = ? OR challenged_discord_id = ?)
        AND winner_steam_id <> loser_steam_id COLLATE NOCASE
    )
  `).get(discordId, discordId, discordId);
}

module.exports = { getRecord };
