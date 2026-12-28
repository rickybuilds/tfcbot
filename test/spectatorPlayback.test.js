"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { setTimeout: delay } = require("node:timers/promises");
const { entersState, AudioPlayerStatus } = require("@discordjs/voice");
const { LiveMixer } = require("../lib/voicePcm");
const { startSpectatorPlayback } = require("../voicebot");

test("spectator survives starvation and replaces stopped resources without losing team inputs", async t => {
  // Preserve packet boundaries without requiring native Opus in CI.
  const opus = require("prism-media").opus;
  const originalEncoder = opus.Encoder;
  opus.Encoder = class extends require("node:stream").PassThrough {
    constructor() { super({ objectMode: true }); }
  };
  t.after(() => { opus.Encoder = originalEncoder; });
  const mixer = new LiveMixer({ clock: false });
  const blue = mixer.add("blue");
  const red = mixer.add("red");
  let player;
  const failures = [];
  const stop = startSpectatorPlayback({
    state: { status: "ready" },
    subscribe(value) { player = value; },
  }, mixer, () => {}, error => failures.push(error));
  t.after(() => { stop(); mixer.destroy(); });
  const pump = () => mixer.tick();
  const timer = setInterval(pump, 20);
  t.after(() => clearInterval(timer));
  await entersState(player, AudioPlayerStatus.Playing, 2000);
  clearInterval(timer);
  const original = player.state.resource;
  await delay(300);
  assert.equal(player.state.resource, original);
  assert.ok(player.state.missedFrames >= 5);
  const resumed = setInterval(pump, 20);
  t.after(() => clearInterval(resumed));
  for (let i = 0; i < 3; i++) {
    player.stop(true);
    await entersState(player, AudioPlayerStatus.Playing, 2000);
    assert.equal(mixer.inputs.get("blue"), blue);
    assert.equal(mixer.inputs.get("red"), red);
    assert.equal(mixer.listenerCount("data"), 1);
    assert.equal(failures.length, 0);
  }
  player.stop(true);
  assert.equal(failures.length, 1);
  assert.match(failures[0].message, /restart limit/);
  stop();

  const shutdown = startSpectatorPlayback({
    state: { status: "ready" },
    subscribe(value) { player = value; },
  }, mixer, () => {}, error => failures.push(error));
  t.after(shutdown);
  await entersState(player, AudioPlayerStatus.Playing, 2000);
  player.stop(true);
  shutdown();
  await delay(200);
  assert.equal(player.state.status, AudioPlayerStatus.Idle);
  assert.equal(mixer.listenerCount("data"), 0);
  assert.equal(failures.length, 1);
});
