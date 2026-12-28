"use strict";
const fs = require("fs"),
  path = require("path"),
  crypto = require("crypto");
const Database = require("better-sqlite3");
const fetcher = require("./hltvFetch");
const { sameStat, probeRemoteDemo } = require("./hltvFinalization");
const env = process.env;
const digest = (value) =>
  crypto.createHash("sha256").update(value).digest("hex");
const validId = (id) => typeof id === "string" && /^[1-9]\d{16,19}$/.test(id);
function check(ok, code) {
  if (!ok) throw Object.assign(new Error(code), { reason: code });
}
function log(j, event, extra = {}) {
  console.log(
    JSON.stringify({ event, server: j.server, match: j.matchId, ...extra }),
  );
}
function safeName(name) {
  check(
    /^[a-zA-Z0-9_+-][a-zA-Z0-9_. +()-]*\.dem$/i.test(name) &&
      !name.includes(".."),
    "unsafe_filename",
  );
}
async function hash(stream) {
  const h = crypto.createHash("sha256");
  for await (const chunk of stream) h.update(chunk);
  return h.digest("hex");
}
async function hashFile(file) {
  check(fs.lstatSync(file).isFile(), "central_missing");
  return hash(fs.createReadStream(file));
}
function endpoint(cfg) {
  return digest(
    JSON.stringify([cfg.host, cfg.port, cfg.username, cfg.hltvDir]),
  );
}
function dbPath() {
  return path.join(
    path.dirname(env.HLTV_REGISTRY_DB || path.resolve("bot.db")),
    "hltv-lifecycle.db",
  );
}
let connection;
function db() {
  if (connection?.open) return connection;
  fs.mkdirSync(path.dirname(dbPath()), { recursive: true, mode: 0o700 });
  const d = new Database(dbPath());
  d.pragma("journal_mode = WAL");
  d.pragma("synchronous = FULL");
  d.exec(`CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,server TEXT, state TEXT, due INTEGER, owner TEXT, expires INTEGER, data TEXT);
    CREATE INDEX IF NOT EXISTS due_jobs ON jobs(server,state,due);
    CREATE TABLE IF NOT EXISTS sources(source TEXT PRIMARY KEY, job TEXT);
    CREATE TABLE IF NOT EXISTS health(server TEXT PRIMARY KEY, level INTEGER, sent INTEGER)`);
  return (connection = d);
}
function save(j) {
  const { owner, ...data } = j;
  check(
    db()
      .prepare(
        "UPDATE jobs SET data=?,state=?,due=? WHERE id=? AND owner=? AND expires>?",
      )
      .run(JSON.stringify(data), j.state, j.due, j.id, owner, Date.now())
      .changes,
    "lease_lost",
  );
}
async function locked(id, state, fn) {
  const d = db(),
    owner = crypto.randomUUID();
  const row = d
    .prepare(
      "UPDATE jobs SET owner=?, expires=? WHERE id=? AND state=? AND expires<=? RETURNING data",
    )
    .get(owner, Date.now() + 180000, id, state, Date.now());
  if (!row) return null;
  const j = { ...JSON.parse(row.data), owner };
  const timer = setInterval(() => {
    try {
      d.prepare("UPDATE jobs SET expires=? WHERE id=? AND owner=?").run(
        Date.now() + 180000,
        id,
        owner,
      );
    } catch {
      log(j, "lease_error");
    }
  }, 30000);
  try {
    return await fn(j);
  } catch (e) {
    j.error = e.reason || j.state + "_failed";
    j.failedStage = j.state;
    j.retries++;
    j.due = Date.now() + Math.min(3600000, 60000 * 2 ** j.retries);
    if (j.retries >= 8) j.state = "held";
    save(j);
    log(j, "preserved", {
      error: j.error,
      operation: j.operation,
      code: /^[A-Z0-9_]{1,48}$/.test(String(e.code)) ? e.code : undefined,
      status: Number.isInteger(e.status) ? e.status : undefined,
      retries: j.retries,
      state: j.state,
      due: j.due,
    });
    throw new Error(j.error);
  } finally {
    clearInterval(timer);
    d.prepare(
      "UPDATE jobs SET expires=0,owner=NULL WHERE id=? AND owner=?",
    ).run(id, owner);
  }
}
function transition(j, state, delay = 0) {
  j.state = state;
  j.retries = 0;
  j.error = null;
  j.due = Date.now() + delay;
  save(j);
}
async function collect(opts) {
  const { server, matchId, channel, mapName } = opts;
  check(servers().includes(server), "unknown_server");
  check(
    server && matchId && mapName && validId(channel),
    "missing_match_context",
  );
  const id = digest(JSON.stringify([server, String(matchId)]));
  const j = {
    ...opts,
    id,
    state: "download",
    created: Date.now(),
    due: 0,
    retries: 0,
  };
  if (
    !db()
      .prepare("INSERT OR IGNORE INTO jobs VALUES(?,?,?,0,NULL,0,?)")
      .run(id, server, j.state, JSON.stringify(j)).changes
  )
    return null;
  return resumeDownload(id);
}
function resumeDownload(id) {
  return locked(id, "download", (j) => {
    check(j.files || Date.now() - j.created < 15 * 60000, "discovery_expired");
    return fetcher.fetchAndZipRecentDemos({ ...j, job: j });
  });
}
function select(j, cfg, files) {
  const origin = endpoint(cfg);
  if (j.files) return check(origin === j.origin, "origin_changed");
  check(
    new Set(files.map((f) => f.name.toLowerCase())).size === files.length,
    "duplicate_path",
  );
  db().transaction(() => {
    for (const f of files) {
      const key = digest(JSON.stringify([origin, f.name, f.modifyTime]));
      db().prepare("INSERT OR IGNORE INTO sources VALUES(?,?)").run(key, j.id);
      check(
        db().prepare("SELECT job FROM sources WHERE source=?").get(key).job ===
          j.id,
        "already_claimed",
      );
    }
    j.origin = origin;
    j.files = files.map((f) => ({
      ...f,
      remote: cfg.hltvDir + "/" + f.name,
      round: null,
    }));
    save(j);
  })();
}
function destination(j, dir, handoff) {
  check(!j.dir || j.dir === dir, "destination_changed");
  Object.assign(j, { dir, root: handoff?.root, manifest: handoff?.manifest });
  save(j);
}
async function verify(j, r, s, remote, file, f) {
  const sha = await hashFile(file);
  check(
    (await hash(s.createReadStream(remote))) === sha &&
      sameStat(f, await s.stat(remote)),
    "verification_failed",
  );
  Object.assign(r, { size: f.size, modifyTime: f.modifyTime, sha });
  log(j, "verified", { file: r.name, bytes: r.size, sha });
}
function downloaded(j, r, local) {
  Object.assign(r, { local, downloaded: Date.now() });
  save(j);
  log(j, "downloaded", { file: r.name });
}
async function packed(j, zip) {
  j.zipSha = await hashFile(zip);
  j.zip = zip;
  save(j);
}
function ready(j) {
  transition(j, "delivery", 300000);
}
async function restoreDemo(j, r) {
  const cfg = fetcher.getSftpConfig(j.server);
  check(endpoint(cfg) === j.origin, "origin_changed");
  safeName(r.name);
  check(r.local === path.join(j.dir, r.name) &&
    r.remote === cfg.hltvDir + "/" + r.name, "path_changed");
  const Sftp = require("ssh2-sftp-client");
  const s = new Sftp();
  const tmp = r.local + "." + crypto.randomUUID();
  try {
    await fetcher.connect(s, cfg);
    const remote = await inspect(s, cfg, j, r, r.name);
    fs.mkdirSync(j.dir, { recursive: true, mode: 0o700 });
    await s.fastGet(remote, tmp);
    check((await hashFile(tmp)) === r.sha, "source_changed");
    await fs.promises.copyFile(tmp, r.local, fs.constants.COPYFILE_EXCL);
    log(j, "demo_restored", { file: r.name });
  } finally {
    await s.end().catch(() => {});
    fs.rmSync(tmp, { force: true });
  }
}
async function deliver(id, ch) {
  return locked(id, "delivery", async (j) => {
    j.operation = "resolve_channel";
    if (typeof ch === "function") ch = await ch();
    check(validId(ch?.id) && ch.id === j.channel, "wrong_channel");
    // The saved ZIP digest verifies delivery independently of raw storage.
    // Reconcile still requires each retained original before remote deletion.
    j.operation = "verify_zip";
    // Only rebuild before the first send. An uncertain send needs the original
    // archive digest to identify its Discord receipt.
    if (!j.sending && !fs.existsSync(j.zip)) {
      for (const r of j.files) {
        if (!fs.existsSync(r.local)) {
          j.operation = "restore_demo";
          await restoreDemo(j, r);
        }
        j.operation = "verify_demos";
        check((await hashFile(r.local)) === r.sha, "central_changed");
      }
      j.operation = "rebuild_zip";
      const tmp = j.zip + "." + crypto.randomUUID();
      try {
        await fetcher.zipFiles(j.files.map((r) => r.local), tmp);
        fs.renameSync(tmp, j.zip);
        await packed(j, j.zip);
      } finally {
        fs.rmSync(tmp, { force: true });
      }
    }
    const size = fs.statSync(j.zip).size;
    check(
      size > 0 &&
        size <= 50 * 1024 * 1024 &&
        (await hashFile(j.zip)) === j.zipSha,
      "invalid_archive",
    );
    // Recover a send acknowledged by Discord just before a process crash.
    const matches = (m) =>
      m.channelId === j.channel &&
      m.attachments?.some(
        (a) => a.name === path.basename(j.zip) && a.size === size,
      );
    let msg;
    if (j.sending && ch.messages) {
      j.operation = "recover_receipt";
      const recent = await ch.messages.fetch({ limit: 100 });
      const prior = recent.filter(
        (m) => m.author.id === ch.client.user.id && !m.webhookId && matches(m),
      );
      check(prior.size <= 1, "ambiguous_receipt");
      msg = prior.first();
      if (msg) {
        const attachment = msg.attachments.find(
          (a) => a.name === path.basename(j.zip),
        );
        check(
          (await attachmentHash(attachment)) === j.zipSha,
          "receipt_mismatch",
        );
      }
    }
    j.operation = "discord_send";
    j.sending = Date.now();
    save(j);
    msg ||= await ch.send({
      files: [j.zip],
      nonce: id.slice(0, 24),
      enforceNonce: true,
    });
    check(
      validId(msg?.id) &&
        msg.channelId === j.channel &&
        msg.attachments?.some(
          (a) => a.name === path.basename(j.zip) && a.size === size,
        ),
      "missing_receipt",
    );
    j.message = msg.id;
    delete j.operation;
    j.delivered = Date.now();
    transition(j, j.root ? "cleanup" : "unretained");
    log(j, "delivered", { channel: j.channel, message: j.message });
    fetcher.cleanupResult({
      tmpDir: j.dir,
      retained: Boolean(j.root),
      zipPath: j.zip,
    });
    return msg;
  });
}

function retained(j, r) {
  check(
    validId(j.message) &&
      validId(j.channel) &&
      j.delivered &&
      r.downloaded &&
      j.root === path.resolve(env.HLTV_STORAGE_ROOT || "."),
    "missing_evidence",
  );
  const registry = new Database(env.HLTV_REGISTRY_DB, {
    readonly: true,
    fileMustExist: true,
  });
  try {
    const row = registry
      .prepare(
        `SELECT round_id FROM hltv_demos WHERE server=? AND match_id=? AND storage_key=?
      AND filename=? AND size_bytes=? AND sha256=? AND file_status='available'`,
      )
      .get(
        j.server,
        String(j.matchId),
        path.relative(j.root, r.local).split(path.sep).join("/"),
        r.name,
        r.size,
        r.sha,
      );
    check(row, "registry_pending");
    r.round = row.round_id;
  } finally {
    registry.close();
  }
}
async function sourcePath(s, dir, name) {
  const p = dir + "/" + name;
  check(
    dir &&
      !dir.includes("\\") &&
      !dir.split("/").includes("..") &&
      !/[\x00-\x1f]/.test(dir),
    "unsafe_directory",
  );
  const base = await s.realPath(dir);
  check(
    base &&
      base !== "/" &&
      (await s.lstat(dir)).isDirectory &&
      (await s.realPath(p)) === path.posix.join(base, name),
    "unsafe_path",
  );
  check((await s.lstat(p)).isFile, "unsafe_source");
  return { base, p };
}
async function inspect(s, cfg, j, r, name) {
  const dir = cfg.hltvDir;
  const { base, p } = await sourcePath(s, dir, name);
  const st = await s.lstat(p);
  check(
    st.isFile &&
      !st.isSymbolicLink &&
      sameStat(st, r) &&
      r.modifyTime > 0 &&
      Date.now() - r.modifyTime >= 60000,
    "active_or_changed",
  );
  const snap = await probeRemoteDemo(s, p, j.mapName);
  check(
    snap.finalized &&
      sameStat(snap, r) &&
      (await hash(s.createReadStream(p))) === r.sha,
    "source_changed",
  );
  const after = await s.lstat(p);
  check(
    after.isFile &&
      sameStat(after, r) &&
      (await s.realPath(p)) === path.posix.join(base, name),
    "source_changed",
  );
  return p;
}
async function reconcile(s, cfg, j, dry = false) {
  check(endpoint(cfg) === j.origin, "origin_changed");
  let bytes = 0;
  for (const r of j.files) {
    if (r.deleted) continue;
    safeName(r.name);
    check(r.remote === cfg.hltvDir + "/" + r.name, "path_changed");
    retained(j, r);
    check((await hashFile(r.local)) === r.sha, "central_changed");
    // Isolate the checked object before unlink. A new recording at the original
    // name is never the target of delete, including after a worker crash.
    if (r.stage)
      check(/^\.cleanup-[a-f0-9-]{36}$/.test(r.stage), "invalid_stage");
    const staged = r.stage && (await s.exists(cfg.hltvDir + "/" + r.stage));
    const p = await inspect(s, cfg, j, r, staged ? r.stage : r.name);
    if (dry) {
      bytes += r.size;
      log(j, "eligible", { file: r.name, bytes: r.size });
      continue;
    }
    if (!staged) {
      r.stage = ".cleanup-" + crypto.randomUUID();
      save(j);
      await s.rename(p, cfg.hltvDir + "/" + r.stage);
    }
    retained(j, r);
    check((await hashFile(r.local)) === r.sha, "central_changed");
    const isolated = await inspect(s, cfg, j, r, r.stage);
    save(j);
    await s.delete(isolated, false);
    r.deleted = Date.now();
    save(j);
    bytes += r.size;
    log(j, "deleted", { file: r.name, recovered: r.size });
  }
  if (!dry) transition(j, "deleted");
  return bytes;
}
async function disk(s, dir) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("disk_timeout")), 15000);
  });
  const query = new Promise((resolve, reject) =>
    s.sftp.ext_openssh_statvfs(dir, (err, v) => {
      if (err) return reject(err);
      const available = Number(v.f_bavail),
        used = Number(v.f_blocks) - Number(v.f_bfree);
      resolve({
        percent: (100 * used) / (used + available),
        available: available * Number(v.f_frsize),
      });
    }),
  );
  return Promise.race([query, timeout]).finally(() => clearTimeout(timer));
}
async function alert(server, stats, send, now = Date.now()) {
  const level = [98, 97, 95].find((n) => stats.percent >= n) || 0;
  const old = db().prepare("SELECT * FROM health WHERE server=?").get(server);
  if (
    (!level && !old?.level) ||
    (level && old?.level === level && now - old.sent < 3600000)
  )
    return;
  const label = {
    98: "EMERGENCY",
    97: "CRITICAL",
    95: "WARNING",
    0: "RECOVERED",
  }[level];
  await send(
    `HLTV disk ${label} · ${server} · ${stats.percent.toFixed(1)}% · ${(stats.available / 2 ** 30).toFixed(2)} GiB free · ${stats.pending} pending (${stats.bytes} bytes estimated) · ${stats.downloads} download failures · ${stats.deletions} cleanup failures`,
  );
  db()
    .prepare("INSERT OR REPLACE INTO health VALUES(?,?,?)")
    .run(server, level, now);
}
function pending(d, server) {
  return d
    ? d
        .prepare(
          "SELECT data FROM jobs WHERE server=? AND state NOT IN ('deleted','unretained')",
        )
        .all(server)
        .map((row) => JSON.parse(row.data))
    : [];
}
const latest = new Map();
async function sweep(
  server,
  client,
  dry = false,
  Transport = require("ssh2-sftp-client"),
  legacy = {},
) {
  const cfg = fetcher.getSftpConfig(server);
  const d = dry
    ? fs.existsSync(dbPath())
      ? new Database(dbPath(), { readonly: true })
      : null
    : db();
  const s = new Transport();
  const stats = { server, bytes: 0, pending: 0, downloads: 0, deletions: 0 };
  try {
    const jobs = pending(d, server);
    for (const j of jobs) {
      if (j.error && j.failedStage === "download") stats.downloads++;
      if (j.error && j.failedStage === "cleanup") stats.deletions++;
      if (j.delivered)
        for (const r of j.files)
          if (!r.deleted) {
            stats.pending++;
            if (!dry && !j.error) stats.bytes += r.size;
          }
      if (!dry && j.due <= Date.now()) {
        try {
          if (j.state === "download") await resumeDownload(j.id);
          if (j.state === "delivery")
            await deliver(j.id, () => client.channels.fetch(j.channel));
        } catch {
          log(j, "retry_pending");
        }
      }
    }
    check(cfg.host && cfg.username, "unconfigured");
    await fetcher.connect(s, cfg);
    try {
      const usage = await disk(s, cfg.hltvDir || ".");
      check(
        Number.isFinite(usage.percent) && Number.isFinite(usage.available),
        "invalid_disk",
      );
      Object.assign(stats, usage);
      if (!dry)
        await alert(server, stats, async (content) =>
          (await client.channels.fetch(env.HEALTH_CHANNEL_ID)).send({
            content,
            allowedMentions: { parse: [] },
          }),
        );
    } catch {
      log(stats, "disk_or_alert_unavailable");
    }
    check(cfg.hltvDir, "no_recording_directory");
    if (dry) {
      const known = new Set(
        jobs.flatMap((j) => j.files?.map((r) => r.name) || []),
      );
      const files = (await s.list(cfg.hltvDir)).filter((f) =>
        /\.dem$/i.test(f.name),
      );
      stats.remote = files.length;
      stats.remoteBytes = files.reduce((total, file) => total + file.size, 0);
      if (legacy.inventory) {
        legacy.inventory.set(
          server,
          files.filter((f) => !known.has(f.name) && f.type === "-"),
        );
      }
      const hints = legacy.hints || [];
      for (const hint of hints) {
        try {
          check(
            hints.filter(
              (h) => h.matchId === hint.matchId || h.message === hint.message,
            ).length === 1,
            "ambiguous_hint",
          );
          const j = await history(server, cfg, files, hint, legacy.readMessage);
          check(
            !j.files.some((r) => known.has(r.name)) &&
              !d?.prepare("SELECT 1 FROM jobs WHERE id=?").get(j.id),
            "already_tracked",
          );
          const bytes = await reconcile(s, cfg, j, true);
          if (legacy.queue) queueHistorical(j);
          for (const r of j.files) known.add(r.name);
          stats.bytes += bytes;
          stats.pending += j.files.length;
          log(j, legacy.queue ? "queued" : "historical_verified", { bytes });
        } catch (e) {
          log({ server, matchId: hint.matchId }, "preserved", {
            reason: e.reason || "history_failed",
          });
        }
      }
      for (const f of files)
        if (!legacy.inventory && !known.has(f.name))
          log(stats, "no_receipt", { file: f.name });
    }
    for (const j of jobs) {
      if (j.state !== "cleanup") continue;
      try {
        if (dry) stats.bytes += await reconcile(s, cfg, j, true);
        else if (env.HLTV_CLEANUP_PAUSED !== "true" && j.due <= Date.now())
          await locked(j.id, "cleanup", (job) => reconcile(s, cfg, job));
      } catch (e) {
        log(j, "preserved", { reason: e.reason || "cleanup_failed" });
      }
    }
    log(stats, dry ? "dry_run" : "health", stats);
  } catch (e) {
    stats.bytes = null;
    log(stats, e.reason || "unavailable", stats);
  } finally {
    if (dry) d?.close();
    else latest.set(server, stats);
    await s.end().catch(() => {});
  }
  return stats;
}
const servers = () => Object.keys(require("../config/rcon"));
function start(client) {
  for (const server of servers()) {
    const run = async () => {
      try {
        await sweep(server, client);
      } catch {
        log({ server }, "worker_error");
      }
      setTimeout(run, 300000).unref();
    };
    run();
  }
}
module.exports = {
  historicalPass,
  verifyHistory,
  health: () => [...latest.values()],
  sourcePath,
  start,
  collect,
  deliver,
  select,
  destination,
  verify,
  downloaded,
  packed,
  ready,
  safeName,
  hashFile,
  sweep,
  alert,
  servers,
  close: () => connection?.close(),
};
if (require.main === module) {
  require("dotenv").config();
  runCli(process.argv[2], process.argv[3], process.argv[4]).catch((e) => {
    console.error(e.reason || "reconciliation_failed");
    process.exitCode = 1;
  });
}

// A historical message ID is only a lookup hint. Recreate the original archive
// in memory and require byte equality with the bot's actual Discord attachment.
async function attachmentHash(attachment) {
  const url = new URL(attachment.url);
  check(url.origin === "https://cdn.discordapp.com", "invalid_cdn");
  const response = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(60000),
  });
  check(
    response.ok &&
      Number(response.headers.get("content-length")) === attachment.size,
    "cdn_unavailable",
  );
  return hash(response.body);
}
async function history(server, cfg, listing, hint, readMessage) {
  const { matchId, message } = hint;
  check(
    validId(message) &&
      validId(env.LOGS_CHANNEL_ID) &&
      typeof matchId === "string",
    "invalid_hint",
  );
  const msg = await readMessage(message);
  const [attachment] = msg.attachments;
  check(
    msg.id === message &&
      msg.channel_id === env.LOGS_CHANNEL_ID &&
      msg.attachments.length === 1 &&
      attachment.size > 0 &&
      attachment.size <= 50 * 1024 * 1024 &&
      /^hltv_.*\.zip$/i.test(attachment.filename),
    "missing_attachment",
  );
  const url = new URL(attachment.url);
  check(
    url.origin === "https://cdn.discordapp.com" &&
      url.pathname.startsWith("/attachments/" + msg.channel_id + "/"),
    "invalid_cdn",
  );
  const registry = new Database(env.HLTV_REGISTRY_DB, {
    readonly: true,
    fileMustExist: true,
  });
  let rows;
  try {
    rows = registry
      .prepare(
        "SELECT * FROM hltv_demos WHERE server=? AND match_id=? AND file_status='available'",
      )
      .all(server, matchId);
  } finally {
    registry.close();
  }
  const root = fs.realpathSync(env.HLTV_STORAGE_ROOT);
  check(
    rows.length > 0 &&
      rows.length <= 2 &&
      new Set(rows.map((r) => r.filename)).size === rows.length,
    "ambiguous_registry",
  );
  const files = [];
  for (const row of rows) {
    safeName(row.filename);
    const remote = listing.find((f) => f.name === row.filename);
    const local = path.resolve(root, row.storage_key);
    check(
      remote &&
        remote.size === row.size_bytes &&
        local.startsWith(root + path.sep) &&
        fs.realpathSync(local) === local &&
        (await hashFile(local)) === row.sha256,
      "historical_mismatch",
    );
    files.push({
      name: row.filename,
      remote: cfg.hltvDir + "/" + row.filename,
      local,
      size: row.size_bytes,
      modifyTime: remote.modifyTime,
      sha: row.sha256,
      downloaded: fs.statSync(local).mtimeMs,
    });
  }
  const expected = await attachmentHash(attachment);
  async function archiveHash(order) {
    const archive = require("archiver")("zip", { zlib: { level: 9 } });
    archive.on("warning", (err) => archive.destroy(err));
    const result = hash(archive);
    for (const r of order) archive.file(r.local, { name: r.name });
    await Promise.all([archive.finalize(), result]);
    return result;
  }
  check(
    (await archiveHash(files)) === expected ||
      (files.length === 2 &&
        (await archiveHash([...files].reverse())) === expected),
    "archive_mismatch",
  );
  return {
    id: digest(JSON.stringify([server, matchId])),
    server,
    matchId,
    root,
    files,
    channel: msg.channel_id,
    message,
    delivered: Date.parse(msg.timestamp),
    zipSha: expected,
    origin: endpoint(cfg),
    mapName: rows[0].map,
    state: "cleanup",
    due: 0,
    retries: 0,
  };
}
function queueHistorical(j) {
  const d = db();
  d.transaction(() => {
    d.prepare("INSERT INTO jobs VALUES(?,?,?,0,NULL,0,?)").run(
      j.id,
      j.server,
      j.state,
      JSON.stringify(j),
    );
    for (const r of j.files)
      d.prepare("INSERT INTO sources VALUES(?,?)").run(
        digest(JSON.stringify([j.origin, r.name, r.modifyTime])),
        j.id,
      );
  })();
}
async function verifyHistory(
  stats,
  files,
  history,
  Transport = require("ssh2-sftp-client"),
) {
  const { server } = stats;
  const cfg = fetcher.getSftpConfig(server);
  const s = new Transport();
  stats.discordMatches = 0;
  stats.historyVerified = 0;
  let registry;
  try {
    if (!files.length) return;
    await fetcher.connect(s, cfg);
    if (env.HLTV_REGISTRY_DB && fs.existsSync(env.HLTV_REGISTRY_DB))
      registry = new Database(env.HLTV_REGISTRY_DB, {
        readonly: true,
        fileMustExist: true,
      });
    for (const f of files) {
      try {
        safeName(f.name);
        const candidates = history.lookup(f);
        check(candidates.length, "no_discord_candidate");
        const { p } = await sourcePath(s, cfg.hltvDir, f.name);
        const st = await s.lstat(p);
        check(
          sameStat(st, f) &&
            st.size <= 268435456 &&
            f.modifyTime > 0 &&
            Date.now() - f.modifyTime >= 60000,
          "active_or_changed",
        );
        const snap = await probeRemoteDemo(s, p, null);
        check(snap.finalized && sameStat(snap, f), "not_finalized");
        const sha = await hash(s.createReadStream(p));
        const after = await s.lstat(p);
        check(after.isFile && sameStat(after, f), "source_changed");
        const hits = candidates.filter((c) => c.sha === sha);
        check(hits.length > 0, "discord_hash_mismatch");
        check(hits.length === 1, "ambiguous_delivery");
        const [receipt] = hits;
        stats.discordMatches++;
        log(stats, "discord_verified", {
          file: f.name,
          message: receipt.message,
          sha,
        });
        check(registry && env.HLTV_STORAGE_ROOT, "registry_unavailable");
        const rows = registry
          .prepare(
            `SELECT match_id,storage_key,map FROM hltv_demos
          WHERE server=? AND filename=? AND sha256=? AND size_bytes=? AND file_status='available'`,
          )
          .all(server, f.name, sha, f.size);
        check(
          rows.length === 1,
          rows.length ? "ambiguous_registry" : "central_record_missing",
        );
        const [row] = rows;
        check(
          row.match_id &&
            (!row.map || row.map.toLowerCase() === snap.map.toLowerCase()),
          "registry_mismatch",
        );
        const root = fs.realpathSync(env.HLTV_STORAGE_ROOT);
        const local = path.resolve(root, row.storage_key);
        check(
          local.startsWith(root + path.sep) &&
            fs.realpathSync(local) === local &&
            (await hashFile(local)) === sha,
          "central_mismatch",
        );
        const job = {
          server,
          root,
          matchId: row.match_id,
          channel: env.LOGS_CHANNEL_ID,
          ...receipt,
        };
        retained(job, {
          ...f,
          local,
          sha,
          downloaded: fs.statSync(local).mtimeMs,
        });
        stats.historyVerified++;
        stats.bytes += f.size;
        log(job, "historical_verified", {
          file: f.name,
          message: receipt.message,
          bytes: f.size,
        });
      } catch (e) {
        log(stats, "preserved", {
          file: f.name,
          reason: e.reason || "verification_unavailable",
        });
      }
    }
  } catch {
    stats.bytes = null;
    log(stats, "history_unavailable");
  } finally {
    registry?.close();
    await s.end().catch(() => {});
  }
}
// Only the interactive CLI can authorize this exception. No state transitions,
// recurring schedules or Discord receipts are created by this operation.
async function historicalPass(server, plan = null) {
  const cfg = fetcher.getSftpConfig(server);
  const s = new (require("ssh2-sftp-client"))();
  const result = { server, origin: endpoint(cfg), files: [], bytes: 0 };
  const cutoff = Date.now() - 86400000;
  let ledger;
  try {
    check(cfg.host && cfg.username && cfg.hltvDir, "no_recording_directory");
    if (plan) {
      check(
        plan.server === server && plan.origin === result.origin,
        "origin_changed",
      );
      check(env.HLTV_CLEANUP_PAUSED !== "true", "cleanup_paused");
    }
    if (fs.existsSync(dbPath()))
      ledger = new Database(dbPath(), { readonly: true });
    const tracked = new Set(
      pending(ledger, server).flatMap((j) => j.files?.map((f) => f.name) || []),
    );
    await fetcher.connect(s, cfg);
    const files = plan ? plan.files : await s.list(cfg.hltvDir);
    for (const f of files) {
      if (!/\.dem$/i.test(f.name)) continue;
      try {
        safeName(f.name);
        const match = /^-\d{10}-(.+)\.dem$/i.exec(f.name);
        check(match && f.type === "-" && !tracked.has(f.name), "protected");
        check(
          f.modifyTime > 0 && f.modifyTime < cutoff && f.size <= 268435456,
          "recent_or_invalid",
        );
        const { p } = await sourcePath(s, cfg.hltvDir, f.name);
        const job = { server, mapName: match[1] };
        if (!plan) {
          const snap = await probeRemoteDemo(s, p, job.mapName);
          check(snap.finalized && sameStat(snap, f), "unfinished_or_changed");
          const sha = await hash(s.createReadStream(p));
          check(sameStat(await s.lstat(p), f), "changed");
          result.files.push({ ...f, sha });
          log(job, "preview", { file: f.name, bytes: f.size });
        } else {
          await inspect(s, cfg, job, f, f.name);
          const stage = ".cleanup-" + crypto.randomUUID();
          log(job, "staging", { file: f.name, stage });
          await s.rename(p, cfg.hltvDir + "/" + stage);
          const isolated = await inspect(s, cfg, job, f, stage);
          await s.delete(isolated, false);
          log(job, "deleted", { file: f.name, recovered: f.size });
          result.files.push(f);
        }
        result.bytes += f.size;
      } catch (e) {
        log(result, "preserved", {
          file: f.name,
          reason: e.reason || "operation_failed",
        });
      }
    }
  } catch (e) {
    log(result, e.reason || "server_unavailable");
  } finally {
    ledger?.close();
    await s.end().catch(() => {});
  }
  return result;
}

async function oneTimeCleanup() {
  check(
    process.stdin.isTTY && process.stdout.isTTY,
    "interactive_terminal_required",
  );
  const plans = await Promise.all(
    servers().map((server) => historicalPass(server)),
  );
  console.table(
    plans.map((p) => ({
      server: p.server,
      files: p.files.length,
      bytes: p.bytes,
    })),
  );
  const count = plans.reduce((n, p) => n + p.files.length, 0);
  if (!count) return;
  const answer = "DELETE " + count;
  const rl = require("node:readline/promises").createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  try {
    const response = await rl.question(
      "Copies may be lost permanently. No Discord or central copy required. Type " +
        answer +
        " to remove only the previewed demos, or Enter to cancel: ",
    );
    if (response !== answer) return;
  } finally {
    rl.close();
  }
  for (const plan of plans) {
    if (!plan.files.length) continue;
    const r = await historicalPass(plan.server, plan);
    log(r, "cleanup_summary", { deleted: r.files.length, recovered: r.bytes });
  }
}

async function runCli(mode, file, extra) {
  if (mode === "--one-time-cleanup" && !file) return oneTimeCleanup();
  check(
    ["--dry-run", "--queue-receipts"].includes(mode) &&
      (mode === "--dry-run" || file),
    "expected_dry_run_or_queue_receipts",
  );
  const automatic = file === "--discord-history";
  check(!automatic || mode === "--dry-run", "history_is_read_only");
  check(!extra || (automatic && extra === "--full-history"), "invalid_option");
  const inventory = automatic ? new Map() : null;
  const hints =
    file && !automatic ? JSON.parse(fs.readFileSync(file, "utf8")) : [];
  let readMessage;
  if (hints.length) {
    const { REST, Routes } = require("discord.js");
    const rest = new REST().setToken(env.DISCORD_TOKEN);
    const me = await rest.get(Routes.user());
    readMessage = async (id) => {
      const msg = await rest.get(
        Routes.channelMessage(env.LOGS_CHANNEL_ID, id),
      );
      check(msg.author.id === me.id && !msg.webhook_id, "wrong_author");
      return msg;
    };
  }
  const reports = await Promise.all(
    servers().map((server) =>
      sweep(server, null, true, undefined, {
        inventory,
        hints: hints.filter((h) => h.server === server),
        readMessage,
        queue: mode === "--queue-receipts",
      }),
    ),
  );
  if (automatic) {
    const { REST } = require("discord.js");
    check(
      env.DISCORD_TOKEN && validId(env.LOGS_CHANNEL_ID),
      "missing_discord_config",
    );
    const history = await require("./hltvDiscordHistory")
      .discover(
        new REST().setToken(env.DISCORD_TOKEN),
        env.LOGS_CHANNEL_ID,
        [...inventory.values()].flat(),
        safeName,
        (event, details) => log({}, event, details),
        extra === "--full-history",
      )
      .catch((e) => {
        throw Object.assign(new Error(), {
          reason:
            "discord_history_failed_" + (Number(e.status) || "check_access"),
        });
      });
    if (history.errors) process.exitCode = 2;
    await Promise.all(
      reports
        .filter((r) => inventory.has(r.server) && r.bytes != null)
        .map((r) => verifyHistory(r, inventory.get(r.server), history)),
    );
  }
  const gib = (bytes) =>
    bytes == null ? "unknown" : (bytes / 2 ** 30).toFixed(3);
  console.table(
    reports.map((r) => ({
      server: r.server,
      demos: r.remote ?? "unknown",
      ...(automatic
        ? {
            discordMatches: r.discordMatches ?? "unknown",
            historyVerified: r.historyVerified ?? "unknown",
          }
        : {}),
      demoGiB: gib(r.remoteBytes),
      verifiedReclaimableGiB: gib(r.bytes),
      freeGiB: gib(r.available),
      used: r.percent == null ? "unknown" : r.percent.toFixed(1) + "%",
    })),
  );
}
