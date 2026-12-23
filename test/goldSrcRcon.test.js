"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const dgram = require("node:dgram");
const GoldSrcRcon = require("../services/goldSrcRcon");
const {parseStatus, rosterPresence} = require("../predictions/presence");

function fragment(index, bytes, sequence = 42, count = 2) {
  const header = Buffer.alloc(9);
  header.writeInt32LE(-2);
  header.writeUInt32LE(sequence, 4);
  header[8] = (index << 4) | count;
  return Buffer.concat([header, bytes]);
}

test("split status reaches prediction readiness through a real UDP challenge", async t => {
  const server = dgram.createSocket("udp4");
  await new Promise(resolve => server.bind(0, "127.0.0.1", resolve));
  const configs = require("../config/rcon");
  configs.localTest = {host:"127.0.0.1", port:server.address().port, password:"test"};
  t.after(() => { server.close(); delete configs.localTest; });
  const ids = Array.from({length:8}, (_, i) => String(i+1));
  const links = Object.fromEntries(ids.map(id => [id, ["STEAM_0:1:" + id]]));
  const rows = ids.map(id => '# ' + id + ' "Player" ' + id + ' ' + links[id][0]);
  const status = ["map : alchimy_lg", "players : 8 active", ...rows, "8 users"].join("\n");
  const prefix = Buffer.alloc(4, 255);
  const packet = Buffer.concat([prefix, Buffer.from("l" + status + "\0")]);
  server.on("message", (msg, remote) => {
    const send = data => server.send(data, remote.port, remote.address);
    if (msg.toString("utf8",4).startsWith("challenge")) {
      return send(Buffer.concat([prefix, Buffer.from("challenge rcon 123\0")]));
    }
    send(fragment(1, packet.subarray(103)));
    send(fragment(1, packet.subarray(103)));
    send(fragment(0, packet.subarray(0,103)));
  });
  const raw = await require("../services/rconClient").runRawRconCommand("localTest","status");
  assert.equal(raw, status);
  const roster = parseStatus(raw);
  assert.equal(roster.mapName, "alchimy_lg");
  assert.equal(rosterPresence(ids, links, new Set(roster.steamIds)).allPresent, true);
});

test("partial and conflicting fragments cannot produce a roster", () => {
  const client = new GoldSrcRcon("localhost", 0, "", {tcp:false});
  const responses = [], errors = [];
  client.on("response", text => responses.push(text));
  client.on("error", err => errors.push(err));
  const first = Buffer.from("ffffffff6c", "hex");
  client._udpSocketOnData(fragment(0, first));
  client._udpSocketOnData(fragment(1, Buffer.from("other"), 43));
  assert.equal(errors.length, 0);
  client._udpSocketOnData(fragment(1, first, 42, 3));
  client._udpSocketOnData(fragment(2, first));
  client._udpSocketOnData(fragment(0, Buffer.from("different")));
  client._udpSocketOnData(Buffer.alloc(3));
  assert.equal(errors.length, 4);
  assert.deepEqual(responses, []);
});
