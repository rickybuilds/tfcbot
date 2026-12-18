const test = require("node:test");
const assert = require("node:assert/strict");
const { setTimeout: wait } = require("node:timers/promises");
const { createHandler, name } = require("../services/translation");
const guild = "123456789012345678";
const response = data => ({ ok: true, json: async () => data });

function fixture(options = {}, api, clock, acquire = async () => () => {}) {
  const calls = [], replies = [];
  const handler = createHandler({
    TRANSLATION_ENABLED: "true", TRANSLATION_GUILD_ID: guild,
    TRANSLATION_CACHE_TTL_HOURS: "0", ...options,
  }, async (url, init) => {
    calls.push([url, JSON.parse(init.body)]);
    if (api) return api(url, init);
    if (JSON.parse(init.body).target === "pt") return response({ translatedText: "Olá" });
    return response(url.endsWith("/detect") ? [{ language: "es" }] :
      { translatedText: "Hello @everyone" });
  }, clock, ":memory:", acquire);
  async function run(content = "Hola", id = "a", extra = {}) {
    let deferred = false, reply;
    await handler({
      commandName: name, isMessageContextMenuCommand: () => true,
      user: { id }, guildId: guild, targetMessage: { content },
      async deferReply({ flags }) { assert.equal(flags, 64); deferred = true; },
      async editReply(payload) {
        assert.ok(deferred);
        assert.deepEqual(payload.allowedMentions.parse, []);
        replies.push(payload);
        reply = payload;
      },
      ...extra,
    });
    return reply;
  }
  return { run, calls, replies };
}

test("detects Spanish, strips metadata and privately translates with mentions suppressed", async () => {
  const { calls, run } = fixture();
  const embed = (await run("Hola <@123456789012345678> @someone")).embeds[0].toJSON();
  assert.equal(embed.title, "Spanish → English");
  assert.equal(embed.description, "Hello @\u200beveryone");
  assert.deepEqual(calls, [
    ["http://127.0.0.1:5000/detect", { q: "Hola" }],
    ["http://127.0.0.1:5000/translate", { q: "Hola", source: "es", target: "pt", format: "text" }],
    ["http://127.0.0.1:5000/translate", { q: "Olá", source: "pt", target: "en", format: "text" }],
  ]);
});

for (const [language, expected] of [["en", /already/], ["de", /Only/]]) {
  test("detection only for " + language, async () => {
    const f = fixture({}, () => response([{ language }]));
    assert.match((await f.run()).content, expected);
    assert.equal(f.calls.length, 1);
  });
}

test("cache serves hits and expires entries before cleanup", async () => {
  const f = fixture({ TRANSLATION_CACHE_TTL_HOURS: "1" });
  await f.run();
  assert.ok((await f.run("Hola", "b")).embeds);
  assert.equal(f.calls.length, 3);
  const cache = require("../lib/translationCache")(":memory:", 0, 1);
  await cache.put("x", { language: "es", text: "hello" });
  assert.equal(await cache.get("x"), undefined);
  await cache.cleanup();
  await cache.close();
});

test("coalesces duplicates, caps active jobs and rejects overflow", async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let active = 0, peak = 0;
  const f = fixture({ TRANSLATION_MAX_CONCURRENT: "2", TRANSLATION_MAX_QUEUE_SIZE: "1" }, async () => {
    peak = Math.max(peak, ++active);
    await gate;
    active--;
    return response([{ language: "en" }]);
  });
  const jobs = ["a","a","b","c"].map((q,i) => f.run(q, String(i)));
  assert.match((await f.run("d")).content, /busy/);
  assert.equal(f.calls.length, 2);
  release();
  for (const result of await Promise.all(jobs)) assert.match(result.content, /already/);
  assert.equal(peak, 2);
  assert.equal(f.calls.length, 3);
});

test("rolling cooldown, minute and day windows", async () => {
  let time = 0;
  const { run } = fixture({ TRANSLATION_MAX_PER_MINUTE: "2", TRANSLATION_MAX_PER_DAY: "3" }, undefined, () => time);
  await run();
  assert.match((await run()).content, /wait/);
  time = 5000;
  await run();
  time = 10000;
  assert.match((await run()).content, /minute/);
  time = 60000;
  assert.ok((await run()).embeds);
  time = 120000;
  assert.match((await run()).content, /daily/);
  time = 86400000;
  assert.ok((await run()).embeds);
});

test("global limit spans users", async () => {
  const f = fixture({ TRANSLATION_GLOBAL_MAX_PER_MINUTE: "1" });
  await f.run();
  assert.match((await f.run("otro", "b")).content, /busy/);
});

test("disabled, restricted, empty, attachments and long inputs never call API", async () => {
  for (const options of [{ TRANSLATION_ENABLED: "false" }, { TRANSLATION_ROLE_IDS: guild }, { TRANSLATION_CHANNEL_IDS: guild }]) {
    const f = fixture(options);
    assert.match((await f.run()).content, /disabled|not available/);
    assert.equal(f.calls.length, 0);
  }
  const f = fixture();
  for (const q of ["", "  ", "x".repeat(2001)]) {
    assert.match((await f.run(q, "a", { targetMessage: { content: q, attachments: [{}] } })).content, /choose/);
  }
  assert.equal(f.calls.length, 0);
});

test("timeouts, outages and invalid payloads return generic errors", async () => {
  for (const api of [
    (_, { signal }) => wait(100, null, { signal }),
    () => { throw Error("private"); },
    () => ({ ok: false }),
    () => response([]),
    url => response(url.endsWith("/detect") ? [{ language: "fr" }] : {}),
  ]) {
    const f = fixture({ TRANSLATION_TIMEOUT_MS: "5" }, api);
    assert.equal((await f.run()).content, "Translation is temporarily unavailable. Please try again later.");
  }
});

for (const language of ["pt", "fr"]) {
  test("direct English translation from " + language, async () => {
    const f = fixture({}, url => response(url.endsWith("/detect") ? [{ language }] : { translatedText: "Hello" }));
    assert.equal((await f.run()).embeds[0].toJSON().description, "Hello");
    assert.equal(f.calls.length, 2);
    assert.equal(f.calls[1][1].source, language);
    assert.equal(f.calls[1][1].target, "en");
  });
}

test("invalid Spanish intermediate stops before the English step", async () => {
  const f = fixture({}, url => response(url.endsWith("/detect") ? [{ language: "es" }] : { translatedText: "" }));
  assert.match((await f.run()).content, /unavailable/);
  assert.equal(f.calls.length, 2);
});

const spanish = { commandName: "Traducir al español" };

test("Spanish shares cooldown but isolates concurrent jobs and cached translations by target", async () => {
  const f = fixture({ TRANSLATION_CACHE_TTL_HOURS: "1" }, url =>
    response(url.endsWith("/detect") ? [{ language: "en" }] : { translatedText: "Hola" }));
  const [en, es] = await Promise.all([f.run("Hello"), f.run("Hello", "b", spanish)]);
  assert.match(en.content, /already/);
  assert.equal(es.embeds[0].data.title, "Inglés → Español");
  assert.equal(es.embeds[0].data.description, "Hola");
  assert.match((await f.run("Hello", "a", spanish)).content, /Esperá/);
  assert.equal((await f.run("Hello", "c", spanish)).embeds[0].data.description, "Hola");
  assert.deepEqual(f.calls.map(([, body]) => body.target), [undefined, undefined, "es"]);
});

test("Spanish input skips translation for the Spanish command", async () => {
  const f = fixture();
  assert.match((await f.run("Hola", "a", spanish)).content, /ya está en español/);
  assert.equal(f.calls.length, 1);
});

for (const language of ["fr", "pt"]) {
  test(language + " to Spanish reuses English models", async () => {
    const f = fixture({}, (url, init) => response(url.endsWith("/detect") ? [{ language }] :
      { translatedText: JSON.parse(init.body).target === "en" ? "Hello" : "Hola" }));
    assert.equal((await f.run("Test", "a", spanish)).embeds[0].data.description, "Hola");
    assert.deepEqual(f.calls.slice(1).map(([, b]) => [b.source, b.target]), [[language, "en"], ["en", "es"]]);
  });
}

test("cold miss shows private loading, waits for admission and releases after both Spanish steps", async () => {
  let start, released;
  const f = fixture({}, undefined, undefined, () => new Promise(resolve => {
    start = () => resolve(ok => { released = ok; });
  }));
  const request = f.run();
  await wait(0);
  assert.match(f.replies[0].content, /Preparing/);
  assert.equal(f.calls.length, 0);
  start();
  assert.equal((await request).content, null);
  assert.equal(f.calls.length, 3);
  assert.equal(released, true);
});

test("cached results never contact the supervisor even during analysis", async () => {
  let leases = 0;
  const f = fixture({ TRANSLATION_CACHE_TTL_HOURS: "1" }, undefined, undefined, async () => {
    if (++leases > 1) throw new Error("HLTV");
    return () => {};
  });
  await f.run();
  const cached = await f.run("Hola", "b");
  assert.ok(cached.embeds);
  assert.equal(leases, 1);
  assert.equal(f.replies.length, 3);
  assert.match((await f.run("Otro", "c")).content, /unavailable/);
  assert.equal(f.calls.length, 3);
});

test("lost service releases lease as incomplete and never reveals internals", async () => {
  let completed;
  const f = fixture({}, () => { throw Error("internal"); }, undefined,
    async () => ok => { completed = ok; });
  assert.match((await f.run()).content, /unavailable/);
  assert.equal(completed, false);
});

test("lease protocol handles split readiness, denial and startup timeout without message data", async t => {
  const net = require("node:net");
  const { acquire } = require("../lib/translationLease");
  const received = [];
  const server = net.createServer(socket => {
    socket.on("error", () => {});
    const index = received.push("") - 1;
    socket.on("data", data => {
      received[index] += data;
      if (received[index] !== "acquire\n") return;
      if (index === 0) {
        socket.write("rea");
        setImmediate(() => socket.write("dy\n"));
      } else if (index === 1) socket.end("busy\n");
    });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const connect = () => net.createConnection(server.address().port, "127.0.0.1");
  const release = await acquire(1000, connect);
  release(true);
  await assert.rejects(acquire(1000, connect));
  await assert.rejects(acquire(100, connect));
  assert.deepEqual(received, ["acquire\ndone\n", "acquire\n", "acquire\n"]);
});
