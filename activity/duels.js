'use strict';

function snapshot(games, table, players, now) {
  const {store}=games;
  const names=new Map(players.map(({id,name})=>[id,name]));
  const rows=store.db.prepare(`
    SELECT d.*, (SELECT kind FROM prediction_transactions
      WHERE account_id=? AND kind IN ('duel_win','duel_loss')
        AND json_extract(metadata,'$.challengeId')=d.id LIMIT 1) AS outcome
    FROM point_game_duels d
    WHERE guild_id=? AND (challenger=? OR opponent=?)
      AND (expires_at>? OR (status IN ('settled','declined') AND expires_at>?))
    ORDER BY status='pending' DESC, expires_at DESC
  `).all(table.userId,table.guildId,table.userId,table.userId,now,now-600000);
  return {
    players:players.filter(player=>player.id!==table.userId),
    balance:store.account(table.userId)?.balance??1000,
    challenges:rows.map(row=>{
      const incoming=row.opponent===table.userId;
      const other=incoming?row.challenger:row.opponent;
      return {id:row.id,name:names.get(other)||'Player '+other,stake:row.stake,incoming,
        status:row.status,outcome:row.outcome,expiresAt:row.expires_at};
    }),
  };
}

function play(games, table, body, players, context) {
  const {action,opponentId,challengeId,stake}=body;
  const args={...table,opponentId,challengeId,stake};
  return games.store.operation(context,JSON.stringify([table.guildId,table.channelId,action,opponentId,challengeId,stake]),()=>{
    args.context={...context,operationKey:context.operationKey+':apply'};
    if(action==='challenge'){
      if (!players.some(player=>player.id===opponentId))throw Error('Choose a player who is in the Casino.');
      return games.challenge(args);
    }
    if(action==='accept')return games.accept(args);
    if(action==='decline')return games.decline(args);
    throw Error('Choose a duel action.');
  });
}

function incoming(games,table,now) {
  return games.store.db.prepare(
    "SELECT count(*) AS total FROM point_game_duels WHERE guild_id=? AND opponent=? AND status='pending' AND expires_at>?",
  ).get(table.guildId,table.userId,now).total;
}

module.exports={snapshot,play,incoming};
