"use strict";
// The preview path can only reply in the configured private channel.
// Nothing starts without explicit configuration. No delivery on bot startup.
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  PermissionFlagsBits,
} = require("discord.js");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { randomUUID } = require("node:crypto");
const http = require("node:http");
const fs = require("node:fs");
const env = process.env;
const owner = "255834576742645761";
const guild = env.WRAPPED_GUILD_ID;
const room = env.WRAPPED_REVIEW_CHANNEL;
const testers = new Set([owner, "1096314509565640724"]); // Ricky and Ghosty
const base = "https://nonamepickup.servehalflife.com";
const path = "/srv/noname-2026/private/";
const configured = !!(
  guild &&
  room &&
  ["review", "collect", "live"].includes(env.SEASON26_MODE)
);
const reviewOnly = env.SEASON26_MODE === "review";
const live = configured && env.SEASON26_MODE === "live";
const closed = () => Date.now() >= Date.parse("2027-01-01T00:00:00-05:00");
const safe = { allowedMentions: { parse: [] } };
const support = "https://ko-fi.com/nonamepickups";
const url = (id, preview = false) =>
  base +
  (preview ? "/v3" : "") +
  "/wrapped.html?year=2026&id=" +
  id +
  (id === "community" ? "" : "&journey=1");
const link = (label, href) =>
  new ButtonBuilder().setLabel(label).setStyle(ButtonStyle.Link).setURL(href);
const action = (label, id, style = ButtonStyle.Secondary) =>
  new ButtonBuilder()
    .setLabel(label)
    .setStyle(style)
    .setCustomId("nn26:" + id);
const row = (...buttons) => [new ActionRowBuilder().addComponents(...buttons)];
const channelPrivate = (channel) =>
  channel.id === room &&
  !channel.isThread() &&
  channel
    .permissionsFor(channel.guild.roles.everyone)
    ?.has(PermissionFlagsBits.ViewChannel) === false;
const previewer = (m, id) =>
  m.guildId === guild && testers.has(id) && channelPrivate(m.channel);
const pending = new Map();
let db,
  busy = false,
  sending = false,
  timer;
function store() {
  if (db) return db;
  const Database = require("better-sqlite3");
  const dir = "/var/lib/noname-season26";
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const sql = new Database(dir + "/delivery.db");
  sql.pragma("journal_mode = WAL");
  sql.exec(`
    CREATE TABLE IF NOT EXISTS recipients (
      id TEXT PRIMARY KEY, consent INTEGER NOT NULL, status TEXT DEFAULT 'waiting',
      attempts INTEGER DEFAULT 0, stamp INTEGER, reason TEXT);
    CREATE TABLE IF NOT EXISTS campaign (
      id INTEGER PRIMARY KEY CHECK(id=1), status TEXT, announcement TEXT, revision TEXT);
    INSERT OR IGNORE INTO campaign VALUES(1,'private',NULL,NULL);`);
  db = sql;
  return sql;
}
const campaign = () => store().prepare("SELECT * FROM campaign").get();
const setPhase = (status) =>
  store().prepare("UPDATE campaign SET status=?").run(status);
const ready = () => JSON.parse(fs.readFileSync(path + "ready.json", "utf8"));
function active() {
  if (!live || !closed()) return false;
  try {
    return (
      fs.readFileSync(path + "active", "utf8") === ready().digest &&
      ["paused", "sending", "complete"].includes(campaign().status)
    );
  } catch {
    return false;
  }
}
function consent(id, on) {
  store()
    .prepare(
      `INSERT INTO recipients (id,consent,stamp) VALUES(?,?,?)
    ON CONFLICT(id) DO UPDATE SET consent=excluded.consent,stamp=excluded.stamp`,
    )
    .run(id, +on, Date.now());
  return on
    ? "You opted in to one 2026 Wrapped DM. Use !wrapped off to cancel."
    : "Your 2026 Wrapped DM is turned off.";
}
function counts() {
  return (
    store()
      .prepare(
        "SELECT status,count(*) n FROM recipients WHERE consent=1 GROUP BY status",
      )
      .all()
      .map((r) => r.status + " " + r.n)
      .join(", ") || "No subscriptions"
  );
}
async function publicRead(id) {
  const res = await fetch(base + "/api/wrapped/2026/" + id + ".json", {
    signal: AbortSignal.timeout(12000),
    redirect: "error",
  });
  if (!res.ok) throw Error(res.status === 404 ? "absent" : "archive");
  return (await res.json()).data;
}
function reviewRead(file) {
  return new Promise((resolve, reject) => {
    const req = http.get(
      { socketPath: "/run/noname-wrapped/api.sock", path: "/" + file },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (s) => {
          text += s;
        });
        res.on("error", reject);
        res.on("end", () => {
          try {
            if (res.statusCode !== 200) throw Error("review");
            resolve(JSON.parse(text));
          } catch (error) {
            reject(error);
          }
        });
      },
    );
    req.on("error", reject);
    req.setTimeout(10000, () => req.destroy(Error("timeout")));
  });
}
function personal(id, p, preview) {
  const { games, wins = 0, losses = 0, ties = 0, seconds = 0 } = p.stats;
  if (!games || wins + losses + ties !== games || +p.period.year !== 2026)
    throw Error("record");
  const name = String(p.name)
    .replace(/[*_~\x60@<>|\r\n]/g, "")
    .slice(0, 64);
  return {
    ...safe,
    content:
      (preview ? "**REHEARSAL · DM preview only**\n" : "") +
      "**" +
      name +
      ", your 2026 Wrapped is here!**\n\n" +
      "You played the pickups. You captured the flags. You blamed the bot. We kept the receipts.\n\n" +
      "**" +
      games +
      " " +
      (games === 1 ? "pickup" : "pickups") +
      "** · " +
      wins +
      " W / " +
      losses +
      " L / " +
      ties +
      " T" +
      (seconds ? " · " + (seconds / 3600).toFixed(1) + " hours logged" : "") +
      (p.social?.mapsgames?.[0]
        ? "\nMost played map · " +
          String(p.social.mapsgames[0]).replace(/[^a-zA-Z0-9_.-]/g, "")
        : "") +
      "\n\nThanks for making NoName what it is. See you in the flag room in 2027. ❤️",
    components: row(link("Watch my Wrapped", url(id, preview))),
  };
}
function announcement(preview) {
  return {
    ...safe,
    content:
      (preview ? "**REHEARSAL · announcement preview**\n" : "") +
      "**NoName Wrapped 2026 is here.**\nWe said we were keeping track. Here are the receipts.\n" +
      "Relive the records, rivalries and late nights on the new site. Use `!wrapped` for your own recap. Thanks for another year of pickups. ❤️",
    components: row(link("Watch the server’s year", url("community", preview))),
  };
}
async function rehearse(id) {
  const [status, recap] = await Promise.all([
    reviewRead("status"),
    reviewRead("2026/" + id + ".json"),
  ]);
  const period = status.periods.find((p) => +p.year === 2026);
  const demo = personal(id, recap.data, true);
  return {
    ...safe,
    content:
      demo.content +
      "\n\n" +
      announcement(true).content +
      "\n\nPrivate feed · " +
      period.games +
      " games · last " +
      period.lastMatchId +
      " · " +
      (period.missingPlayerStats?.length ?? "unknown") +
      " missing player stats." +
      "\nDelivery disabled. No DMs or public posts.",
    components: [...demo.components, ...announcement(true).components],
  };
}

// Mark each request before contacting Discord. Ambiguous failures stay held for review.
async function deliver(client) {
  if (sending || !active() || campaign().status !== "sending") return;
  sending = true;
  try {
    const recipient = store()
      .prepare(
        "SELECT id FROM recipients WHERE consent=1 AND status='queued' ORDER BY stamp LIMIT 1",
      )
      .get();
    if (!recipient) {
      setPhase("complete");
      return;
    }
    const id = recipient.id;
    let payload, member;
    try {
      member = await client.guilds.cache
        .get(guild)
        .members.fetch({ user: id, force: true });
      if (member.user.bot) throw Error("bot");
      payload = personal(id, await publicRead(id), false);
    } catch (error) {
      if (
        error.code !== 10007 &&
        !["absent", "record", "bot"].includes(error.message)
      ) {
        // A network outage should not silently discard every queued player.
        if (campaign().status === "sending") setPhase("paused");
        return;
      }
      store()
        .prepare("UPDATE recipients SET status='unavailable' WHERE id=?")
        .run(id);
      return;
    }
    if (
      !active() ||
      campaign().status !== "sending" ||
      !store()
        .prepare(
          "UPDATE recipients SET status='inflight',attempts=attempts+1 WHERE id=? AND consent=1 AND status='queued'",
        )
        .run(id).changes
    )
      return;
    let result = "sent",
      reason = null;
    try {
      await member.send(payload);
    } catch (e) {
      result = e.code === 50007 ? "closed" : "held";
      reason = String(e.code || "unknown");
    }
    store()
      .prepare("UPDATE recipients SET status=?,reason=? WHERE id=?")
      .run(result, reason, id);
  } finally {
    sending = false;
    if (campaign().status === "sending")
      timer = setTimeout(
        () => deliver(client).catch(() => setPhase("paused")),
        5000,
      );
  }
}
async function control(op) {
  if (!live || !closed() || !["activate", "rollback", "check"].includes(op))
    throw Error("Disabled");
  await promisify(execFile)(
    "/usr/bin/systemctl",
    ["start", "noname-season@" + op + ".service"],
    { timeout: 620000 },
  );
}
async function announcementChannel(client) {
  const channel = await client.channels.fetch(env.WRAPPED_UPDATES_CHANNEL);
  if (
    !channel ||
    channel.id === room ||
    channel.guildId !== guild ||
    !channel.isTextBased() ||
    !channel
      .permissionsFor(channel.guild.members.me)
      ?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages])
  )
    throw Error("Announcement channel unavailable");
  return channel;
}
async function launch(client, digest) {
  if (
    !live ||
    !closed() ||
    !digest ||
    ready().digest !== digest ||
    !["private", "rolledback"].includes(campaign().status)
  )
    throw Error("Not ready");
  const channel = await announcementChannel(client);
  setPhase("deploying");
  try {
    await control("activate");
    if (
      fs.readFileSync(path + "active", "utf8") !== digest ||
      (await publicRead("community")).stats.games !== ready().games
    )
      throw Error("Archive mismatch");
  } catch (err) {
    if (fs.existsSync(path + "active")) {
      setPhase("attention");
      await control("rollback");
      setPhase("rolledback");
    } else setPhase("private");
    throw err;
  }
  store().transaction(() => {
    store()
      .prepare("UPDATE campaign SET status='paused',revision=?")
      .run(digest);
    store()
      .prepare(
        "UPDATE recipients SET status='queued' WHERE consent=1 AND status='waiting'",
      )
      .run();
  })();
  if (!campaign().announcement) {
    store().prepare("UPDATE campaign SET announcement='pending'").run();
    const post = await channel.send(announcement(false));
    store().prepare("UPDATE campaign SET announcement=?").run(post.id);
  }
  if (campaign().announcement === "pending")
    throw Error("Check announcement manually");
  setPhase("sending");
  void deliver(client).catch(() => setPhase("paused"));
}
async function panel(client, op) {
  if (busy) return { content: "Operation already running." };
  if (op === "status")
    return {
      content:
        "2026 · " +
        campaign().status +
        " · " +
        counts() +
        " · announcement " +
        (campaign().announcement || "none") +
        " · " +
        (active() ? "public" : "private or unverified"),
    };
  if (!live || !closed())
    return { content: "Live controls disabled. Use !release2026 preview." };
  if (op === "pause") {
    if (campaign().status === "sending") setPhase("paused");
    clearTimeout(timer);
    return { content: "Delivery · " + campaign().status + " · " + counts() };
  }
  if (!["launch", "rollback", "resume"].includes(op))
    return { content: "Use preview, status, pause, resume or rollback." };
  let detail = "";
  if (op === "launch") {
    await announcementChannel(client);
    await control("check");
    const report = ready();
    if (fs.readFileSync(path + "approve", "utf8").trim() !== report.digest)
      throw Error("No approval");
    detail =
      "\nVerified backup, build and archive " +
      report.revision.slice(0, 10) +
      " · " +
      report.games +
      " games · " +
      report.players +
      " players · " +
      report.missing.length +
      " missing stats.\nSwitch the main website, announce in <#" +
      env.WRAPPED_UPDATES_CHANNEL +
      "> and send opted-in DMs.";
  }
  if (
    op === "resume" &&
    (!active() || !/^\d+$/.test(campaign().announcement || ""))
  )
    throw Error("Review campaign");
  if (
    op === "rollback" &&
    !fs.existsSync(path + "active") &&
    !["attention", "deploying"].includes(campaign().status)
  )
    throw Error("No release");
  pending.clear();
  const token = randomUUID();
  pending.set(token, {
    op,
    expires: Date.now() + 90000,
    digest: op === "launch" ? ready().digest : null,
  });
  return {
    content:
      "**Confirm " +
      op +
      "?** " +
      counts() +
      detail +
      "\nExpires in 90 seconds.",
    components: row(
      action("Confirm " + op, "confirm:" + token, ButtonStyle.Danger),
      action("Cancel", "cancel:" + token),
    ),
  };
}

// Separate from real campaign state and controls. These buttons only edit their own preview.
function simulation(id, phase = "ready") {
  const button = (label, step) => action(label, "demo:" + id + ":" + step);
  const buttons = {
    ready: [
      button("Rehearse launch", "confirm"),
      button("Cancel", "cancelled"),
    ],
    confirm: [
      button("Confirm simulation", "sending"),
      button("Cancel", "cancelled"),
    ],
    sending: [
      button("Pause", "paused"),
      button("Finish", "complete"),
      button("Roll back", "rolledback"),
    ],
    paused: [button("Resume", "sending"), button("Roll back", "rolledback")],
    complete: [button("Roll back", "rolledback")],
    rolledback: [button("Start over", "ready")],
    cancelled: [button("Start over", "ready")],
  };
  const labels = {
    ready: "Preview the public switch and two example deliveries.",
    confirm:
      "Review the announcement and your personal message above. Continue?",
    sending:
      "Simulated homepage switch and health checks passed. Announcement previewed. Sample queue 1/2.",
    paused: "Sample queue paused at 1/2.",
    complete:
      "Sample results · one delivered, one closed inbox. No duplicate sends.",
    rolledback:
      "Simulated return to the original homepage. Sample queue stopped.",
    cancelled: "Simulation cancelled.",
  };
  return {
    ...safe,
    content:
      "**Private rehearsal · " +
      phase +
      "**\n" +
      labels[phase] +
      "\nNo website changes, public messages or DMs.",
    components: row(...buttons[phase]),
  };
}
function register(reg, client) {
  if (!configured) return;
  // Reviewers can never queue delivery from a rehearsal button.
  reg.set("release2026", async (m, args) => {
    if (!previewer(m, m.author.id)) return;
    const op = (args[0] || "launch").toLowerCase();
    const admin = m.author.id === owner;
    try {
      if (op === "demo") return await m.reply(simulation(m.author.id));
      if (op === "invite")
        return await m.reply({
          ...safe,
          content:
            "Preview only · Get one personal Wrapped DM when the season is released.",
          components: row(
            action("Notify me", "notify"),
            action("Opt out", "off"),
          ),
        });
      if (
        op === "preview" ||
        (op === "launch" && (!admin || !live || !closed()))
      ) {
        await m.reply(await rehearse(m.author.id));
        return await m.reply(simulation(m.author.id));
      }
      if (!admin) return;
      return await m.reply({ ...safe, ...(await panel(client, op)) });
    } catch {
      return m.reply(
        "Check the review socket, candidate, channel permissions and service logs. Use !release2026 status before retrying.",
      );
    }
  });
  reg.set("wrapped", async (m, args) => {
    if (m.guildId !== guild || (reviewOnly && !previewer(m, m.author.id)))
      return;
    const op = (args[0] || "").toLowerCase();
    if (op === "off" || op === "notify") {
      if (reviewOnly || m.channelId === room)
        return m.reply("Rehearsal only · " + op + ". No subscription saved.");
      if (op === "notify" && campaign().status !== "private")
        return m.reply("Registration closed. Use !wrapped for your recap.");
      return m.reply(consent(m.author.id, op === "notify"));
    }
    const preview = previewer(m, m.author.id) && !active();
    if (!preview && !active())
      return m.reply({
        ...safe,
        content: "Wrapped is coming soon. Get one personal DM at launch.",
        components: row(
          action("Notify me", "notify"),
          action("Opt out", "off"),
        ),
      });
    const id = op === "community" ? "community" : m.author.id;
    return m.reply({
      ...safe,
      content: preview ? "Private rehearsal" : "NoName Wrapped 2026",
      components: row(link("Play Wrapped", url(id, preview))),
    });
  });
  reg.set("donate", (m) => {
    if (m.guildId === guild && (active() || previewer(m, m.author.id)))
      return m.reply({
        ...safe,
        content: "Support NoName on Ko-fi · " + support,
      });
  });
  client.on("interactionCreate", async (i) => {
    if (
      !i.isButton() ||
      !i.customId.startsWith("nn26:") ||
      i.guildId !== guild ||
      i.message.author.id !== client.user.id
    )
      return;
    const [, op, token] = i.customId.split(":");
    try {
      if (op === "demo") {
        if (!previewer(i, i.user.id) || token !== i.user.id) return;
        return await i.update(simulation(token, i.customId.split(":")[3]));
      }
      if (["notify", "off"].includes(op)) {
        if ((reviewOnly || i.channelId === room) && !previewer(i, i.user.id))
          return;
        const demo = reviewOnly || i.channelId === room;
        const text = demo
          ? "Rehearsal only · " +
            (op === "notify" ? "opted in" : "opted out") +
            ". No subscription saved."
          : op === "notify" && campaign().status !== "private"
            ? "Registration closed. Use !wrapped."
            : consent(i.user.id, op === "notify");
        return await i.reply({ flags: 64, content: text });
      }
      if (!live || !closed() || i.user.id !== owner || !previewer(i, i.user.id))
        return;
      const ticket = pending.get(token);
      if (!ticket || Date.now() > ticket.expires || busy)
        return await i.reply({ flags: 64, content: "Expired or busy." });
      pending.delete(token);
      if (op === "cancel")
        return await i.update({ content: "Cancelled.", components: [] });
      if (op !== "confirm") return;
      busy = true;
      try {
        await i.update({
          content: "Running " + ticket.op + "…",
          components: [],
        });
        if (ticket.op === "launch") await launch(client, ticket.digest);
        if (ticket.op === "rollback") {
          clearTimeout(timer);
          setPhase("attention");
          await control("rollback");
          setPhase("rolledback");
        }
        if (
          ticket.op === "resume" &&
          active() &&
          campaign().status === "paused"
        ) {
          setPhase("sending");
          void deliver(client).catch(() => setPhase("paused"));
        }
        await i.editReply({
          content: "2026 · " + campaign().status + " · " + counts(),
        });
      } finally {
        busy = false;
      }
    } catch {
      const content =
        "Operation interrupted. Check !release2026 status and the server journal before retrying.";
      if (i.replied)
        await i.editReply({ content, components: [] }).catch(() => {});
      else await i.reply({ flags: 64, content }).catch(() => {});
    }
  });
  if (live && campaign().status === "sending") setPhase("paused");
}
// Terminal-only preview. Neither loads the bot entry point nor signs into Discord.
if (require.main === module) {
  const [flag, directory] = process.argv.slice(2);
  if (flag !== "--preview")
    throw Error("Use --preview [private archive directory]");
  (async () => {
    for (const id of testers) {
      const payload = directory
        ? personal(
            id,
            JSON.parse(
              fs.readFileSync(
                require("node:path").join(directory, "2026", id + ".json"),
                "utf8",
              ),
            ),
            true,
          )
        : await rehearse(id);
      console.log(payload.content, url(id, true));
    }
    if (directory) console.log(announcement(true).content);
  })().catch(() => {
    console.error("Review feed or a reviewer record was unavailable.");
    process.exitCode = 1;
  });
}
module.exports = { register, active };
