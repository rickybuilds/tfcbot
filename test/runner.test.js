"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { isRunner } = require("../lib/guards");
const config = { roles: { admin: "admin", runner: "runner" }, channels: { pickup: "pickup" } };

test("runner access requires a configured role and guild membership", () => {
  assert.equal(isRunner({}, config), false);
  assert.equal(isRunner({ member: { roles: { cache: new Set([""]) } } }, { roles: {} }), false);
});

test("only designated pickup controls accept the runner role", async t => {
  t.mock.method(global, "setInterval", () => ({ unref() {} }));
  // Avoid opening the production Elo database or clearing persisted ADL votes.
  for (const name of ["elo", "adl"]) {
    const id = require.resolve("../lib/" + name);
    require.cache[id] = { id, loaded: true, exports: {} };
    t.after(() => { delete require.cache[id]; });
  }
  const commands = new Map();
  const state = { queue: [], isVoteStarting: true };
  const deps = { config, state };
  t.mock.method(require("../commands/queue"), "postQueueBoard", async () => {});
  for (const name of ["queue", "voteFlow", "moderation", "help"]) {
    require("../commands/" + name).register(commands, deps);
  }
  const rcon = require("../commands/rconCommands");
  const roles = new Set();
  const echo = async text => text;
  const msg = {
    member: { roles: { cache: roles } }, author: { send: echo },
    channel: { id: "pickup", send: echo }, reply: echo,
  };
  assert.match(await commands.get("fv")(msg), /permission/);
  assert.match(await commands.get("clear")(msg), /permission/);
  assert.equal(await commands.get("kick")(msg), undefined);
  assert.match(await rcon.execute(msg, ["quit"], deps), /permission/);
  // Permission and usage checks run before unlock opens SQLite.
  const sqlite = require.resolve("sqlite3");
  require.cache[sqlite] = { id: sqlite, loaded: true, exports: { verbose: () => ({}) } };
  t.after(() => { delete require.cache[sqlite]; });
  const mapsMsg = { ...msg, channel: { id: process.env.MAPS_CHANNEL_ID || "" } };
  const matchCommands = [
    () => require("../commands/unlock").execute(mapsMsg, [], deps),
    () => require("../commands/shuffle").execute(msg, [], deps),
    () => require("../commands/sub").run(msg, [], deps),
  ];
  for (const run of matchCommands) assert.match(await run(), /permission/);
  assert.equal(await commands.get("addplayer")(msg), undefined);
  for (const name of ["cancelvote", "requeue"]) {
    state.isVotingInProgress = true;
    await commands.get(name)(msg);
    assert.equal(state.isVotingInProgress, true);
  }
  roles.add("runner");
  for (const run of matchCommands) assert.match(await run(), /Usage/);
  assert.match(await commands.get("addplayer")(msg), /Usage/);
  const mention = { mentions: { users: { first: () => ({ id: "other" }) } } };
  assert.equal(await commands.get("addcap")({ ...msg, ...mention }), undefined);
  assert.deepEqual(state.queue, []);
  assert.match(await commands.get("fv")(msg), /already/);
  assert.match(await commands.get("kick")(msg), /Usage/);
  assert.match(await rcon.execute(msg, ["quit"], deps), /ignored/);
  assert.equal(await commands.get("ban")(msg), undefined);
  for (const name of ["cancelvote", "requeue"]) {
    state.isVotingInProgress = true;
    state.queueSnapshot = [{ id: name }];
    await commands.get(name)(msg);
    assert.equal(state.isVotingInProgress, false);
    assert.deepEqual(state.queue, [{ id: name }]);
  }
  let fields;
  msg.author.send = async ({ embeds }) => { fields = embeds[0].data.fields; };
  await commands.get("help")(msg);
  assert.ok(fields.some(f => f.name === "Runner Commands"));
  assert.ok(!fields.some(f => f.name.includes("Moderation")));
  state.queue.push({ id: "player" });
  // Stop at the confirmation before posting a Discord queue board.
  msg.channel.send = async text => { throw new Error(text); };
  await assert.rejects(commands.get("clear")(msg), /cleared/);
  assert.deepEqual(state.queue, []);
});
