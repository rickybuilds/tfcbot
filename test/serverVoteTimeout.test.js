"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { winEmblem } = require("../lib/winEmblems");

test("a missed server vote restores the nickname and queue emblems immediately", async t => {
  t.mock.method(require("../lib/kickedLog"), "appendKickedPlayers", () => ({}));
  const { startVote } = require("../lib/vote");
  const queue = Array.from({ length: 8 }, (_, i) => ({
    id: "12345678901234567" + i, name: "Player" + i,
  }));
  const state = { queue, queueSnapshot: queue.slice(), MAX_PLAYERS: 8 };
  const elo = { db: { prepare: () => ({ all: () => [{ player_id: queue[0].id, wins: 25 }] }) } };
  const handlers = {};
  const posts = [];
  const me = {
    nickname: "NoNamePUG (Voting in Progress)",
    async setNickname(name) { this.nickname = name; },
  };
  const channel = {
    isTextBased: () => true,
    async send(payload) {
      posts.push(payload);
      return {
        edit: async () => {},
        createMessageComponentCollector: () => ({
          on(event, fn) { handlers[event] = fn; },
        }),
      };
    },
  };
  const client = {
    channels: { fetch: async () => channel },
    guilds: { cache: new Map([["guild", { members: { me } }]]) },
  };
  await startVote(state, { client, channel }, {
    kind: "server", title: "Server Vote", options: [{ id: "1", name: "East" }], elo,
  });
  for (const player of queue.slice(0, 7)) state.vote.votedByUser.set(player.id, "1");
  await handlers.end([], "timeout");
  assert.equal(me.nickname, "NoNamePUG (7/8)");
  assert.equal(state.queueSnapshot, null);
  assert.equal(state.vote, null);
  assert.equal(state.isVotingInProgress, false);
  const board = posts.at(-1).embeds[0].toJSON();
  assert.equal(board.title, "Player Queue — (7/8)");
  assert.ok(board.description.includes(winEmblem(25)));
  assert.equal(board.description.split(winEmblem(0)).length - 1, 6);
});
