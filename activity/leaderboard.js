"use strict";

// Add back stakes still on the felt. A returned stake cancels the debit
// without adding to turnover. Duel transfers already represent the net result.
const standings = `
WITH entries AS (
 SELECT account_id AS player,
   CASE WHEN kind IN ('duel_win','duel_loss') THEN 'duel' ELSE json_extract(metadata,'$.game') END AS game,
   amount AS net,
   CASE WHEN kind IN ('duel_win','duel_loss') THEN abs(amount)
        WHEN kind='game_stake' OR json_extract(metadata,'$.refund')=1 THEN -amount ELSE 0 END AS wagered
 FROM prediction_transactions WHERE kind IN ('game_stake','game_payout','duel_win','duel_loss')
), pending(player,game,stake) AS (
 SELECT user_id,'craps',stake FROM point_craps_bets WHERE status='active'
 UNION ALL SELECT user_id,'craps',stake FROM point_craps_places WHERE status='active'
 UNION ALL SELECT user_id,'craps',stake FROM point_craps_wagers WHERE status='active'
 UNION ALL SELECT user_id,'blackjack',stake FROM point_blackjack_seats WHERE status='active'
 UNION ALL SELECT user_id,'blackjack',stake FROM point_blackjack_hands WHERE state IN ('active','stood','bust','blackjack')
 UNION ALL SELECT substr(key,length('rocket:held:')+1),'rocket',CAST(value AS INTEGER)
 FROM prediction_meta WHERE key GLOB 'rocket:held:*'
 UNION ALL SELECT substr(key,length('casino:poker:')+1),'poker',json_extract(value,'$.stake')
 FROM prediction_meta WHERE key GLOB 'casino:poker:*' AND value!='null'
 UNION ALL SELECT substr(key,length('casino:highlow:')+1),'highlow',json_extract(value,'$.stake')
 FROM prediction_meta WHERE key GLOB 'casino:highlow:*' AND value!='null'
), totals AS (
 SELECT player,game,sum(net) AS profit,sum(wagered) AS volume FROM (
   SELECT * FROM entries UNION ALL SELECT player,game,stake,-stake FROM pending
 ) GROUP BY player,game
)
SELECT player,game,profit,volume,n.value AS name FROM totals
LEFT JOIN prediction_meta n ON n.key='casino:player-name:'||player
WHERE volume>0 OR profit!=0 ORDER BY player,game`;

function createLeaderboard(store) {
  const query = store.db.prepare(standings);
  let expires = 0,
    players;
  return function leaderboard(user, now = Date.now()) {
    if (now >= expires) {
      const next = new Map();
      for (const { player, name, game, profit, volume } of query.all()) {
        if (!next.has(player))
          next.set(player, {
            name: name || "Player · " + player.slice(-4),
            games: [],
          });
        next.get(player).games.push({ game, profit, volume });
      }
      players = next;
      expires = now + 10000;
    }
    return Array.from(players, ([id, player]) => ({
      ...player,
      you: id === user,
    }));
  };
}
module.exports = { createLeaderboard };
