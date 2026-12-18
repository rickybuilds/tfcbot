const {
  symbols,
  triples,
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
  return store.operation(
    ctx,
    JSON.stringify([game, user, action, version, hold, body.stake]),
    () => {
      const round = current(store, game, user);
      function save(state) {
        const next = { ...state, version: ctx.operationKey };
        store.setMetadata(key(game, user), JSON.stringify(next));
        return next;
      }
      if (action === "start" && !round) {
        const stake = body.stake;
        games.stake(stake);
        games.checkPause();
        if (game === "slots" || game === "plinko") {
          let result;
          if (game === "slots") {
            const reels = Array.from({ length: 3 }, () =>
              random(symbols.length),
            );
            const multiplier =
              new Set(reels).size === 1
                ? triples[reels[0]]
                : reels.filter((r) => r === 0).length === 2
                  ? 2
                  : 0;
            result = {
              reels,
              multiplier,
              outcome: reels.map((r) => symbols[r]).join(" "),
            };
          } else {
            const path = Array.from({ length: 8 }, () => random(2));
            const multiplier = bins[path.reduce((a, b) => a + b, 0)];
            result = { path, multiplier, outcome: multiplier + "×" };
          }
          const returned = Math.floor(stake * result.multiplier);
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
