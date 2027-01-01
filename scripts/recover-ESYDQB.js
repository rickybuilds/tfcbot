"use strict";

// Run from the production bot directory. Never select the latest same-map log.
const config = require("../config");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { REST, Routes } = require("discord.js");
const { sftpConnect, uploadToHampalyzer, uploadToTFCStats } = require("../services/hldsTransfer");
const { uploadToNoNameParser } = require("../services/noNameParser");
const { parseOneVOneLogLine } = require("../oneVOne/logParser");
const { createCompletionHandler } = require("../oneVOne/completion");

const id = "ESYDQB";
const filename = "L1231008.log";
const cached = path.join("tmp", "hlds-logs", "central-" + id, filename);

function verify(text, row) {
  const events = text.split(/\r?\n/).filter(line =>
    /^L 12\/31\/2026 - 19:50:58: \[TFCBOT\] 1V1_MATCH_END /.test(line)).map(parseOneVOneLogLine);
  assert.equal(events.length, 1, "Expected the Dec 31 match end");
  const evt = events[0];
  assert.equal(evt.type, "one_v_one_match_end");
  assert.equal(evt.server, "central");
  assert.equal(evt.server, row.server_key);
  assert.equal(evt.map, row.map_name);
  assert.equal(evt.map, "ass_dm2");
  assert.deepEqual([evt.winner_score, evt.loser_score, evt.duration], [50, 49, 562]);
  assert.deepEqual([evt.winner, evt.loser].sort(),
    [row.player1_steam_id, row.player2_steam_id].map(s => s.toUpperCase()).sort());
  return evt;
}

async function recover(db, rest, channel, apply = false, local = cached) {
  const row = db.prepare(`SELECT d.*, m.map_name FROM one_v_one_matches d
    JOIN matches m USING(match_id) WHERE d.match_id=? AND m.match_type='1v1'`).get(id);
  assert.ok(row, "Missing ESYDQB reservation");
  assert.ok(["cancelled", "processing_failed", "completed"].includes(row.status), "Unexpected duel state: " + row.status);
  const route = Routes.channelMessages(channel);
  const me = await rest.get(Routes.user());
  let before;
  for (;;) {
    const query = new URLSearchParams({ limit: "100" });
    if (before) query.set("before", before);
    const messages = await rest.get(route, { query });
    const sent = messages.find(m => m.author.id === me.id && m.embeds.some(e => e.title?.endsWith("ID: " + id)));
    if (sent) return console.log("Already posted:", sent.id);
    if (messages.length < 100 || Date.parse(messages.at(-1).timestamp) < row.reserved_at) break;
    before = messages.at(-1).id;
  }

  let log = fs.existsSync(local) ? fs.readFileSync(local) : null;
  if (!log?.includes("[TFCBOT] 1V1_MATCH_END ")) {
    const sftp = await sftpConnect("central");
    try {
      const base = process.env.HL_REMOTE_LOG_DIR_CENTRAL || process.env.HL_REMOTE_LOG_DIR || "/root/steamcmd/tfc/tfc/logs";
      log = await sftp.get(base + "/" + filename);
    } finally { await sftp.end(); }
  }
  const evt = verify(log.toString("latin1"), row);
  console.log(id, row.status, evt.map, "50-49 verified");
  if (!apply) return console.log("Dry run. Use --apply to upload and post.");
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "duel-"));
  const copy = path.join(dir, filename);
  fs.writeFileSync(copy, log, { mode: 0o600 });
  try {
    const options = { paths: [copy], matchId: id, map: evt.map };
    const [upload, tfcstats, noname] = await Promise.all(
      [uploadToHampalyzer, uploadToTFCStats, uploadToNoNameParser].map(async fn => {
        try { return await fn(options); } catch (err) { return { ok: false, text: err.message }; }
      }));
    for (const [name, result] of Object.entries({ upload, tfcstats, noname })) {
      console.log(name, result.ok, result.status, result.url);
    }
    assert.ok(upload.url || tfcstats.url || noname.ok, "No successful uploads. No Discord post made.");
    const send = async ({ embeds }) => {
      const msg = await rest.post(route, { body: {
        embeds: embeds.map(e => e.toJSON()), allowed_mentions: { parse: [] },
        nonce: "recover-" + id, enforce_nonce: true,
      } });
      const posted = await rest.get(Routes.channelMessage(channel, msg.id));
      assert.ok(posted.embeds.some(e => e.title?.endsWith("ID: " + id)));
      console.log("Verified Discord message", msg.id);
    };
    const complete = createCompletionHandler({
      client: { channels: { fetch: async () => ({ send }) } }, logsChannelId: channel,
      matchesStore: { db }, transfer: async () => ({ upload, tfcstats, noname }),
    });
    await complete(evt, { reservation: {
      id, serverKey: row.server_key,
      playerDiscordIds: [row.challenger_discord_id, row.challenged_discord_id],
      playerSteamIds: [row.player1_steam_id, row.player2_steam_id],
    } });
  } finally {
    fs.unlinkSync(copy);
    fs.rmdirSync(dir);
  }
}

if (require.main === module) {
  const Database = require("better-sqlite3");
  const db = new Database(process.env.DB_PATH || process.env.ELO_DB || "elo.db", { fileMustExist: true });
  assert.ok(config.DISCORD_TOKEN && config.channels.logs, "Missing bot token or logs channel");
  recover(db, new REST().setToken(config.DISCORD_TOKEN), config.channels.logs, process.argv.includes("--apply"))
    .catch(error => { console.error(error.message); process.exitCode = 1; })
    .finally(() => db.close());
}
module.exports = { verify, recover };
