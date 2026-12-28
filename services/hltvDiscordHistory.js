"use strict";

// Read-only discovery. Never extract to disk or hand an untrusted archive path
// to the filesystem. A filename and size are search keys, not delivery proof.
const { fromBufferPromise } = require("yauzl");
const { createHash } = require("node:crypto");
const { Routes } = require("discord.js");
const id = (value) =>
  typeof value === "string" && /^[1-9]\d{16,19}$/.test(value);
const key = (name, size) => JSON.stringify([name, size]);

async function readZip(attachment, channel, wanted, safeName) {
  const url = new URL(attachment.url);
  if (
    url.origin !== "https://cdn.discordapp.com" ||
    !url.pathname.startsWith("/attachments/" + channel + "/") ||
    !Number.isSafeInteger(attachment.size) ||
    attachment.size < 1 ||
    attachment.size > 50 * 1024 * 1024
  )
    throw Error("invalid_attachment");
  const res = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(120000),
  });
  if (!res.ok || Number(res.headers.get("content-length")) !== attachment.size)
    throw Error("attachment_unavailable");
  const buffer = Buffer.alloc(attachment.size);
  let offset = 0;
  for await (const chunk of res.body) {
    if (offset + chunk.length > buffer.length)
      throw Error("attachment_oversize");
    buffer.set(chunk, offset);
    offset += chunk.length;
  }
  if (offset !== buffer.length) throw Error("short_attachment");
  const zip = await fromBufferPromise(buffer, { strictFileNames: true });
  const names = new Set(),
    results = [];
  try {
    if (zip.entryCount < 1 || zip.entryCount > 2)
      throw Error("unexpected_archive");
    for await (const entry of zip.eachEntry()) {
      const name = entry.fileName;
      safeName(name);
      if (
        names.has(name) ||
        entry.isEncrypted() ||
        entry.uncompressedSize > 268435456
      )
        throw Error("invalid_entry");
      names.add(name);
      const index = key(name, entry.uncompressedSize);
      if (!wanted.has(index)) continue;
      let bytes = 0;
      const digest = createHash("sha256");
      for await (const chunk of await zip.openReadStreamPromise(entry)) {
        bytes += chunk.length;
        if (bytes > entry.uncompressedSize) throw Error("oversize_entry");
        digest.update(chunk);
      }
      if (bytes !== entry.uncompressedSize) throw Error("short_entry");
      results.push({ index, sha: digest.digest("hex") });
    }
    return results;
  } finally {
    zip.close();
  }
}

async function discover(rest, channel, files, safeName, log, full = false) {
  if (!id(channel)) throw Error("invalid_channel");
  const me = await rest.get(Routes.user());
  if (!id(me.id)) throw Error("invalid_bot");
  const wanted = new Map(files.map((f) => [key(f.name, f.size), []]));
  // Include two extra days for recorder clock drift. Missing timestamps
  // disable the cutoff. --full-history also covers restored remote files.
  const oldest = Math.min(
    Date.now(),
    ...files.map((f) => Number(f.modifyTime) || 0),
  );
  const since = full ? 0 : Math.max(0, oldest - 2 * 86400000);
  let before,
    messages = 0,
    archives = 0,
    errors = 0;
  const seen = new Set();
  while (wanted.size) {
    const query = new URLSearchParams({ limit: "100" });
    if (before) query.set("before", before);
    const page = await rest.get(Routes.channelMessages(channel), { query });
    if (!Array.isArray(page)) throw Error("invalid_history");
    if (!page.length) break;
    let oldestPage = Infinity;
    for (const msg of page) {
      if (!id(msg.id) || msg.channel_id !== channel)
        throw Error("invalid_message");
      const time = Date.parse(msg.timestamp);
      if (!Number.isFinite(time)) throw Error("invalid_timestamp");
      oldestPage = Math.min(oldestPage, time);
      if (time < since || seen.has(msg.id)) continue;
      seen.add(msg.id);
      messages++;
      if (
        msg.author?.id !== me.id ||
        msg.webhook_id ||
        msg.attachments?.length !== 1
      )
        continue;
      const [attachment] = msg.attachments;
      if (!/^hltv_.+\.zip$/i.test(attachment.filename)) continue;
      try {
        const hits = await readZip(attachment, channel, wanted, safeName);
        archives++;
        for (const hit of hits)
          wanted
            .get(hit.index)
            .push({ message: msg.id, delivered: time, sha: hit.sha });
      } catch {
        errors++;
        log("archive_unreadable", { message: msg.id });
      }
    }
    log("discord_progress", { messages, archives, errors });
    if (oldestPage < since || page.length < 100) break;
    const next = page.reduce(
      (a, m) => (BigInt(m.id) < BigInt(a) ? m.id : a),
      page[0].id,
    );
    if (before && BigInt(next) >= BigInt(before))
      throw Error("pagination_stalled");
    before = next;
  }
  log("discord_complete", { messages, archives, errors, since });
  return { errors, lookup: (f) => wanted.get(key(f.name, f.size)) || [] };
}
module.exports = { discover };
