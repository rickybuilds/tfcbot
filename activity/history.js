'use strict';

const instant = new Set(['slots','plinko','baccarat', 'coinflip', 'keno', 'roulette']);
const supported = new Set([...instant, 'highlow', 'poker', 'blackjack', 'craps', 'duel']);
const capitalize = value => value[0].toUpperCase() + value.slice(1);

function instantOutcome(game, result) {
  if (game === 'slots' || game === 'plinko') return result.outcome;
  if (game === 'roulette') return result.number + ' ' + result.color;
  if (game === 'keno') return result.hits.length + '/' + result.selected.length + ' matched';
  if (game === 'coinflip') return capitalize(result.landed);
  return result.outcome === 'tie' ? 'Tie' : capitalize(result.outcome) + ' wins';
}

function recentGames(store, game, now = Date.now(), userId = null) {
  if (!supported.has(game)) throw Error('Choose a casino game.');
  const name = id => store.metadata('casino:player-name:' + id, 'Unknown player');
  const player = (id, net) => ({name:name(id), net});

  if (game === 'highlow' || game === 'poker') {
    return store.db.prepare(`
      SELECT metadata FROM prediction_transactions
      WHERE entry_key='result' AND json_extract(metadata,'$.result.game')=?
      ORDER BY id DESC LIMIT 20
    `).all(game).map(row=>{
      const {result} = JSON.parse(row.metadata);
      return {outcome:result.outcome, players:[player(result.user,result.returned-result.stake)]};
    });
  }

  if (instant.has(game)) {
    const personal = game === "slots" && userId != null;
    return store.db.prepare(`
      SELECT stake.account_id, receipt.metadata
      FROM prediction_transactions stake
      JOIN prediction_transactions receipt ON receipt.operation_key=stake.operation_key AND receipt.entry_key='result'
      WHERE stake.kind='game_stake' AND json_extract(stake.metadata,'$.game')=?
      ${personal ? "AND stake.account_id=?" : ""}
      AND NOT EXISTS (
        SELECT 1 FROM prediction_meta m
        WHERE m.key='slots:playing:' || stake.account_id AND m.value=stake.operation_key
          AND stake.created_at > ?
      )
      ORDER BY stake.created_at DESC, stake.id DESC LIMIT 20
    `).all(game, ...(personal ? [String(userId)] : []), now - 10 * 60 * 1000).map(row => {
      const {result} = JSON.parse(row.metadata);
      return {outcome:instantOutcome(game,result), ...(personal ? {stake:result.stake,returned:result.returned} : {}), players:[player(row.account_id,result.returned-result.stake)]};
    });
  }

  if (game === 'duel') {
    return store.db.prepare(`
      SELECT winner.account_id, winner.amount, loser.account_id AS loser
      FROM prediction_transactions winner
      JOIN prediction_transactions loser ON loser.operation_key=winner.operation_key AND loser.entry_key='loss'
      WHERE winner.kind='duel_win'
      ORDER BY winner.created_at DESC, winner.id DESC LIMIT 20
    `).all().map(row => ({
      outcome:'Duel complete',players:[player(row.account_id,row.amount),player(row.loser,-row.amount)]
    }));
  }

  const rounds = game === 'blackjack'
    ? store.db.prepare("SELECT id, result FROM point_blackjack_rounds WHERE state='settled' ORDER BY id DESC LIMIT 20").all()
    : store.db.prepare("SELECT id FROM point_craps_rounds WHERE state='settled' ORDER BY updated_at DESC, id DESC LIMIT 20").all();
  const roundPlayers = store.db.prepare(`
    SELECT t.account_id, SUM(t.amount) AS net, json_extract(t.metadata,'$.roundId') AS round_id
    FROM prediction_transactions t
    WHERE t.kind IN ('game_stake','game_payout')
      AND json_extract(t.metadata,'$.game')=?
      AND json_extract(t.metadata,'$.roundId') IN (SELECT value FROM json_each(?))
    GROUP BY round_id, t.account_id ORDER BY net DESC, t.account_id
  `);
  const playersByRound = new Map(rounds.map(round => [round.id, []]));
  for (const row of roundPlayers.all(game,JSON.stringify(rounds.map(round => round.id)))) {
    playersByRound.get(row.round_id).push(player(row.account_id,row.net));
  }
  return rounds.map(round => ({
    outcome:game === 'blackjack' ? 'Dealer ' + JSON.parse(round.result).dealerTotal : 'Craps round settled',
    players:playersByRound.get(round.id),
  }));
}

module.exports = {recentGames};
