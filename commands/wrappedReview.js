"use strict";
// Production bot extension for a private walkthrough only. No launch or delivery imports.
const {
  EmbedBuilder,
  AttachmentBuilder,
  escapeMarkdown,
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
const safe = { allowedMentions: { parse: [], repliedUser: false } };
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
            const result = JSON.parse(text);
            resolve(file === "status" ? result : result.data);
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
const artName = "noname-wrapped-2026.png";
const artwork = require("node:path").join(__dirname, "..", "assets", artName);
const fmt = (n) => n.toLocaleString("en-US");
const field = (name, value) => ({ name, value: String(value), inline: true });
const privateEmbed = (label, color = 0xff8626) =>
  new EmbedBuilder()
    .setColor(color)
    .setAuthor({ name: "NONAME PUGS   //   WRAPPED 2026" })
    .setFooter({ text: "PRIVATE REHEARSAL   •   " + label });

function personal(id, p, avatar) {
  const { games, wins = 0, losses = 0, ties = 0, seconds = 0 } = p.stats;
  if (!games || wins + losses + ties !== games || +p.period.year !== 2026)
    throw Error("record");
  const name = escapeMarkdown(
    String(p.name)
      .replace(/[\r\n@<>]/g, "")
      .slice(0, 64),
  );
  const map = p.social?.mapsgames?.[0];
  const embed = privateEmbed("PERSONAL DM PREVIEW")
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
  if (map)
    embed.addFields({
      name: "MOST PLAYED MAP",
      value: "\x60" + String(map).replace(/[^a-zA-Z0-9_.-]/g, "") + "\x60",
    });
  embed.addFields({
    name: "See you in the flag room in 2027.",
    value: "Thanks for making NoName what it is. 🧡",
  });
  if (avatar) embed.setThumbnail(avatar);
  return {
    embeds: [embed],
    components: row(link("Watch my 2026 Wrapped", url(id)).setEmoji("▶️")),
  };
}

function announcement(p, attach) {
  const { games, players, flag_captures } = p.stats;
  if (!games || !players || +p.period.year !== 2026) throw Error("community");
  const embed = privateEmbed("ANNOUNCEMENT PREVIEW")
    .setTitle("Every pickup. Every cap. Every rage.")
    .setDescription(
      "Two flags. Eight players. One more game at 2 AM.\n\nFrom the first pickup to the last flag run, this is the year we played together. **NoName Wrapped 2026 is coming soon.**",
    )
    .addFields(
      field("PICKUPS", fmt(games)),
      field("PLAYERS", fmt(players)),
      field("CAPTURES", fmt(flag_captures || 0)),
    );
  const payload = {
    embeds: [embed],
    components: row(
      link("Watch the server’s year", url("community")).setEmoji("🏆"),
    ),
  };
  if (attach) {
    embed.setImage("attachment://" + artName);
    payload.files = [
      new AttachmentBuilder(artwork, {
        name: artName,
        description:
          "NoName PUGs Wrapped 2026. Every pickup. Every cap. Every rage. Coming soon.",
      }),
    ];
  } else {
    embed.setFooter({
      text: "PRIVATE PREVIEW   •   Allow Attach Files for the teaser",
    });
  }
  return payload;
}

async function feedSummary() {
  const data = await reviewRead("status");
  const period = data.periods.find((p) => +p.year === 2026);
  return [
    field("PICKUPS", fmt(period.games)),
    field("LATEST MATCH", period.lastMatchId || "—"),
    field("MISSING STATS", period.missingPlayerStats?.length ?? "—"),
  ];
}

function simulation(id, phase = "ready", fields = []) {
  const button = (label, step) =>
    action(label, "demo:" + id + ":" + step).setStyle(
      step === "rolledback"
        ? ButtonStyle.Danger
        : step === "complete"
          ? ButtonStyle.Success
          : ["confirm", "sending", "ready"].includes(step)
            ? ButtonStyle.Primary
            : ButtonStyle.Secondary,
    );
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
    confirm: "Simulate the homepage switch and two sample deliveries?",
    sending:
      "Simulated homepage switch and health checks passed. Announcement previewed. Sample queue 1/2.",
    paused: "Sample queue paused at 1/2.",
    complete:
      "Sample results · one delivered, one closed inbox. No duplicate sends.",
    rolledback:
      "Simulated return to the original homepage. Sample queue stopped.",
    cancelled: "Simulation cancelled.",
  };
  const panel = privateEmbed(
    "SIMULATION ONLY   •   No website changes, DMs or public posts",
    0x5865f2,
  )
    .setTitle("Launch controls   //   " + phase.toUpperCase())
    .setDescription(labels[phase])
    .addFields(fields);
  return { embeds: [panel], components: row(...buttons[phase]) };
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
        if (!m.channel.permissionsFor(m.guild.members.me)?.has(P.EmbedLinks)) {
          await reply({
            content: "Allow Embed Links for the bot in this private channel.",
          });
          return;
        }
        await fn(id, args.join(" ").toLowerCase(), reply, m);
      } catch {
        console.warn(
          "[wrapped-review] Private preview unavailable. Check socket and permissions.",
        );
        await reply({
          content: "Preview unavailable. Check the private archive socket.",
        }).catch(() => {});
      }
    });
  bind("release2026", async (id, op, reply, m) => {
    const avatar =
      m.member?.displayAvatarURL({ size: 128 }) ||
      m.author.displayAvatarURL({ size: 128 });
    const attach =
      m.channel.permissionsFor(m.guild.members.me)?.has(P.AttachFiles) &&
      fs.existsSync(artwork);
    if (op === "personal")
      return reply(
        personal(id, await reviewRead("2026/" + id + ".json"), avatar),
      );
    if (op === "announcement")
      return reply(
        announcement(await reviewRead("2026/community.json"), attach),
      );
    if (op === "status")
      return reply({
        embeds: [
          privateEmbed("STATUS", 0x37bf91)
            .setTitle("Private rehearsal only")
            .setDescription("No public release, notification queue or DMs.")
            .addFields(await feedSummary()),
        ],
      });
    if (op === "invite")
      return reply({
        embeds: [
          privateEmbed("NOTIFICATION PREVIEW")
            .setTitle("Want your Wrapped on launch day?")
            .setDescription(
              "Try either option here. No subscription will be saved.",
            ),
        ],
        components: row(
          action("Notify me", "notify"),
          action("Opt out", "off"),
        ),
      });
    if (op === "" || op === "preview") {
      const [player, community, fields] = await Promise.all([
        reviewRead("2026/" + id + ".json"),
        reviewRead("2026/community.json"),
        feedSummary(),
      ]);
      await reply(personal(id, player, avatar));
      await reply(announcement(community, attach));
      return reply(simulation(id, "ready", fields));
    } else if (op !== "demo")
      return reply({
        content:
          "Use preview, personal, announcement, demo, invite or status. Live actions are unavailable.",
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
        await i.update(simulation(id, step, i.message.embeds[0]?.fields || []));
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
    for (const id of testers) {
      const payload = personal(id, await reviewRead("2026/" + id + ".json"));
      console.log(JSON.stringify(payload.embeds[0].toJSON(), null, 2), url(id));
    }
    console.log(
      JSON.stringify(
        announcement(
          await reviewRead("2026/community.json"),
          fs.existsSync(artwork),
        ).embeds[0].toJSON(),
        null,
        2,
      ),
    );
    console.log(await feedSummary());
  })().catch(() => {
    console.error("Check /run/noname-wrapped/api.sock and both 2026 profiles.");
    process.exitCode = 1;
  });
}
