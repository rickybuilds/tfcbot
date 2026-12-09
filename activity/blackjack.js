'use strict';
const {total} = require('../predictions/blackjack');

function snapshot(games, table) {
  const latest = games.store.db.prepare(
    'SELECT id FROM point_blackjack_rounds WHERE guild_id=? AND channel_id=? ORDER BY id DESC LIMIT 1',
  ).get(table.guildId, table.channelId);
  const round = latest && games.blackjackStatusById(latest.id);
  const balance = games.store.account(table.userId)?.balance ?? 1000;
  if (!round) return {balance, round:null};
  const player = round.seats.find(seat => seat.user_id === table.userId);
  const activeSeat = round.seats.find(seat => seat.seat === round.current_seat);
  const hand = round.state === 'playing' && activeSeat?.user_id === table.userId
    ? activeSeat.hands.find(hand => hand.state === 'active') : null;
  const dealer = round.state === 'playing' ? round.dealerCards.slice(0, 1) : round.dealerCards;
  return {balance, round:{
    id:round.id, state:round.state, deadline:round.deadline, currentSeat:round.current_seat,
    mySeat:player?.seat ?? null, dealer, dealerTotal:total(dealer), dealerHidden:round.state === 'playing',
    canDeal:round.state === 'joining' && round.opener_id === table.userId && round.seats.length > 0,
    turn:hand ? {
      handId:hand.id, cardCount:hand.cards.length, stake:hand.stake,
      double:hand.cards.length === 2 && !hand.doubled && !hand.split_aces && balance >= hand.stake,
      split:hand.cards.length === 2 && player.hands.length === 1 && hand.cards[0].rank === hand.cards[1].rank && balance > 0,
    } : null,
    seats:round.seats.map(seat => ({
      seat:seat.seat, stake:seat.stake, mine:seat.user_id === table.userId,
      hands:seat.hands.map(hand => ({
        cards:hand.cards, total:total(hand.cards), stake:hand.stake, result:hand.result || hand.state,
      })),
    })),
  }};
}

function play(games, table, body, context) {
  const {action, stake, roundId, seat, handId, cardCount} = body;
  const args = {...table, context, roundId, seat, handId, stake, action};
  return games.store.operation(context, JSON.stringify([table.guildId, table.channelId, action, roundId, seat, handId, stake, cardCount]), () => {
    args.context = {...context, operationKey:context.operationKey + ':apply'};
    if (action === 'open') return {id:(games.blackjackStatus(table) || games.blackjackOpen(args)).id};
    if (action === 'join') return {id:games.blackjackJoin(args).id};
    if (action === 'deal') return {id:games.blackjackDeal(args).id};
    if (!['hit', 'stand', 'double', 'split'].includes(action)) throw Error('Choose a blackjack action.');
    const current = snapshot(games, table).round;
    if (!current?.turn || current.id !== roundId || current.turn.handId !== handId || current.turn.cardCount !== cardCount)
      throw Error('Blackjack turn changed. Check the table and try again.');
    if (action === 'double') args.stake = current.turn.stake;
    return {id:games.blackjackAction(args).id};
  });
}

module.exports = {snapshot, play};
