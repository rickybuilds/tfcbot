const { randomUUID } = require("node:crypto");
const prefix = "rocket:room:";
const heldKey = (user) => "rocket:held:" + user;
function held(store, user) {
  return BigInt(store.metadata(heldKey(user), "0"));
}
function changeHeld(store, user, amount) {
  store.setMetadata(heldKey(user), held(store, user) + BigInt(amount));
}
const ceiling = 10000;
const delay = 15000;
function createRocket(games) {
  const { store } = games;
  const pending = new Set(
    store.db
      .prepare("SELECT key FROM prediction_meta WHERE key GLOB 'rocket:room:*'")
      .all()
      .map((row) => row.key),
  );
  function start(now, history) {
    // Uniform inverse survival curve. Multipliers use integer hundredths.
    const sample = games.randomInt(100000000) + 1;
    const crash = Math.max(100, Math.ceil(9700000000 / sample));
    return {
      id: randomUUID(),
      launch: now + delay,
      crash,
      players: [],
      history,
    };
  }
  function settle(round, bet, rate, now) {
    const ctx = {
      operationKey: "rocket:" + round.id + ":pay:" + bet.user,
      actorId: bet.user,
      now,
    };
    bet.rate = rate;
    bet.returned = Math.floor((bet.stake * rate) / 100);
    games.settle(bet.user, bet.stake, bet.returned, ctx, "rocket", {
      roundId: round.id,
      rate,
    });
    changeHeld(store, bet.user, -bet.stake);
  }
  function advance(key, now, watching) {
    return store.atomic(() => {
      let round = JSON.parse(store.metadata(key));
      if (!round && !watching) return;
      let dirty = !round;
      if (!round) round = start(now, []);
      const elapsed = now - round.launch;
      const rate = Math.min(
        ceiling,
        Math.floor(100 * Math.exp(elapsed / 10000)),
      );
      const end = Math.min(ceiling, round.crash);
      const ended = rate >= end;
      const finish = round.launch + Math.ceil(10000 * Math.log(end / 100));
      if (!round.done && elapsed >= 0) {
        for (const bet of round.players) {
          if (bet.rate !== undefined) continue;
          const target = bet.auto ?? ceiling;
          if (target <= rate && target < round.crash)
            settle(round, bet, target, now);
          else if (ended) settle(round, bet, 0, now);
          else continue;
          dirty = true;
        }
        if (ended) {
          round.done = true;
          round.history = [
            { rate: end, safe: round.crash > ceiling },
            ...round.history,
          ].slice(0, 20);
          dirty = true;
        }
      }
      if (round.done && watching && now >= finish + 4000) {
        round = start(now, round.history);
        dirty = true;
      }
      if (dirty) store.setMetadata(key, JSON.stringify(round));
      return {
        round,
        rate: round.done ? end : now < round.launch ? 100 : rate,
        phase: round.done
          ? round.crash > ceiling
            ? "landed"
            : "crashed"
          : now < round.launch
            ? "betting"
            : "flying",
        finish,
      };
    });
  }
  function visit({ table, name }, body, now = Date.now()) {
    const user = table.userId;
    const key = prefix + table.guildId + ":" + table.channelId;
    const { round, rate, phase, finish } = advance(key, now, true);
    if (body) {
      const { id, action, stake, auto, roundId } = body;
      if (typeof id !== "string" || !/^[a-f0-9-]{36}$/.test(id))
        throw Error("Choose a valid action.");
      const ctx = {
        operationKey: "rocket:action:" + user + ":" + id,
        actorId: user,
        now,
      };
      store.operation(
        ctx,
        JSON.stringify([key, roundId, action, stake, auto]),
        () => {
          if (
            roundId !== round.id ||
            store.metadata(key) !== JSON.stringify(round)
          )
            throw Error("Rocket round has changed.");
          const bet = round.players.find((p) => p.user === user);
          if (action === "bet") {
            if (phase !== "betting" || bet)
              throw Error("Rocket betting is closed or you already joined.");
            games.checkPause();
            games.stake(stake, games.rocketMaxStake);
            if (
              auto != null &&
              (!Number.isInteger(auto) || auto < 101 || auto > ceiling)
            )
              throw Error("Choose auto cash-out from 1.01 to 100.");
            store.change(user, -stake, ctx, {
              kind: "game_stake",
              entryKey: "stake",
              metadata: { game: "rocket", roundId },
            });
            changeHeld(store, user, stake);
            round.players.push({ user, name, stake, auto });
          } else if (action === "cash") {
            if (phase !== "flying" || !bet || bet.rate !== undefined)
              throw Error("Rocket cash-out is closed.");
            settle(round, bet, rate, now);
          } else throw Error("Choose a valid action.");
          store.setMetadata(key, JSON.stringify(round));
          return true;
        },
      );
      pending.add(key);
    }
    return {
      id: round.id,
      now,
      launch: round.launch,
      phase,
      rate,
      history: round.history,
      ...(round.done ? { finish } : {}),
      balance: store.account(user)?.balance ?? 1000,
      players: round.players.map((p) => ({
        name: p.name,
        stake: p.stake,
        rate: p.rate,
        returned: p.returned,
        you: p.user === user,
        ...(p.user === user ? { auto: p.auto } : {}),
      })),
    };
  }
  function tick(now = Date.now()) {
    for (const key of pending) {
      const state = advance(key, now, false);
      if (!state || state.round.players.every((p) => p.rate !== undefined))
        pending.delete(key);
    }
  }
  return { visit, tick };
}
module.exports = { createRocket, held };
