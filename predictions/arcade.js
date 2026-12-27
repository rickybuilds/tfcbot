const { spinSlots } = require("./slots");
const {
  denominations, bonusTiers, paylines,
  bins,
  hands,
  pokerHand,
  quote,
} = require("./arcadeRules");
const key = (game, user) => "casino:" + game + ":" + user;
function current(store, game, user) {
  return JSON.parse(store.metadata(key(game, user)));
}
function draw(random, excluded, count) {
  const deck = Array.from({ length: 52 }, (_, i) => i).filter(
    (c) => !excluded.includes(c),
  );
  return Array.from(
    { length: count },
    () => deck.splice(random(deck.length), 1)[0],
  );
}
function play(games, game, user, body, ctx) {
  const { store, randomInt: random } = games;
  const { action, version, hold } = body;
  // A reveal only releases this player's matching animation. Never settle twice.
  if (game === "slots" && action === "reveal") {
    store.db.prepare("DELETE FROM prediction_meta WHERE key=? AND value=?")
      .run("slots:playing:" + user, ctx.operationKey);
    return { revealed: true };
  }
  return store.operation(
    ctx,
    JSON.stringify([game, user, action, version, hold, body.stake, ...(game === "slots" ? [body.lines, body.perLine, body.tier] : [])]),
    () => {
      const round = current(store, game, user);
      function save(state) {
        const next = { ...state, version: ctx.operationKey };
        store.setMetadata(key(game, user), JSON.stringify(next));
        return next;
      }
      const bought = game === "slots" && action === "buy";
      if ((action === "start" || bought) && !round) {
        const stake = body.stake;
        if (game === "slots") {
          const { lines, perLine } = body;
          const tier = bought ? bonusTiers.find(t => t.name === body.tier) : null;
          if (bought && !tier) throw Error("Choose a bonus tier.");
          if (!Number.isInteger(lines) || lines < 1 || lines > paylines.length)
            throw Error("Choose 1 to 27 lines.");
          if (!denominations.includes(perLine) ||
              stake !== lines * perLine * (tier?.cost ?? 1))
            throw Error("Check the bet per line and total stake.");
          games.checkPause();
          const result = spinSlots(random, lines, tier, perLine);
          const returned = result.points;
          if (result.frames.length > 1)
            store.setMetadata("slots:playing:" + user, ctx.operationKey);
          games.play(user, stake, returned, ctx, game, {
            lines, perLine, bought, tier: tier?.name, outcome: result.outcome,
          });
          return { ...result, bought, perLine, stake, returned, multiplier: returned / stake };
        }
        games.stake(stake);
        games.checkPause();
        if (game === "plinko") {
          const path = Array.from({ length: 8 }, () => random(2));
          const multiplier = bins[path.reduce((a, b) => a + b, 0)];
          const result = { path, multiplier, outcome: multiplier + "×" };
          const returned = Math.floor(stake * multiplier);
          games.play(user, stake, returned, ctx, game, result);
          return { ...result, stake, returned };
        }
        store.change(user, -stake, ctx, {
          kind: "game_stake",
          entryKey: "stake",
          metadata: { game },
        });
        return save({
          stake,
          value: stake,
          cards: draw(random, [], game === "poker" ? 5 : 1),
        });
      }
      if (!round || round.version !== version)
        throw Error("Choose a current hand.");
      const { stake, cards } = round;
      let returned, outcome;
      if (game === "poker" && action === "draw") {
        if (
          !Array.isArray(hold) ||
          hold.length !== 5 ||
          hold.some((v) => typeof v !== "boolean")
        )
          throw Error("Choose cards to hold.");
        const replacements = draw(random, cards, hold.filter((v) => !v).length);
        cards.forEach((c, i) => {
          if (!hold[i]) cards[i] = replacements.pop();
        });
        outcome = pokerHand(cards);
        returned = stake * (hands[outcome] || 0);
      } else if (game === "highlow" && action === "collect" && round.won) {
        returned = round.value;
        outcome = "Collected";
      } else if (game === "highlow" && ["higher", "lower"].includes(action)) {
        const reward = quote(round, action);
        if (!reward) throw Error("Choose a possible direction.");
        const card = random(52);
        const diff = (card % 13) - (cards.at(-1) % 13);
        round.cards = [cards.at(-1), card];
        if (!diff) return save({ ...round, outcome: "Tie" });
        const won = diff > 0 === (action === "higher");
        if (won && reward < 25 * stake)
          return save({
            ...round,
            won: true,
            value: reward,
            outcome: "Correct",
          });
        returned = won ? reward : 0;
        outcome = won ? "Collected at 25×" : "Miss";
      } else throw Error("Choose a valid action.");
      store.setMetadata(key(game, user), "null");
      games.settle(user, stake, returned, ctx, game, {});
      return { game, user, cards, outcome, stake, returned };
    },
  );
}
function held(store, user) {
  return ["poker", "highlow"].reduce(
    (sum, game) => sum + BigInt(current(store, game, user)?.stake ?? 0),
    0n,
  );
}
module.exports = { play, current, held };
