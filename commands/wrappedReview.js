"use strict";
// Production bot extension for a private walkthrough only. No launch or delivery imports.
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  OverwriteType,
  PermissionFlagsBits: P,
} = require("discord.js");
const http = require("node:http");
const fs = require("node:fs");
const config = require("node:path").join(
  __dirname,
  "..",
  ".env.wrapped-review",
);
const testers = new Set(["255834576742645761", "1096314509565640724"]);
const safe = { allowedMentions: { parse: [], repliedUser: false }, flags: 4 };
const url = (id) =>
  "https://nonamepickup.servehalflife.com/v3/wrapped.html?year=2026&id=" +
  id +
  (id === "community" ? "" : "&journey=1");
const link = (label, href) =>
  new ButtonBuilder().setLabel(label).setStyle(ButtonStyle.Link).setURL(href);
const action = (label, id) =>
  new ButtonBuilder()
    .setLabel(label)
    .setStyle(ButtonStyle.Secondary)
    .setCustomId("review26:" + id);
const row = (...buttons) => [new ActionRowBuilder().addComponents(...buttons)];

function configuredRoom() {
  try {
    const room = fs.readFileSync(config, "utf8").trim();
    return /^\d{17,20}$/.test(room) ? room : null;
  } catch {
    return null;
  }
}
function permitted(channel, id) {
  if (
    !testers.has(id) ||
    channel?.type !== ChannelType.GuildText ||
    channel.id !== configuredRoom()
  )
    return false;
  const me = channel.guild.members.me;
  const rules = channel.permissionOverwrites.cache;
  return (
    !!me &&
    channel
      .permissionsFor(me)
      ?.has([P.ViewChannel, P.SendMessages, P.ReadMessageHistory]) &&
    rules.get(channel.guildId)?.deny.has(P.ViewChannel) &&
    !rules.some(
      (rule) =>
        rule.allow.has(P.ViewChannel) &&
        (rule.type !== OverwriteType.Member ||
          (!testers.has(rule.id) && rule.id !== me.id)),
    )
  );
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
function personal(id, p) {
  const { games, wins = 0, losses = 0, ties = 0, seconds = 0 } = p.stats;
  if (!games || wins + losses + ties !== games || +p.period.year !== 2026)
    throw Error("record");
  const name = String(p.name)
    .replace(/[*_~\x60@<>|\r\n]/g, "")
    .slice(0, 64);
  return {
    ...safe,
    content:
      "**REHEARSAL · DM preview only**\n" +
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
    components: row(link("Watch my Wrapped", url(id))),
  };
}
function announcement() {
  return {
    ...safe,
    content:
      "**REHEARSAL · announcement preview**\n" +
      "**NoName Wrapped 2026 is here.**\nWe said we were keeping track. Here are the receipts.\n" +
      "Relive the records, rivalries and late nights on the new site. Use `!wrapped` for your own recap. Thanks for another year of pickups. ❤️",
    components: row(link("Watch the server’s year", url("community"))),
  };
}
async function rehearse(id) {
  const [status, recap] = await Promise.all([
    reviewRead("status"),
    reviewRead("2026/" + id + ".json"),
  ]);
  const period = status.periods.find((p) => +p.year === 2026);
  const demo = personal(id, recap.data);
  return {
    ...safe,
    content:
      demo.content +
      "\n\n" +
      announcement().content +
      "\n\nPrivate feed · " +
      period.games +
      " games · last " +
      period.lastMatchId +
      " · " +
      (period.missingPlayerStats?.length ?? "unknown") +
      " missing player stats." +
      "\nDelivery disabled. No DMs or public posts.",
    components: [...demo.components, ...announcement().components],
  };
}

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

function register(registry, client) {
  const bind = (name, fn) =>
    registry.set(name, async (m, args) => {
      const id = m.author.id;
      if (!permitted(m.channel, id)) return;
      const reply = async (payload) => {
        if (permitted(m.channel, id)) await m.reply({ ...safe, ...payload });
      };
      try {
        await fn(id, args.join(" ").toLowerCase(), reply);
      } catch {
        console.warn(
          "[wrapped-review] Private preview unavailable. Check socket and permissions.",
        );
        await reply({
          content: "Preview unavailable. Check the private archive socket.",
        }).catch(() => {});
      }
    });
  bind("release2026", async (id, op, reply) => {
    if (op === "status")
      return reply({
        content:
          "Private rehearsal only. No public release, notification queue or DMs.",
      });
    if (op === "invite")
      return reply({
        content: "Rehearsal only · Try both choices. Nothing is saved.",
        components: row(
          action("Notify me", "notify"),
          action("Opt out", "off"),
        ),
      });
    if (op === "" || op === "preview") await reply(await rehearse(id));
    else if (op !== "demo")
      return reply({
        content:
          "Use preview, demo, invite or status. Live actions are unavailable.",
      });
    await reply(simulation(id));
  });
  bind("wrapped", async (id, op, reply) => {
    if (op === "notify" || op === "off")
      return reply({ content: "Simulated " + op + ". No subscription saved." });
    if (op && op !== "community") return;
    await reply({
      content: "Private Wrapped rehearsal",
      components: row(
        link("Play Wrapped", url(op === "community" ? "community" : id)),
      ),
    });
  });
  bind("donate", async (id, op, reply) =>
    reply({
      content: "Real Ko-fi page · No payment needed for rehearsal.",
      components: row(
        link("Support NoName", "https://ko-fi.com/nonamepickups"),
      ),
    }),
  );
  client.on("interactionCreate", async (i) => {
    if (
      !i.isButton() ||
      !i.customId.startsWith("review26:") ||
      i.message.author.id !== client.user.id ||
      !permitted(i.channel, i.user.id)
    )
      return;
    const [, action, id, step] = i.customId.split(":");
    try {
      if (action === "demo" && id === i.user.id) {
        const { flags, ...payload } = simulation(id, step);
        await i.update(payload);
      } else {
        const content =
          action === "demo"
            ? "Use !release2026 demo to operate your own panel."
            : "Simulated " + action + ". Nothing was saved.";
        await i.reply({ content, flags: 64 });
      }
    } catch {
      console.warn("[wrapped-review] Button expired or unavailable.");
    }
  });
}
module.exports = { register };
if (require.main === module) {
  (async () => {
    for (const id of testers)
      console.log((await rehearse(id)).content, url(id));
  })().catch(() => {
    console.error("Check /run/noname-wrapped/api.sock and both 2026 profiles.");
    process.exitCode = 1;
  });
}
