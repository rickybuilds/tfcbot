// services/hltvFetch.js
"use strict";

const SftpClient = require("ssh2-sftp-client");
const fs = require("fs");
const path = require("path");
const os = require("os");
const archiver = require("archiver");
const { createHandoff, finalizeDemo, publishHandoff } = require("./hltvHandoff");
const { finalizationConfig, waitForFinalized, verifyDownloaded, sameStat } = require("./hltvFinalization");

/* -------------------------------------------------------------------------- */
/* 🌍 Multi-server aware config                                               */
/* -------------------------------------------------------------------------- */
function getSftpConfig(serverKey = "east") {
  const registry = require("../config/rcon");
  const srv = registry[serverKey];
  const key = serverKey.toUpperCase();
  const setting = name => process.env[name + "_" + key];
  // Tracking-only entries can share a physical host, never a recording path by inference.
  const parent = srv?.trackingOnly && srv.host
    ? Object.values(registry).find(item => !item.trackingOnly && item.host === srv.host)
    : null;
  const ssh = srv?.ssh || parent?.ssh;
  return {
    host: setting("HL_SSH_HOST") || ssh?.host || (!srv?.trackingOnly && process.env.HL_SSH_HOST),
    port: Number(setting("HL_SSH_PORT") || ssh?.port || process.env.HL_SSH_PORT || 22),
    username: setting("HL_SSH_USER") || ssh?.user || process.env.HL_SSH_USER,
    password: setting("HL_SSH_PASS") || ssh?.pass || process.env.HL_SSH_PASS || process.env.HL_SSH_PASSWORD,
    keyFile: setting("HL_SSH_KEY_FILE") || process.env.HL_SSH_KEY_FILE,
    hltvDir: setting("HL_REMOTE_HLTV_DIR") || srv?.hltvDir || (!srv?.trackingOnly && process.env.HL_REMOTE_HLTV_DIR),
  };
}

function connect(sftp, cfg) {
  const { host, port, username, password, keyFile } = cfg;
  return sftp.connect({ host, port, username, password,
    privateKey: keyFile ? fs.readFileSync(keyFile) : undefined,
    readyTimeout: 20000, keepaliveInterval: 15000, keepaliveCountMax: 3 });
}

function tmpDir(prefix = "hltv") {
  return fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-`));
}

function extractMapName(filename) {
  const noExt = filename.replace(/\.dem$/i, "");
  const parts = noExt.split("-");
  return parts.length >= 2 ? parts[parts.length - 1] : noExt;
}

/* -------------------------------------------------------------------------- */
/* 🎞️ Fetch + zip recent HLTV demos                                          */
/* -------------------------------------------------------------------------- */
async function fetchAndZipRecentDemos(opts = {}) {
  const {
    lookback = 10,
    requiredCount = 2,
    mapName,
    server = "east", // 👈 NEW
  } = opts;

  const job = opts.job;
  const cfg = getSftpConfig(server);
  const finalization = finalizationConfig();
  if (!cfg.host || !cfg.username || !cfg.hltvDir) {
    throw new Error("Missing HL_* env vars (HL_SSH_HOST / USER / HL_REMOTE_HLTV_DIR)");
  }

  const sftp = new SftpClient();
  try {
    await connect(sftp, cfg);

    console.log(`[HLTV] Connected (${server})`);
    console.log(`[HLTV] Listing directory: ${cfg.hltvDir}`);

    let list = job?.files || await sftp.list(cfg.hltvDir);
    let demFiles = list
      .filter(f => /\.dem$/i.test(f.name))
      .map(f => ({
        name: f.name,
        modifyTime: f.modifyTime || 0,
        size: f.size || 0,
      }));

    // 🔹 Filter out small demos (<4MB)
    const minBytes = 4_000_000;
    demFiles = demFiles.filter(f => f.size >= minBytes);
    if (!demFiles.length) throw new Error("NO_DEMOS");

    demFiles.sort((a, b) => (b.modifyTime || 0) - (a.modifyTime || 0));
    demFiles = demFiles.slice(0, lookback);

    const mapGroups = demFiles.reduce((acc, f) => {
      const map = extractMapName(f.name).toLowerCase();
      (acc[map] ||= []).push(f);
      return acc;
    }, {});

    const prefer = mapName ? mapName.toLowerCase() : null;
    let chosenMap = prefer && mapGroups[prefer]?.length >= requiredCount
      ? prefer
      : Object.entries(mapGroups)
          .filter(([, files]) => files.length >= requiredCount)
          .sort((a, b) => b[1].length - a[1].length)[0]?.[0];

    if (!chosenMap) throw new Error("NO_DEMOS");

    if (job && prefer !== chosenMap) throw new Error("NO_DEMOS");
    const chosenFiles = mapGroups[chosenMap]
      .sort((a, b) => (b.modifyTime || 0) - (a.modifyTime || 0))
      .slice(0, requiredCount);

    // Only small header/directory ranges are read while waiting. The full demo
    // still follows the single existing download used for Discord and retention.
    const life = require("./hltvLifecycle");
    for (const file of chosenFiles) life.safeName(file.name);
    if (job) {
      life.select(job, cfg, chosenFiles);
      for (const file of chosenFiles) await life.sourcePath(sftp, cfg.hltvDir, file.name);
    }
    if (job || finalization.enabled) {
      for (const file of chosenFiles) {
        if (path.basename(file.name) !== file.name || file.name.includes("\\")) throw new Error("Unsafe remote demo filename");
        console.log(`[HLTV] Waiting for finalized recording: ${file.name}`);
        file.finalized = await waitForFinalized(sftp, `${cfg.hltvDir}/${file.name}`, chosenMap, finalization);
        file.size = file.finalized.size; file.modifyTime = file.finalized.modifyTime;
      }
    }

    let handoff = null;
    if (job?.root) handoff = {dir: job.dir, root: job.root, manifest: job.manifest};
    else if (!job?.dir) try { handoff = createHandoff(opts); } catch (error) {
      // Registry failure must never break existing Discord delivery.
      console.error("[HLTV registry] handoff unavailable:", error.message);
    }
    const workdir = job?.dir || handoff?.dir || tmpDir(`hltv-${server}`);
    if (job) life.destination(job, workdir, handoff);
    const downloaded = [];
    for (const f of chosenFiles) {
      if (path.basename(f.name) !== f.name || f.name.includes("\\")) throw new Error("Unsafe remote demo filename");
      const remotePath = `${cfg.hltvDir}/${f.name}`;
      const localPath = path.join(workdir, f.name);
      const record = job?.files.find(item => item.name === f.name);
      if (record?.downloaded) {
        if (await life.hashFile(localPath) !== record.sha) throw new Error("Central demo changed");
        downloaded.push({ remotePath, filename: f.name, localPath });
        continue;
      }
      await sftp.fastGet(remotePath, localPath + ".part");
      if (f.finalized?.finalized === true) {
        verifyDownloaded(localPath + ".part", f.finalized);
        if (!sameStat(f.finalized, await sftp.stat(remotePath))) throw new Error("HLTV_SOURCE_CHANGED_DURING_DOWNLOAD");
      }
      if (job) await life.verify(job, record, sftp, remotePath, localPath + ".part", f);
      fs.renameSync(localPath + ".part", localPath);
      try { finalizeDemo(handoff, localPath, f); }
      catch (error) {
        if (job) throw error;
        console.error("[HLTV registry] registration deferred; original retained:", error.message);
      }
      if (job) life.downloaded(job, record, localPath);
      downloaded.push({ remotePath, filename: f.name, localPath });
    }

    const zipPath = path.join(workdir, `hltv_${chosenMap}_${job?.id || Date.now()}.zip`);
    await zipFiles(downloaded.map(d => d.localPath), zipPath);
    if (job) await life.packed(job, zipPath);
    try { publishHandoff(handoff); } catch (error) {
      console.error("[HLTV registry] manifest publication deferred; original retained:", error.message);
    }

    if (job) life.ready(job);
    await sftp.end().catch(() => {});
    return { jobId: job?.id, zipPath, demos: downloaded, map: chosenMap, tmpDir: workdir, server, retained: Boolean(handoff) };
  } catch (err) {
    try { await sftp.end(); } catch {}
    throw err;
  }
}

/* -------------------------------------------------------------------------- */
/* 🗜️ Helpers                                                                 */
/* -------------------------------------------------------------------------- */
function zipFiles(files, targetZipPath) {
  return new Promise((resolve, reject) => {
    const output = fs.createWriteStream(targetZipPath);
    const archive = archiver("zip", { zlib: { level: 9 } });
    output.on("close", resolve);
    output.on("error", reject);
    archive.on("warning", reject);
    archive.on("error", reject);
    archive.pipe(output);
    files.forEach(f => archive.file(f, { name: path.basename(f) }));
    archive.finalize().catch(reject);
  });
}

function cleanupResult(result) {
  if (!result?.tmpDir) return;
  if (result.jobId) return;
  if (result.retained) {
    // Only the ZIP is transient. Raw demos/manifests belong to retention now.
    try { if (result.zipPath) fs.unlinkSync(result.zipPath); } catch {}
    return;
  }
  try { fs.rmSync(result.tmpDir, { recursive: true, force: true }); } catch {}
}

/* -------------------------------------------------------------------------- */
module.exports = { connect, zipFiles, fetchAndZipRecentDemos, cleanupResult, getSftpConfig };
