"use strict";
const test = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("fs"),
  path = require("path"),
  os = require("os");
const { Readable } = require("stream");
const Sftp = require("ssh2-sftp-client"),
  Database = require("better-sqlite3");
const life = require("../services/hltvLifecycle");
const channel = "123456789012345678";
function fixture(t) {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "lifecycle-")),
  );
  const env = {
    HLTV_REGISTRY_ENABLED: "true",
    HLTV_REGISTRY_DB: path.join(root, "registry.db"),
    HLTV_STORAGE_ROOT: root,
    HLTV_MIN_DISK_FREE_BYTES: "0",
    HL_SSH_USER: "user",
    HL_SSH_HOST_NEW: "new",
    HL_REMOTE_HLTV_DIR_NEW: "folder",
    HL_SSH_HOST_OTHER: "other",
    HL_REMOTE_HLTV_DIR_OTHER: "/recordings",
  };
  const saved = { ...process.env };
  Object.assign(process.env, env);
  const registry = new Database(env.HLTV_REGISTRY_DB);
  registry.exec(
    "CREATE TABLE hltv_demos(server,match_id,storage_key,filename,size_bytes,sha256,file_status,round_id,map)",
  );
  const servers = require("../config/rcon");
  servers.new = {};
  servers.other = {};
  t.after(() => {
    registry.close();
    life.close();
    delete servers.new;
    delete servers.other;
    for (const key of Object.keys(env))
      if (saved[key] == null) delete process.env[key];
      else process.env[key] = saved[key];
    fs.rmSync(root, { recursive: true, force: true });
  });
  const data = Buffer.alloc(4000100),
    offset = data.length - 96;
  data.write("HLDEMO");
  data.write("test", 16);
  data.writeInt32LE(offset, 540);
  data.writeInt32LE(1, offset);
  data.writeInt32LE(544, offset + 88);
  data.writeInt32LE(offset - 544, offset + 92);
  const name = "a-test.dem",
    files = new Map([
      ["folder/" + name, data],
      ["/recordings/" + name, Buffer.from(data)],
    ]);
  let n = 0;
  const x = {
    files,
    data,
    posts: 0,
    downloads: 0,
    opts: {
      server: "new",
      mapName: "test",
      matchId: "ABCD",
      requiredCount: 1,
      channel,
    },
    sql(sql) {
      const d = new Database(path.join(root, "hltv-lifecycle.db"));
      try {
        return d.prepare(sql).all();
      } finally {
        d.close();
      }
    },
    job() {
      return JSON.parse(x.sql("SELECT data FROM jobs")[0].data);
    },
    register() {
      for (const row of x.sql("SELECT data FROM jobs")) {
        const j = JSON.parse(row.data);
        for (const r of j.files)
          registry
            .prepare("INSERT INTO hltv_demos VALUES(?,?,?,?,?,?,?,?,'test')")
            .run(
              j.server,
              j.matchId,
              j.manifest.demos[0].storage_key,
              r.name,
              r.size,
              r.sha,
              "available",
              "2",
            );
      }
    },
    ch: {
      id: channel,
      async send({ files: [p] }) {
        x.posts++;
        return {
          id: x.bad ? null : channel,
          channelId: channel,
          attachments: [{ name: path.basename(p), size: fs.statSync(p).size }],
        };
      },
    },
  };
  const stat = async (p) => ({
    size: files.get(p)?.length,
    modifyTime: x.active ? Date.now() : 1000,
    isFile: files.has(p),
    isDirectory: !files.has(p),
  });
  for (const [key, fn] of Object.entries({
    connect: async (cfg) => {
      if (cfg.host === x.offline) throw Error("offline");
    },
    end: async () => {},
    list: async (dir) =>
      x.list || [
        { name, size: data.length, modifyTime: 1000, type: "-" },
        { name: "unknown.dem", size: 1 },
      ],
    lstat: stat,
    stat,
    realPath: async (p) => path.posix.resolve("/", p),
    exists: async (p) => files.has(p),
    get: async (p, d, o) =>
      files
        .get(p)
        .subarray(o.readStreamOptions.start, o.readStreamOptions.end + 1),
    createReadStream: (p) => Readable.from([files.get(p)]),
    fastGet: async (p, d) => {
      x.downloads++;
      if (x.fail) throw Error();
      const b = Buffer.from(files.get(p));
      if (x.corrupt) b[2000]++;
      fs.writeFileSync(d, x.partial ? b.subarray(0, 800) : b);
    },
    rename: async (p, q) => {
      files.set(q, files.get(p));
      files.delete(p);
      if (x.replace) files.get(q)[1234]++;
    },
    delete: async (p) => {
      n++;
      if (x.block) throw Error();
      assert.match(p, /\.cleanup-/);
      files.delete(p);
    },
  }))
    t.mock.method(Sftp.prototype, key, fn);
  return Object.assign(x, { deleted: () => n });
}
test("new servers, distinct roots, concurrency, restart, dry run and isolated outage", async (t) => {
  const x = fixture(t);
  assert.ok(life.servers().includes("new"));
  const [a, b, c] = await Promise.all([
    life.collect(x.opts),
    life.collect(x.opts),
    life.collect({ ...x.opts, server: "other" }),
  ]);
  assert.equal(b, null);
  assert.equal(x.downloads, 2);
  x.register();
  await Promise.all([
    life.deliver(a.jobId, x.ch),
    life.deliver(a.jobId, x.ch),
    life.deliver(c.jobId, x.ch),
  ]);
  assert.equal(x.posts, 2);
  life.close();
  assert.equal((await life.sweep("new", null, true)).bytes, x.data.length);
  assert.equal(x.deleted(), 0);
  x.offline = "other";
  await Promise.all(["new", "new", "other"].map((s) => life.sweep(s)));
  assert.equal(x.deleted(), 1);
  assert.equal(x.files.size, 1);
  assert.ok(fs.existsSync(a.demos[0].localPath));
});
for (const fault of ["fail", "partial", "corrupt"])
  test("download preserved " + fault, async (t) => {
    const x = fixture(t);
    x[fault] = true;
    await assert.rejects(life.collect(x.opts));
    assert.equal(x.job().state, "download");
    assert.equal(x.deleted(), 0);
  });
test("verified ZIP delivers without raw file but cleanup preserves source", async (t) => {
  const x = fixture(t);
  const a = await life.collect(x.opts);
  x.register();
  fs.unlinkSync(x.job().files[0].local);
  await life.deliver(a.jobId, x.ch);
  await life.sweep("new");
  assert.equal(x.posts, 1);
  assert.equal(x.downloads, 1);
  assert.equal(x.job().state, "cleanup");
  assert.equal(x.job().failedStage, "cleanup");
});

for (const corrupt of [true, false])
  test("restore missing demo and ZIP, corrupt transfer=" + corrupt, async (t) => {
    const x = fixture(t);
    const a = await life.collect(x.opts);
    const file = x.job().files[0].local;
    fs.unlinkSync(file);
    fs.unlinkSync(a.zipPath);
    x.corrupt = corrupt;
    if (corrupt) await assert.rejects(life.deliver(a.jobId, x.ch), /source_changed/);
    else await life.deliver(a.jobId, x.ch);
    assert.equal(fs.existsSync(file), !corrupt);
    assert.equal(x.posts, corrupt ? 0 : 1);
  });

test("missing unsent ZIP is rebuilt from verified demos only", async (t) => {
  const x = fixture(t);
  const a = await life.collect(x.opts);
  fs.unlinkSync(a.zipPath);
  await life.deliver(a.jobId, x.ch);
  assert.equal(x.posts, 1);
  assert.equal(x.downloads, 1);
  assert.equal(x.job().state, "cleanup");
});

test("uncertain send preserves the original ZIP digest", async (t) => {
  const x = fixture(t);
  const a = await life.collect(x.opts);
  x.bad = true;
  await assert.rejects(life.deliver(a.jobId, x.ch));
  const sha = x.job().zipSha;
  fs.unlinkSync(a.zipPath);
  await assert.rejects(life.deliver(a.jobId, x.ch));
  assert.equal(x.job().zipSha, sha);
  assert.equal(x.job().operation, "verify_zip");
  assert.equal(x.posts, 1);
});

for (const fault of ["bad", "active", "replace", "block", "changed", "missing"])
  test("preserve " + fault, async (t) => {
    const x = fixture(t),
      a = await life.collect(x.opts);
    if (fault !== "missing") x.register();
    x[fault] = true;
    if (x.bad) await assert.rejects(life.deliver(a.jobId, x.ch));
    else await life.deliver(a.jobId, x.ch);
    if (x.changed) x.data[900]++;
    await life.sweep("new");
    assert.equal(x.files.size, 2);
    assert.equal(x.job().retries, 1);
    if (x.block) {
      x.block = false;
      x.sql("UPDATE jobs SET data=json_set(data,'$.due',0) RETURNING id");
      life.close();
      await life.sweep("new");
      assert.equal(x.job().state, "deleted");
      assert.equal(x.posts, 1);
    } else assert.equal(x.deleted(), 0);
  });
test("reject traversal, alert transitions, cooldown and recovery", async (t) => {
  fixture(t);
  for (const f of ["../a.dem", "a\\b.dem", "a.dem/other.dem", "a.zip"])
    assert.throws(() => life.safeName(f));
  const sent = [];
  for (const percent of [94, 95, 95, 97, 98, 98, 94, 94])
    await life.alert("new", { percent, available: 20 }, async (m) =>
      sent.push(m),
    );
  assert.deepEqual(
    sent.map((m) => m.split(" ")[2]),
    ["WARNING", "CRITICAL", "EMERGENCY", "RECOVERED"],
  );
});

test("legacy delivery requires exact Discord ZIP and registry, dry run leaves no job", async (t) => {
  const x = fixture(t);
  const a = await life.collect(x.opts);
  x.register();
  x.sql("DELETE FROM jobs RETURNING id");
  x.sql("DELETE FROM sources RETURNING source");
  const saved = process.env.LOGS_CHANNEL_ID;
  process.env.LOGS_CHANNEL_ID = channel;
  t.after(() => {
    if (saved) process.env.LOGS_CHANNEL_ID = saved;
    else delete process.env.LOGS_CHANNEL_ID;
  });
  const zip = fs.readFileSync(a.zipPath);
  const legacy = {
    hints: [{ matchId: x.opts.matchId, message: channel }],
    readMessage: async () => ({
      id: channel,
      channel_id: channel,
      timestamp: new Date().toISOString(),
      attachments: [
        {
          filename: path.basename(a.zipPath),
          size: zip.length,
          url:
            "https://cdn.discordapp.com/attachments/" +
            channel +
            "/fixture.zip",
        },
      ],
    }),
  };
  t.mock.method(
    global,
    "fetch",
    async () =>
      new Response(zip, { headers: { "content-length": String(zip.length) } }),
  );
  const run = () => life.sweep("new", null, true, Sftp, legacy);
  assert.equal((await run()).bytes, x.data.length);
  assert.equal(x.sql("SELECT * FROM jobs").length, 0);
  zip[100]++;
  assert.equal((await run()).bytes, 0);
  zip[100]--;
  legacy.queue = true;
  await run();
  assert.equal(x.deleted(), 0);
  assert.equal(x.job().state, "cleanup");
  await life.sweep("new");
  assert.equal(x.deleted(), 1);
  assert.equal(x.posts, 0);
});

test("restart retries a pinned partial download and failed delivery", async (t) => {
  const x = fixture(t);
  x.partial = true;
  await assert.rejects(life.collect(x.opts));
  const retry = async () => {
    life.close();
    x.sql("UPDATE jobs SET data=json_set(data,'$.due',0) RETURNING id");
    await life.sweep("new", { channels: { fetch: async () => x.ch } });
  };
  x.partial = false;
  await retry();
  assert.equal(x.job().state, "delivery");
  x.register();
  x.bad = true;
  await retry();
  assert.equal(x.job().state, "delivery");
  x.bad = false;
  await retry();
  assert.equal(x.job().state, "cleanup");
  await retry();
  assert.equal(x.job().state, "deleted");
  assert.equal(x.downloads, 2);
});

test("disk reading, persisted cooldown and recovery use health channel", async (t) => {
  fixture(t);
  let free = 3;
  const notices = [];
  class Transport extends Sftp {
    constructor() {
      super();
      this.sftp = {
        ext_openssh_statvfs(dir, cb) {
          assert.equal(dir, "folder");
          cb(null, {
            f_blocks: 100,
            f_bfree: free,
            f_bavail: free,
            f_frsize: 4096,
          });
        },
      };
    }
  }
  const client = {
    channels: {
      fetch: async () => ({ send: async (m) => notices.push(m.content) }),
    },
  };
  const run = () => life.sweep("new", client, false, Transport);
  assert.equal((await run()).available, 12288);
  life.close();
  await run();
  free = 12;
  await run();
  assert.equal(notices.length, 2);
  assert.match(notices[0], /CRITICAL/);
  assert.match(notices[1], /RECOVERED/);
});

test("automatic history paginates, verifies individual entries and never queues or mutates", async (t) => {
  const x = fixture(t);
  const saved = process.env.LOGS_CHANNEL_ID;
  process.env.LOGS_CHANNEL_ID = channel;
  t.after(() => {
    if (saved) process.env.LOGS_CHANNEL_ID = saved;
    else delete process.env.LOGS_CHANNEL_ID;
  });
  const a = await life.collect(x.opts);
  x.register();
  x.sql("DELETE FROM jobs RETURNING id");
  x.sql("DELETE FROM sources RETURNING source");
  const zip = fs.readFileSync(a.zipPath);
  const attachment = {
    filename: "hltv_test_123.zip",
    size: zip.length,
    url:
      "https://cdn.discordapp.com/attachments/" + channel + "/123/archive.zip",
  };
  const { discover } = require("../services/hltvDiscordHistory");
  const msg = {
    id: channel,
    channel_id: channel,
    author: { id: channel },
    timestamp: new Date().toISOString(),
    attachments: [attachment],
  };
  let page = 0,
    requests = 0;
  const rest = {
    get: async (route, opts) => {
      if (route === "/users/@me") return { id: channel };
      assert.equal(route, "/channels/" + channel + "/messages");
      if (page++ === 0)
        return Array.from({ length: 100 }, (_, i) => ({
          ...msg,
          id: String(BigInt(channel) + BigInt(i + 1)),
          author: { id: "other" },
        }));
      assert.equal(opts.query.get("before"), String(BigInt(channel) + 1n));
      return [msg];
    },
  };
  t.mock.method(global, "fetch", async () => {
    requests++;
    return new Response(zip, {
      headers: { "content-length": String(zip.length) },
    });
  });
  const inventory = new Map();
  await life.sweep("new", null, true, Sftp, { inventory });
  const files = inventory.get("new");
  assert.equal(files.length, 1);
  const history = await discover(rest, channel, files, life.safeName, () => {});
  assert.equal(requests, 1);
  assert.equal(history.errors, 0);
  const run = async (server, scan = history) => {
    const stats = { server, bytes: 0 };
    await life.verifyHistory(stats, files, scan, Sftp);
    return stats;
  };
  assert.equal((await run("new")).bytes, x.data.length);
  const missing = await run("other");
  assert.equal(missing.discordMatches, 1);
  assert.equal(missing.bytes, 0);
  assert.equal(
    (
      await run("new", {
        lookup: (f) => history.lookup(f).concat(history.lookup(f)),
      })
    ).bytes,
    0,
  );
  x.data[901]++;
  assert.equal((await run("new")).discordMatches, 0);
  assert.equal(x.deleted(), 0);
  assert.equal(x.posts, 0);
  assert.equal(x.sql("SELECT * FROM jobs").length, 0);
  assert.equal(x.sql("SELECT * FROM sources").length, 0);
  assert.ok(fs.existsSync(a.zipPath));
});

test("automatic history rejects unreadable, webhook and off-CDN ZIPs", async (t) => {
  const { discover } = require("../services/hltvDiscordHistory");
  const msg = {
    channel_id: channel,
    author: { id: channel },
    timestamp: new Date().toISOString(),
  };
  const zip = {
    filename: "hltv_test_123.zip",
    size: 3,
    url:
      "https://cdn.discordapp.com/attachments/" + channel + "/123/archive.zip",
  };
  const rest = {
    get: async (route) =>
      route === "/users/@me"
        ? { id: channel }
        : [
            { ...msg, id: channel, attachments: [zip] },
            {
              ...msg,
              id: "123456789012345679",
              webhook_id: "1",
              attachments: [zip],
            },
            {
              ...msg,
              id: "123456789012345680",
              attachments: [{ ...zip, url: "https://example.org/anything" }],
            },
          ],
  };
  let requests = 0;
  t.mock.method(global, "fetch", async () => {
    requests++;
    return new Response("bad", { headers: { "content-length": "3" } });
  });
  const f = { name: "a-test.dem", size: 123, modifyTime: 1 };
  const history = await discover(rest, channel, [f], life.safeName, () => {});
  assert.equal(requests, 1);
  assert.equal(history.errors, 2);
  assert.deepEqual(history.lookup(f), []);
});

test("one-time preview protects recent, unfinished, replaced and newly listed demos", async (t) => {
  const x = fixture(t);
  x.list = [];
  for (let i = 0; i < 4; i++) {
    const name = "-261225001" + i + "-test.dem";
    const b = Buffer.from(x.data);
    if (i === 2) b.writeInt32LE(0, 540);
    x.files.set("folder/" + name, b);
    x.list.push({
      name,
      type: "-",
      size: b.length,
      modifyTime: i === 1 ? Date.now() : 1000,
    });
  }
  const plan = await life.historicalPass("new");
  assert.equal(plan.files.length, 2);
  assert.equal(x.deleted(), 0);
  x.files.get("folder/" + x.list[3].name)[950]++;
  x.list.push({
    name: "-2612250099-test.dem",
    type: "-",
    size: x.data.length,
    modifyTime: 1000,
  });
  x.files.set("folder/" + x.list[4].name, x.data);
  const result = await life.historicalPass("new", plan);
  assert.equal(result.files.length, 1);
  assert.equal(x.deleted(), 1);
  for (const f of x.list.slice(1)) assert.ok(x.files.has("folder/" + f.name));
});
