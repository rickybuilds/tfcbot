"use strict";

// REST only. Never load index.js, open a gateway session or bind the HLDS port.
const { REST, Routes, MessageFlags, escapeMarkdown } = require("discord.js");
const { actionRow } = require("../predictions/messages");
const { execFile } = require("node:child_process");
const { parseStatus, rosterPresence, normalizeSteamId } = require("../predictions/presence");
const { setTimeout: sleep } = require("node:timers/promises");
const site = "https://nonamepickup.servehalflife.com";
const noPing = { parse: [] };

function mapUrl(map) {
  return site + "/assets/images/maps/" + encodeURIComponent(map) + ".webp";
}

// Decode one still per preview, never once per roster update.
async function banner(map) {
  const { data } = await require("axios").get(mapUrl(map), {
    responseType: "arraybuffer", timeout: 5000, maxContentLength: 5000000
  });
  return crop(data);
}

function crop(data) {
  const binary = require("ffmpeg-static");
  return new Promise((resolve, reject) => {
    const child = execFile(binary && require("node:fs").existsSync(binary) ? binary : "ffmpeg",
      ["-loglevel", "error", "-threads", "1", "-f", "image2pipe", "-frame_size", String(data.length),
        "-c:v", "webp", "-i", "pipe:0", "-map", "0:v:0",
        "-vf", "scale=960:320:force_original_aspect_ratio=increase,crop=960:320",
        "-frames:v", "1", "-threads", "1", "-f", "mjpeg", "pipe:1"],
      { encoding: "buffer", timeout: 5000, windowsHide: true },
      (err, result) => err || !result.length ? reject(err || Error("Empty banner")) : resolve(result));
    child.stdin.on("error", reject);
    child.stdin.end(data);
  });
}

function readMatch(db, id) {
  const row = id
    ? db.prepare("SELECT * FROM matches WHERE match_id=?").get(id)
    : db.prepare("SELECT * FROM matches ORDER BY created_at DESC, rowid DESC LIMIT 1").get();
  if (!row) return null;
  const blue = JSON.parse(row.blue_ids).map(String);
  const red = JSON.parse(row.red_ids).map(String);
  const name = db.prepare("SELECT display_name FROM ratings WHERE player_id=?");
  const steam = db.prepare("SELECT steam_id FROM player_steam_ids WHERE discord_id=?");
  const names = {}, links = {};
  for (const pid of [...blue, ...red]) {
    names[pid] = name.get(pid)?.display_name || pid;
    links[pid] = steam.all(pid).map(r => normalizeSteamId(r.steam_id)).filter(Boolean);
  }
  const live = db.prepare("SELECT 1 FROM sqlite_master WHERE name='prediction_markets'").get()
    && db.prepare("SELECT phase FROM prediction_markets WHERE match_id=? ORDER BY revision DESC LIMIT 1")
      .get(row.match_id)?.phase === "live";
  return { id: row.match_id, map: row.map_name, server: row.server_name, live,
    active: row.status === "in_progress", blue, red, names, links };
}

function demo() {
  const players = ["Ricky", "Emilio", "Aron", "Kix", "Nova", "Ace", "Scout", "Fox"];
  return { demo: true, map: "openfire_lowgrens", server: "Chicago",
    blue: players.slice(0, 4), red: players.slice(4),
    names: Object.fromEntries(players.map(p => [p, p])) };
}

function previewBets() {
  const row = actionRow({ state: "closed", rule_version: 5,
    snapshot: { eloOdds: { blue: 54, red: 46 } } }).toJSON();
  row.components.forEach((button, i) => {
    button.disabled = true;
    button.custom_id = "invite_preview_only_" + i;
  });
  return row;
}

async function card(m, step, servers, query, preview = {}, now = Date.now()) {
  const ids = [...m.blue, ...m.red];
  let here = [], known = new Set(), label = "Match closed";
  const server = Object.entries(servers).find(([, cfg]) => cfg.name === m.server);
  if (m.demo) {
    known = new Set(ids);
    here = m.blue.flatMap((p, i) => [p, m.red[i]]).slice(0, step);
  } else if (m.active && !m.live) {
    label = "Roster unavailable";
    if (server) {
      try {
        const roster = parseStatus(await query(server[0], "status", 1));
        if (roster.mapName.toLowerCase() === m.map.toLowerCase()) {
          here = rosterPresence(ids, m.links, new Set(roster.steamIds)).here;
          known = new Set(rosterPresence(ids, m.links, new Set(Object.values(m.links).flat())).here);
        } else label = "Waiting for map";
      } catch { /* A failed status query is not evidence of missing players. */ }
    }
  }
  const ready = here.length === ids.length && ids.length > 0;
  if (known.size) label = ready ? "All connected" : "Waiting for players";
  const closed = !m.demo && !m.active;
  if (!ready) preview.deadline = null;
  else preview.deadline ??= now + (m.demo ? 20000 : 120000);
  const live = !closed && (m.demo ? ready && now >= preview.deadline : m.live);
  preview.demoFinished = m.demo && live;
  const tracking = !closed && !live;
  if (live) label = "Match underway";
  const color = closed ? 0x555963 : live ? 0x4295ff : ready ? 0x48cf95 : 0xffb64c;
  const player = id => {
    if (!id) return "";
    const mark = here.includes(id) ? "🟢" : known.has(id) ? "⚪" : "❔";
    const name = m.names[id].replace(/[\s`]+/g, " ").trim();
    return (tracking ? mark + " " : "") + (name.length > 13 ? name.slice(0, 12) + "…" : name);
  };
  const rows = ["🔵 Blue Team       🔴 Red Team"];
  for (let i = 0; i < Math.max(m.blue.length, m.red.length); i++) {
    const left = player(m.blue[i]);
    rows.push(left.padEnd(tracking && !left.startsWith("🟢") ? 18 : 19) + player(m.red[i]));
  }
  const link = (label, url, enabled) => ({ type: 2, style: 5, label, url, disabled: !enabled });
  const join = server?.[1].url;
  const count = tracking && known.size ? here.length + "/" + ids.length + " connected" : "";
  const text = content => ({ type: 10, content });
  const region = m.server.replace(/^TFC /, "").replace(/ Server$/, "");
  const title = [m.map, region, m.demo ? "Demo" : "#" + m.id].join(" • ");
  const waiting = tracking ? ids.filter(id => known.has(id) && !here.includes(id))
    .map(id => escapeMarkdown(m.names[id].replace(/[@<>\s]+/g, " ").trim().slice(0, 40))) : [];
  const names = waiting.join(", ");
  preview.reminder = null;
  if (waiting.length && here.length >= 6 && known.size === 8) {
    const lines = ["please join the server", "everyone else found the server. Your turn",
      "join the server. We’re starting to think you only exist in Discord"];
    if (!preview.nextReminder || now >= preview.nextReminder) {
      const index = preview.sent || 0;
      preview.reminder = {
        content: "**Preview reminder** · " + names + ", " + lines[index % lines.length] +
          ". " + (m.demo ? "Demo" : "Match " + m.id) + " is at " + here.length + "/8.",
        allowed_mentions: noPing, flags: MessageFlags.SuppressNotifications
      };
      preview.sent = index + 1;
      preview.nextReminder = now + (m.demo ? 4000 : 30000);
    }
  } else {
    preview.nextReminder = preview.sent = 0;
  }
  const betting = !tracking || (ready && now >= preview.deadline) ? "Closed"
    : ready ? "Closes <t:" + Math.floor(preview.deadline / 1000) + ":R>"
    : "Open · Countdown starts at 8/8";
  return {
    allowed_mentions: noPing, flags: MessageFlags.IsComponentsV2,
    components: [{ type: 17, accent_color: color, components: [
      text("### " + title),
      { type: 12, items: [{ media: { url: mapUrl(m.map) }, description: m.map }] },
      text("**" + [label, count].filter(Boolean).join("  ·  ") + "**"),
      text("```\n" + rows.join("\n") + "\n```"),
      ...(tracking ? [text("-# 🟢 Connected   ⚪ Waiting   ❔ Unknown")] : []),
      ...(names ? [text("**Waiting for** " + names)] : []),
      { type: 14, divider: true, spacing: 1 },
      text("**Predictions · " + betting + "**\n-# Simulated odds · Betting disabled"),
      previewBets(),
      { type: 1, components: [
        link("Join Game", join || site, Boolean(join)),
        link("Watch Live", site + "/live.html", true)
      ] }
    ] }]
  };
}

function parseCommand(msg, channel) {
  if (msg.author.bot || msg.webhook_id || msg.channel_id !== channel) return null;
  const cmd = /^!testinvite(?:\s+(demo|stop|[a-z0-9]{6}))?$/i.exec(msg.content.trim());
  return cmd ? (cmd[1] || "").toUpperCase() : null;
}

async function main() {
  process.chdir(require("node:path").resolve(__dirname, ".."));
  require("dotenv").config({ quiet: true });
  const { DISCORD_TOKEN, SETTINGS_CHANNEL_ID: channel } = process.env;
  if (!DISCORD_TOKEN || !/^\d{17,20}$/.test(channel)) throw Error("Missing preview configuration");
  const rest = new REST().setToken(DISCORD_TOKEN);
  const route = Routes.channelMessages(channel);
  const recent = await rest.get(route, { query: new URLSearchParams({ limit: "1" }) });
  let cursor = recent[0]?.id || "0";
  let db, current, stopping = false;
  const note = content => rest.post(route, { body: { content, allowed_mentions: noPing, flags: MessageFlags.SuppressNotifications } });
  async function clear() {
    const old = current;
    current = null;
    if (!old) return;
    for (const id of [old.message, ...old.reminders].filter(Boolean)) await rest.delete(Routes.channelMessage(channel, id)).catch(e => {
      if (e.code !== 10008) console.warn("Could not remove preview", e.code);
    });
  }
  async function refresh() {
    const p = current;
    const match = p.demo ? demo() : readMatch(db, p.id);
    if (!match) return clear();
    const body = await card(match, p.step, p.demo ? {} : require("../config/rcon"),
      p.demo ? null : require("../services/rconClient").runRawRconCommand, p);
    if (p.map !== match.map) {
      p.map = match.map;
      p.banner = await banner(p.map).catch(() => {
        console.warn("Using original map image; banner crop unavailable");
        return null;
      });
    }
    const key = JSON.stringify(body);
    if (key !== p.last) {
      const options = { body };
      if (p.banner) {
        body.components[0].components[1].items[0].media.url = "attachment://banner.jpg";
        body.attachments = [{ id: 0, filename: "banner.jpg" }];
        options.files = [{ name: "banner.jpg", data: p.banner, contentType: "image/jpeg" }];
      }
      if (p.message) await rest.patch(Routes.channelMessage(channel, p.message), options);
      else {
        body.flags |= MessageFlags.SuppressNotifications;
        p.message = (await rest.post(route, options)).id;
      }
      p.last = key;
    }
    if (p.reminder) p.reminders.push((await rest.post(route, { body: p.reminder })).id);
    p.next = Date.now() + (p.demo ? 4000 : 15000);
    if (p.demo && p.step < 8) p.step++;
    else if (p.demo ? p.demoFinished : !match.active) p.next = Infinity;
  }
  async function command(arg) {
    if (arg === "STOP") return clear();
    const simulated = arg === "DEMO";
    let match;
    if (!simulated) {
      db ??= new (require("better-sqlite3"))("elo.db", { readonly: true, fileMustExist: true });
      match = readMatch(db, arg);
      if (!match) return note("Match not found. Try `!testinvite demo`.");
    }
    await clear();
    current = { demo: simulated, step: 2, id: match?.id, reminders: [], next: 0, expires: Date.now() + 900000 };
  }
  process.on("SIGINT", () => { stopping = true; });
  process.on("SIGTERM", () => { stopping = true; });
  console.log("Invite preview listening in SETTINGS_CHANNEL_ID");
  while (!stopping) {
    try {
      const messages = await rest.get(route, { query: new URLSearchParams({ after: cursor, limit: "100" }) });
      for (const msg of messages.reverse()) {
        cursor = msg.id;
        const arg = parseCommand(msg, channel);
        if (arg !== null) await command(arg);
      }
      if (current && Date.now() >= current.expires) await clear();
      if (current && Date.now() >= current.next) await refresh();
    } catch (err) {
      console.error("Preview error", err.code || err.name);
      if (err.status === 401 || err.status === 403) throw err;
      if (current) {
        await clear();
        if (err.code !== 10008) await note("Preview unavailable. Check the preview process log.");
      }
      await sleep(4000);
    }
    await sleep(2000);
  }
  await clear();
  db?.close();
}

module.exports = { card, demo, readMatch, parseCommand, crop };
if (require.main === module) main().catch(err => {
  console.error("Invite preview stopped", err.code || err.name);
  process.exitCode = 1;
});
