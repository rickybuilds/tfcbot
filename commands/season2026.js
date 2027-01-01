"use strict";
// The preview path can only reply in the configured private channel.
// Nothing starts without explicit configuration. No delivery on bot startup.
const {
  EmbedBuilder,
  escapeMarkdown,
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
// A local signup link can enable collection only. Explicit deployment modes win.
function settings() {
  const env = process.env;
  if (env.SEASON26_MODE) return env;
  const file = (name) => fs.readFileSync(require("node:path").join(__dirname, "..", name), "utf8").trim();
  try {
    const link = file(".env.wrapped-signup");
    const room = file(".env.wrapped-review");
    const match = /^https:\/\/discord\.com\/channels\/(\d{17,20})\/(\d{17,20})\/\d{17,20}$/.exec(link);
    if (match && /^\d{17,20}$/.test(room) && room !== match[2])
      return { SEASON26_MODE: "collect", WRAPPED_REVIEW_CHANNEL: room, teaserLink: link,
        WRAPPED_GUILD_ID: match[1], WRAPPED_UPDATES_CHANNEL: match[2] };
  } catch (error) {
    if (error.code !== "ENOENT") console.warn("Could not read Wrapped signup settings.");
  }
  return env;
}
const env = settings();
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
const cutoff = Date.parse("2027-01-01T00:00:00-05:00");
const closed = () => Date.now() >= cutoff;
const registrationOpen = () => configured && !reviewOnly && !closed() && campaign().status === "private";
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
let teaserTicket;
let signupTicket;
const signupRow = () =>
  new ActionRowBuilder().addComponents(
    action("🔔 Notify me by DM at launch", "notify", ButtonStyle.Primary),
    action("Opt out", "off"),
  );

async function teaserTarget(client, permalink) {
  const match = /^https:\/\/discord\.com\/channels\/(\d{17,20})\/(\d{17,20})\/(\d{17,20})$/.exec(permalink || "");
  if (!match || match[1] !== guild || match[2] !== env.WRAPPED_UPDATES_CHANNEL ||
      match[2] === room)
    throw Error("Use Copy Message Link on the teaser in the configured updates channel.");
  if (env.SEASON26_MODE !== "collect" || !registrationOpen())
    throw Error("Signups require open registration in collect mode.");
  const channel = await announcementChannel(client);
  return channel.messages.fetch({ message: match[3], force: true });
}

async function teaser(client, permalink) {
  const post = await teaserTarget(client, permalink);
  if (post.author.id !== client.user.id || post.webhookId || !post.editable)
    throw Error("This bot cannot edit that post. Only the original bot can add buttons.");
  if (post.components.some(r => r.components?.some(c => c.customId === "nn26:notify")))
    throw Error("Notify me is already on this post.");
  if (post.components.length >= 5 || post.components.some(r => r.type !== 1))
    throw Error("This post cannot accept another standard button row.");
  return post;
}

function signupCard(preview) {
  const buttons = signupRow();
  if (preview) buttons.components.forEach(button => button.setDisabled(true));
  return {
    allowedMentions: { parse: [], repliedUser: false },
    embeds: [brand()
      .setTitle("Want your 2026 Wrapped in your DMs?")
      .setDescription(
        "You blamed the bot. The bot kept the receipts. 🧡\n\n" +
        "Played a pickup this year? Tap **Notify me** for one DM when Wrapped launches on January 1. " +
        "It’ll have your record, a highlight from your year and a link to your personal recap.",
      )
      .setFooter({ text: "Changed your mind? Tap Opt out before launch." })],
    components: [buttons],
  };
}

async function signupTarget(client, permalink) {
  const post = await teaserTarget(client, permalink);
  if (!post.channel.permissionsFor(post.guild.members.me)?.has([
    PermissionFlagsBits.EmbedLinks, PermissionFlagsBits.ReadMessageHistory,
  ])) throw Error("Allow Embed Links and Read Message History in updates.");
  return post;
}

function previousSignup() {
  const prior = store().prepare("SELECT url FROM signup_post WHERE id=1").get();
  if (!prior) return null;
  return prior.url ? "Signups already posted at <" + prior.url + ">."
    : "Publication pending or unconfirmed. Check updates before retrying.";
}

async function prepareSignup(client, m, permalink) {
  if (env.SEASON26_MODE !== "collect")
    return m.reply("Signups require collect mode.");
  const previous = previousSignup();
  if (previous) return m.reply(previous);
  let post;
  try {
    post = await signupTarget(client, permalink);
  } catch (error) {
    return m.reply(error.code ? "Check the teaser link and channel permissions." : error.message);
  }
  const token = randomUUID();
  signupTicket = { token, permalink, expires: Date.now() + 90000 };
  const preview = signupCard(true);
  return m.reply({
    ...preview,
    content: "Private preview · Publish a bot reply to <" + post.url +
      "> within 90 seconds. Signup buttons below are disabled in preview.",
    components: [...preview.components, ...row(
      action("Publish to updates", "publishSignup:" + token, ButtonStyle.Success),
      action("Cancel", "cancelSignup:" + token),
    )],
  });
}

async function publishSignup(client, i, op, token) {
  if (i.user.id !== owner || i.channelId !== room || !previewer(i, i.user.id)) return;
  const ticket = signupTicket;
  if (!ticket || ticket.token !== token || Date.now() > ticket.expires)
    return i.reply({ flags: 64, content: "Expired or already handled." });
  signupTicket = undefined;
  if (op === "cancelSignup")
    return i.update({ content: "Cancelled. Nothing posted.", components: [], embeds: [] });
  await i.update({ content: "Checking updates…", components: [], embeds: [] });
  const post = await signupTarget(client, ticket.permalink);
  const payload = signupCard(false);
  // Claim before sending. A restart or ambiguous Discord response must not duplicate the post.
  if (!registrationOpen()) return i.editReply("Registration closed.");
  if (!store().prepare("INSERT OR IGNORE INTO signup_post(id) VALUES(1)").run().changes)
    return i.editReply(previousSignup());
  let sent;
  try {
    sent = await post.reply({ ...payload, failIfNotExists: true });
  } catch (error) {
    if (error.status >= 400 && error.status < 500 && error.status !== 408) {
      store().prepare("DELETE FROM signup_post WHERE id=1 AND url IS NULL").run();
      return i.editReply("Discord rejected the reply. Check permissions and the teaser link.");
    }
    return i.editReply(previousSignup());
  }
  store().prepare("UPDATE signup_post SET url=? WHERE id=1").run(sent.url);
  return i.editReply("Signups are open at <" + sent.url + ">.");
}

async function prepareTeaser(client, m, permalink) {
  let post;
  try {
    post = await teaser(client, permalink);
  } catch (error) {
    return m.reply({ ...safe, content: error.code ? "Check the message link and Read Message History permission." : error.message });
  }
  const token = randomUUID();
  teaserTicket = { token, permalink, edited: post.editedTimestamp, expires: Date.now() + 90000 };
  return m.reply({
    ...safe,
    content: "Add one launch DM opt-in and Opt out to <" + permalink +
      ">? This edits the existing post. Confirm within 90 seconds.",
    components: row(action("Add signup buttons", "teaser:" + token, ButtonStyle.Primary),
      action("Cancel", "dismiss:" + token)),
  });
}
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
    CREATE TABLE IF NOT EXISTS wrapped_boards (message TEXT PRIMARY KEY, channel TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS signup_post (id INTEGER PRIMARY KEY CHECK(id=1), url TEXT);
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
const signupLogo = { name: "NoNamePUGS", id: "1585756406382858340" };

// Only the newest queue board in each channel needs a signup row. Persist IDs
// so a restart, including downtime at midnight, cannot strand the buttons.
function queueSignup(channel) {
  if (!configured || reviewOnly || channel.guildId !== guild || channel.id === room || closed()) return [];
  try {
    if (registrationOpen()) {
      const optIn = action("Opt In for 2026 NoName Wrapped", "notify");
      optIn.setEmoji(signupLogo);
      return row(optIn, action("Opt Out", "off"));
    }
  } catch {
    console.warn("[Wrapped] Signup storage unavailable. Posting queue without buttons.");
  }
  return [];
}

let cleaningBoards = false;
async function cleanBoards(client) {
  if (cleaningBoards || !client.isReady()) return;
  cleaningBoards = true;
  try {
    const sql = store();
    const stale = sql.prepare(
      "SELECT channel,message FROM wrapped_boards WHERE ? OR rowid NOT IN " +
      "(SELECT max(rowid) FROM wrapped_boards GROUP BY channel)"
    ).all(+closed());
    for (const board of stale) {
      try {
        const channel = await client.channels.fetch(board.channel);
        if (channel?.guildId !== guild) continue;
        await channel.messages.edit(board.message, { components: [] });
      } catch (error) {
        if (![10003, 10008].includes(error.code)) continue;
      }
      sql.prepare("DELETE FROM wrapped_boards WHERE message=?").run(board.message);
    }
  } catch {
    console.warn("[Wrapped] Queue button cleanup will retry.");
  } finally {
    cleaningBoards = false;
  }
}

function trackBoard(sent) {
  try {
    store().prepare("INSERT INTO wrapped_boards(message,channel) VALUES(?,?)")
      .run(sent.id, sent.channelId);
    void cleanBoards(sent.client);
  } catch {
    void sent.edit({ components: [] }).catch(() => {});
  }
}

async function scheduleCleanup(client) {
  await cleanBoards(client);
  if (closed()) {
    try {
      if (!store().prepare("SELECT 1 FROM wrapped_boards LIMIT 1").get()) return;
    } catch { /* Retry after storage recovers. */ }
  }
  const delay = closed() ? 60000 : Math.max(1, Math.min(60000, cutoff - Date.now()));
  setTimeout(() => scheduleCleanup(client), delay).unref();
}

function consent(id, on) {
  if (on && !registrationOpen()) return "2026 Wrapped DM signups closed at midnight EST on January 1.";
  store()
    .prepare(
      `INSERT INTO recipients (id,consent,stamp) VALUES(?,?,?)
    ON CONFLICT(id) DO UPDATE SET consent=excluded.consent,stamp=excluded.stamp
    WHERE recipients.consent <> excluded.consent OR recipients.stamp IS NULL`,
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
const signupTime = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  month: "short", day: "numeric", year: "numeric",
  hour: "numeric", minute: "2-digit", hour12: true, timeZoneName: "short",
});

function signupList(requestedPage) {
  const subscribers = store().prepare(
    "SELECT id, stamp FROM recipients WHERE consent=1 ORDER BY stamp, id",
  ).all();
  const size = 25;
  const pages = Math.max(1, Math.ceil(subscribers.length / size));
  const page = Math.min(pages, Math.max(1, requestedPage));
  const start = (page - 1) * size;
  const names = subscribers.slice(start, start + size)
    .map(({ id, stamp }, index) => {
      const when = stamp ? signupTime.format(stamp) : "Time unavailable";
      return (start + index + 1) + ". <@" + id + "> | " + when;
    });
  const list = new EmbedBuilder()
    .setTitle("Wrapped DM signups (" + subscribers.length + ")")
    .setDescription(names.join("\n") || "Nobody has signed up yet.")
    .setFooter({ text: "In signup order | Page " + page + " of " + pages });
  const buttons = [];
  if (page > 1) buttons.push(action("Previous", "signups:" + (page - 1)));
  buttons.push(action("Refresh", "signups:" + page));
  if (page < pages) buttons.push(action("Next", "signups:" + (page + 1)));
  return { embeds: [list], components: row(...buttons) };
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
const fmt = (n) => n.toLocaleString("en-US");
const field = (name, value) => ({ name, value: String(value), inline: true });
const brand = (color = 0xff8626) =>
  new EmbedBuilder()
    .setColor(color)
    .setAuthor({ name: "NONAME PUGS   //   WRAPPED 2026" });

// Repeated private previews cycle facts independently for each player.
const nextFact = new Map();
function observation(id, p) {
  const { seconds, games, winsStreak } = p.stats;
  const facts = [];
  if (seconds >= 86400) {
    const days = (seconds / 86400).toFixed(1);
    facts.push(
      "Your logged playtime adds up to **" +
        days +
        (days === "1.0" ? " full day" : " full days") +
        "** of NoName.",
    );
  }
  if (p.days?.[1] >= 2 && p.days[1] <= games) {
    const date = new Date(p.days[0] + "T00:00:00Z");
    if (Number.isFinite(date.valueOf())) {
      const day = date.toLocaleDateString("en-US", {
        month: "long",
        day: "numeric",
        timeZone: "UTC",
      });
      facts.push(
        "On " +
          day +
          ", “one more game” turned into **" +
          fmt(p.days[1]) +
          " pickups**.",
      );
    }
  }
  if (winsStreak >= 3 && winsStreak <= p.stats.wins)
    facts.push(
      "At your hottest, you won **" + fmt(winsStreak) + " pickups in a row**.",
    );
  const map = p.social?.mapsgames;
  if (map?.[1] >= 2 && map[1] <= games)
    facts.push(
      "You played **" +
        fmt(map[1]) +
        " pickups** on " +
        "\x60" +
        String(map[0]).replace(/[^a-zA-Z0-9_.-]/g, "") +
        "\x60 alone.",
    );
  if (!facts.length)
    return games === 1
      ? "One pickup was enough to put you in the 2026 roll call."
      : "You came back for **" +
          fmt(games - 1) +
          (games === 2 ? " more pickup" : " more pickups") +
          "** after your first.";
  const index = (nextFact.get(id) || 0) % facts.length;
  nextFact.set(id, index + 1);
  return facts[index];
}

function personal(id, p, preview, avatar, showPreviewLabel = preview) {
  const { games, wins = 0, losses = 0, ties = 0, seconds = 0 } = p.stats;
  if (!games || wins + losses + ties !== games || +p.period.year !== 2026)
    throw Error("record");
  const name = escapeMarkdown(
    String(p.name)
      .replace(/[\r\n@<>]/g, "")
      .slice(0, 64),
  );
  const map = p.social?.mapsgames?.[0];
  const embed = brand()
    .setTitle(name + ", your 2026 Wrapped is here.")
    .setDescription(
      "You played the pickups. You captured the flags. You blamed the bot.\n**We kept the receipts.**",
    )
    .addFields(
      field("PICKUPS", "**" + fmt(games) + "**"),
      field("WIN RATE", "**" + ((100 * wins) / games).toFixed(1) + "%**"),
      field(
        "TIME LOGGED",
        seconds ? "**" + (seconds / 3600).toFixed(1) + " h**" : "—",
      ),
      {
        name: "YOUR RECORD",
        value:
          "🟢 **" +
          fmt(wins) +
          " W**　 🔴 **" +
          fmt(losses) +
          " L**　 ⚪ **" +
          fmt(ties) +
          " T**",
      },
    );
  if (p.stats.jailSeconds > 0) {
    const minutes = Math.floor(p.stats.jailSeconds / 60);
    const hours = Math.floor(minutes / 60);
    const time = hours >= 24 ? Math.floor(hours / 24) + "d " + hours % 24 + "h " + minutes % 60 + "m"
      : hours ? hours + "h " + minutes % 60 + "m" : minutes ? minutes + "m" : "<1 min";
    embed.addFields(field("⛓️ TIME SERVED", "**" + time + "** · Recorded jail time"));
  }
  if (map)
    embed.addFields({
      name: "MOST PLAYED MAP",
      value: "\x60" + String(map).replace(/[^a-zA-Z0-9_.-]/g, "") + "\x60",
    });
  embed.addFields({
    name: "YOUR YEAR IN NUMBERS",
    value:
      observation(id, p) +
      "\n\n*Thanks for making NoName what it is. See you in the flag room in 2027.* 🧡",
  });
  if (avatar) embed.setThumbnail(avatar);
  return {
    ...safe,
    ...(showPreviewLabel ? { content: "🔒 **PRIVATE REHEARSAL** · Personal DM preview" } : {}),
    embeds: [embed],
    components: row(link("Watch my 2026 Wrapped", url(id, preview)).setEmoji("▶️")),
  };
}

function announcement(preview) {
  return {
    ...safe,
    content:
      (preview ? "**REHEARSAL · announcement preview**\n" : "") +
      "**NoName Wrapped 2026 is here.**\nWe said we were keeping track. Here are the receipts.\n" +
      "Relive the records, rivalries and late nights on the new site. Use `!wrapped` for your own recap. Thanks for another year of pickups. ❤️",
    components: row(
      link("Watch the server’s year", url("community", preview)),
      action("Show my 2026 Wrapped", "mine", ButtonStyle.Primary),
    ),
  };
}
// Owner-requested phone walkthrough. Never read or update the launch queue.
let phonePending = false;
async function phonePreview(m) {
  if (phonePending) return m.reply("Your Wrapped DM is already being prepared.");
  phonePending = true;
  try {
    const recap = await reviewRead("2026/" + owner + ".json");
    const avatar = (m.member || m.author).displayAvatarURL({ size: 128 });
    const payload = personal(owner, recap.data, true, avatar, false);
    try {
      await m.author.send(payload);
    } catch (error) {
      return m.reply(error.code === 50007
        ? "Discord blocked the DM. Allow messages from this server and try again."
        : "Delivery unconfirmed. Check your inbox before trying again.");
    }
    return m.reply("Sent your Wrapped DM. Your launch signup is unchanged.");
  } catch {
    return m.reply("Couldn’t load your private recap. Check the Wrapped review feed.");
  } finally {
    phonePending = false;
  }
}

async function rehearse(id, avatar) {
  const [status, recap] = await Promise.all([
    reviewRead("status"),
    reviewRead("2026/" + id + ".json"),
  ]);
  const period = status.periods.find((p) => +p.year === 2026);
  const demo = personal(id, recap.data, true, avatar);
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
    embeds: demo.embeds,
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
      payload = personal(id, await publicRead(id), false,
        member.displayAvatarURL({ size: 128 }),
      );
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
  if (!live || !closed() || !["stage", "activate", "rollback", "check"].includes(op))
    throw Error("Disabled");
  await promisify(execFile)(
    "/usr/bin/systemctl",
    ["start", "noname-season@" + op + ".service"],
    { timeout: 61 * 60 * 1000 },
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
    // Only the owner confirmation handler reaches this point. The host consumes
    // this single-use approval before rechecking the exact archive and live DB.
    if (!closed() || ready().digest !== digest) throw Error("Candidate changed");
    fs.writeFileSync(path + "approve", digest, { flag: "wx", mode: 0o600 });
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
async function panel(client, op, page = 1) {
  if (busy && op !== "launch" && op !== "status") return { content: "Operation already running." };
  if (op === "status")
    return {
      ...signupList(page),
      content:
        "2026 · " +
        campaign().status +
        " · " +
        counts() +
        " · announcement " +
        (campaign().announcement || "none") +
        " · " +
        (active() ? "public" : "private or unverified") +
        "\nMode: " + env.SEASON26_MODE +
        (closed() ? " | cutoff reached" : " | locked until Jan 1, 2027 at 12:00 AM EST") +
        (busy ? " | operation in progress" : "") +
        (live ? "\nUpdates: " + (env.WRAPPED_UPDATES_CHANNEL ? "<#" + env.WRAPPED_UPDATES_CHANNEL + ">" : "not configured") : ""),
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
  let digest = null;
  if (op === "launch") {
    if (!["private", "rolledback"].includes(campaign().status) || fs.existsSync(path + "active"))
      return { content: "Release already started. Use !release2026 status." };
    await announcementChannel(client);
    const started = Date.now();
    await control("stage");
    const seconds = Math.round((Date.now() - started) / 1000);
    const report = ready();
    await announcementChannel(client);
    if (!closed() || !/^[a-f0-9]{64}$/.test(report.digest)) throw Error("Invalid candidate");
    digest = report.digest;
    detail =
      "\nPrepared in " + Math.floor(seconds / 60) + "m " + seconds % 60 + "s. Verified imports, build and archive " +
      report.revision.slice(0, 10) +
      " · " +
      report.games +
      " games · " +
      report.players +
      " players · " +
      report.missing.length +
      " historical games without stats. Last pickup: " + report.last +
      "\nPublish Wrapped, announce in <#" +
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
    digest,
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
async function auditWrapped({ client, guild }, userId, activity) {
  const channelId = process.env.AUDIT_CHANNEL_ID;
  if (!channelId) return;
  try {
    const timestamp = Math.floor(Date.now() / 1000);
    const channel = await client.channels.fetch(channelId);
    if (channel) await channel.send({
      ...safe,
      content: "\u{1F4CA} <@" + userId + "> " + activity + " in **" +
        guild.name + "** at <t:" + timestamp + ":T>",
    });
  } catch (error) {
    console.error("[!wrapped audit log] failed:", error.code || error.name);
  }
}

function register(reg, client) {
  if (!configured) return;
  const privateCommands = new Map();
  if (env.SEASON26_MODE === "collect")
    require("./wrappedReview").register(privateCommands, client);
  // Reviewers can never queue delivery from a rehearsal button.
  reg.set("release2026", async (m, args) => {
    if (!previewer(m, m.author.id)) return;
    const op = (args[0] || "launch").toLowerCase();
    const admin = m.author.id === owner;
    try {
      if (op === "dm") {
        if (!admin || env.SEASON26_MODE !== "collect" || args.length !== 1) return;
        return await phonePreview(m);
      }
      if (op === "signup" && admin)
        return await prepareSignup(client, m, env.teaserLink || args[1]);
      if (op === "teaser" && admin)
        return await prepareTeaser(client, m, env.teaserLink || args[1]);
      if (privateCommands.size && ["personal", "announcement", "preview", "demo", "invite"].includes(op))
        return await privateCommands.get("release2026")(m, args);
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
      if (op === "launch") {
        if (!admin) return;
        if (!closed()) return m.reply("Wrapped is locked until January 1, 2027 at 12:00 AM EST. Use !release2026 preview for rehearsal.");
        if (!live) return m.reply("Live mode is disabled. No archive was started.");
        if (busy) return m.reply("Operation already running.");
        pending.clear();
        busy = true;
        try {
          const progress = await m.reply("Reading 2026 stats and preparing player cards and the final archive. Wrapped stays private until you confirm.");
          const panelData = await panel(client, op);
          if (panelData.components && (!closed() || !previewer(m, m.author.id))) {
            pending.clear();
            throw Error("Launch channel or time changed");
          }
          return await progress.edit({ ...safe, ...panelData });
        } catch (error) {
          pending.clear();
          throw error;
        } finally {
          busy = false;
        }
      }
      if (op === "preview") {
        await m.reply(await rehearse(m.author.id,
          (m.member || m.author).displayAvatarURL({ size: 128 }),
        ));
        return await m.reply(simulation(m.author.id));
      }
      if (!admin) return;
      return await m.reply({ ...safe, ...(await panel(client, op)) });
    } catch {
      return m.reply(
        op === "launch"
          ? "Preparation failed. Nothing was published. Check final imports, channel permissions and the noname-season@stage journal, then retry !release2026."
          : "Check the review socket, candidate, channel permissions and service logs. Use !release2026 status before retrying.",
      );
    }
  });
  reg.set("wrapped", async (m, args) => {
    if (m.guildId !== guild || (reviewOnly && !previewer(m, m.author.id)))
      return;
    void auditWrapped(m, m.author.id, "ran `!wrapped`");
    const op = (args[0] || "").toLowerCase();
    if (op === "off" || op === "notify") {
      if (reviewOnly || m.channelId === room)
        return m.reply("Rehearsal only · " + op + ". No subscription saved.");
      return m.reply(consent(m.author.id, op === "notify"));
    }
    const preview = previewer(m, m.author.id) && !active();
    if (!preview && !active() && !registrationOpen())
      return m.reply("2026 Wrapped DM signups are closed. Use !wrapped off to opt out.");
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
      if (op === "signups") {
        if (i.user.id !== owner || !previewer(i, i.user.id) || !/^\d+$/.test(token))
          return await i.reply({ flags: 64, content: "Only Ricky can browse signups in the private review channel." });
        return await i.update({ ...safe, ...(await panel(client, "status", Number(token))) });
      }
      if (op === "publishSignup" || op === "cancelSignup")
        return await publishSignup(client, i, op, token);
      if (op === "teaser" || op === "dismiss") {
        if (i.user.id !== owner || !previewer(i, i.user.id)) return;
        const ticket = teaserTicket;
        if (!ticket || ticket.token !== token || Date.now() > ticket.expires)
          return await i.reply({ flags: 64, content: "Expired or already handled." });
        teaserTicket = undefined;
        if (op === "dismiss") return await i.update({ content: "Cancelled.", components: [] });
        await i.update({ content: "Checking the original post…", components: [] });
        const post = await teaser(client, ticket.permalink);
        if (post.editedTimestamp !== ticket.edited)
          return await i.editReply("The post changed. Review the link again.");
        await post.edit({ ...safe, components: [...post.components, signupRow()] });
        return await i.editReply("Signup buttons added to <" + ticket.permalink + ">.");
      }
      if (op === "mine") {
        const preview = i.channelId === room;
        if (preview && !previewer(i, i.user.id)) return;
        if (!preview && (!active() || i.channelId !== env.WRAPPED_UPDATES_CHANNEL))
          return await i.reply({ flags: 64, content: "Wrapped is unavailable right now." });
        if (!preview) void auditWrapped(i, i.user.id, "clicked **Show my 2026 Wrapped**");
        await i.deferReply({ flags: 64 });
        const id = i.user.id;
        try {
          const recap = preview
            ? (await reviewRead("2026/" + id + ".json")).data
            : await publicRead(id);
          const avatar = i.member?.displayAvatarURL?.({ size: 128 }) ||
            i.user.displayAvatarURL({ size: 128 });
          return await i.editReply(personal(id, recap, preview, avatar));
        } catch (error) {
          return await i.editReply({
            content: error.message === "absent"
              ? "No 2026 pickups were found for your Discord account."
              : "Couldn't load your Wrapped. Please try again later.",
          });
        }
      }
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
  if (!reviewOnly) client.once("clientReady", () => {
    void scheduleCleanup(client);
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
      console.log(payload.content, payload.embeds[0].toJSON(), url(id, true));
    }
    if (directory) console.log(announcement(true).content);
  })().catch(() => {
    console.error("Review feed or a reviewer record was unavailable.");
    process.exitCode = 1;
  });
}
module.exports = { register, active, configured, queueSignup, trackBoard };
