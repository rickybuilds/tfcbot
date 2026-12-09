const el = id => document.getElementById(id);
const red = new Set([1,3,5,7,9,12,14,16,18,19,21,23,25,27,30,32,34,36]);
const ranks = {1:'A', 11:'J', 12:'Q', 13:'K'};

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function cards(values, hidden = false) {
  const row = element('div', '', 'cards');
  for (const {rank, suit} of values) {
    const card = element('span', (ranks[rank] || rank) + suit, 'card');
    if (suit === '♥' || suit === '♦') card.classList.add('red');
    row.append(card);
  }
  if (hidden) {
    const back = element('span', '', 'card card-back');
    back.setAttribute('aria-label', 'Face-down card');
    row.append(back);
  }
  return row;
}

export function casinoGames(api, balance) {
  let round, lastState, roundSignature, blackjackPending = false, polling = false, version = 0;
  const blackjackVisible = () => !el('blackjack').hidden;
  const rouletteVisible = () => !el('roulette').hidden;
  const moves = ['hit','stand','double','split'];

  function updateClock() {
    const timed = ['joining','playing'].includes(round?.state);
    const seconds = timed ? Math.max(0, Math.ceil((round.deadline - Date.now()) / 1000)) : 0;
    el('bj-clock').textContent = timed ? `${seconds}s remaining` : '';
  }
  setInterval(()=>{if(blackjackVisible())updateClock();},1000);

  function drawBlackjack(state, force = false) {
    lastState = state;
    if (blackjackVisible()) balance(state.balance);
    round = state.round;
    updateClock();
    const signature = JSON.stringify(round);
    if (!force && signature === roundSignature) return;
    roundSignature = signature;
    const joining = round?.state === 'joining';
    const playing = round?.state === 'playing';
    const finished = ['settled','cancelled'].includes(round?.state);
    el('bj-open').hidden = !!round && !finished;
    el('bj-open').textContent = 'Open table';
    el('bj-deal').hidden = !round?.canDeal;
    el('bj-wager-label').hidden = !(joining && !round.mySeat || round?.turn?.split);
    el('bj-wager-label').firstChild.textContent = round?.turn?.split ? 'Split wager ' : 'Wager ';
    for (const move of moves) {
      const button = el('bj-' + move);
      button.hidden = !round?.turn;
      button.disabled = blackjackPending || (['double','split'].includes(move) && !round?.turn?.[move]);
    }
    for (const id of ['bj-open','bj-deal','bj-wager']) el(id).disabled = blackjackPending;
    const dealer = el('bj-dealer');
    dealer.replaceChildren();
    if (round?.dealer.length) {
      dealer.append(cards(round.dealer, round.dealerHidden), element('small', round.dealerHidden ? 'Showing ' + round.dealerTotal : 'Total ' + round.dealerTotal));
    } else dealer.append(element('small', 'Waiting to deal'));
    el('bj-seats').replaceChildren();
    for (let slot = 1; slot <= 5; slot++) {
      const seat = round?.seats.find(seat => seat.seat === slot);
      const item = element('li', '', 'bj-seat');
      if (playing && round.currentSeat === slot) item.classList.add('current-seat');
      item.append(element('strong', 'Seat ' + slot + (seat?.mine ? ' · You' : '')));
      if (seat) {
        item.append(element('small', seat.stake + ' pts'));
        for (const hand of seat.hands) {
          const label = {win:'Win', loss:'Loss', push:'Push', blackjack:'Blackjack', bust:'Bust', stood:'Stand', refunded:'Refunded'}[hand.result];
          item.append(cards(hand.cards), element('small', hand.total + (label ? ' · ' + label : '')));
        }
      } else if (joining && !round.mySeat) {
        const join = element('button', 'Take seat');
        join.type = 'button';
        join.setAttribute('aria-label', 'Take seat ' + slot);
        join.disabled = blackjackPending;
        join.onclick = () => blackjackAction('join', {seat:slot, stake:el('bj-wager').valueAsNumber});
        item.append(join);
      } else item.append(element('small','Empty'));
      el('bj-seats').append(item);
    }
    el('bj-status').textContent = joining ? (round.seats.length
      ? round.seats.length + '/5 seated. Deals when all seats fill or the timer ends.'
      : '0/5 seated. The table closes if no one takes a seat.')
      : playing ? (round.turn ? 'Your turn.' : 'Seat ' + round.currentSeat + ' to act.')
      : round?.state === 'settled' ? 'Round complete.'
      : round?.state === 'cancelled' ? 'Table closed. Open a table to play again.' : 'Open a table to seat up to five players.';
  }

  async function pollBlackjack() {
    if (!blackjackVisible() || polling || blackjackPending) return;
    const currentVersion = version;
    polling = true;
    try {
      const data = await api('blackjack');
      if (currentVersion === version) drawBlackjack(data, false);
    } catch (error) {
      if (blackjackVisible()) el('bj-error').textContent = error.message;
    } finally { polling = false; }
  }

  async function blackjackAction(action, fields = {}) {
    if (blackjackPending) return;
    const turn = round?.turn;
    blackjackPending = true;
    version++;
    el('bj-error').textContent = '';
    for (const control of el('blackjack').querySelectorAll('button, input')) control.disabled = true;
    try {
      const data = await api('blackjack', {
        id:crypto.randomUUID(), action, roundId:round?.id, handId:turn?.handId, cardCount:turn?.cardCount, ...fields,
      });
      blackjackPending = false;
      drawBlackjack(data, true);
    } catch (error) {
      blackjackPending = false;
      if (lastState) drawBlackjack(lastState, true);
      el('bj-error').textContent = error.message;
      await pollBlackjack();
    }
  }
  el('bj-open').disabled = true;
  el('bj-open').onclick = () => blackjackAction('open');
  el('bj-deal').onclick = () => blackjackAction('deal');
  for (const move of moves) {
    el('bj-' + move).onclick = () => blackjackAction(move, move === 'split' ? {stake:el('bj-wager').valueAsNumber} : {});
  }

  let pick, spinning = false;
  const ball = el('roulette-ball');
  const spin = el('roulette-spin');
  const rouletteStatus = el('roulette-status');
  const choices = new Map();
  function addBet(group, key, label, color) {
    const button = element('button', label, color ? 'pocket ' + color : '');
    button.setAttribute('aria-pressed','false');
    button.onclick = () => {
      choices.get(pick)?.setAttribute('aria-pressed','false');
      pick = key;
      button.setAttribute('aria-pressed','true');
      spin.disabled = false;
    };
    choices.set(key, button);
    el(group).append(button);
  }
  for (let n = 0; n <= 36; n++) addBet('roulette-grid', String(n), String(n), n === 0 ? 'green' : red.has(n) ? 'red' : 'black');
  for (const [key,label] of [['low','1–18'],['even','Even'],['red','Red'],['black','Black'],['odd','Odd'],['high','19–36']]) {
    addBet('roulette-even', key, label, ['red','black'].includes(key) ? key : null);
  }
  spin.onclick = async () => {
    if (spinning || !pick) return;
    const wager = el('roulette-wager');
    if (!wager.reportValidity() || !wager.value) return;
    spinning = true;
    for (const button of choices.values()) button.disabled = true;
    spin.disabled = wager.disabled = true;
    ball.className = 'spinning';
    rouletteStatus.textContent = 'Spinning…';
    try {
      const result = await api('roulette', {id:crypto.randomUUID(), pick, stake:wager.valueAsNumber});
      if (rouletteVisible()) balance(result.balance);
      ball.textContent = result.number;
      ball.className = result.color;
      const net = result.returned - result.stake;
      rouletteStatus.textContent = `${result.number} ${result.color}. ${net > 0 ? '+' : ''}${net.toLocaleString()} points.`;
    } catch (error) {
      ball.classList.remove('spinning');
      rouletteStatus.textContent = error.message;
    } finally {
      spinning = false;
      spin.disabled = wager.disabled = false;
      for (const button of choices.values()) button.disabled = false;
    }
  };
  return {pollBlackjack};
}
