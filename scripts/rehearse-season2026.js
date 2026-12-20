"use strict";

// Standalone private rehearsal. No production entrypoint, dotenv, or PM2.
const {
  Client,
  GatewayIntentBits,
  ChannelType,
  OverwriteType,
  PermissionFlagsBits: P,
} = require("discord.js");
const { readFileSync } = require("node:fs");
const match =
  /^https:\/\/discord\.com\/channels\/(\d{17,20})\/(\d{17,20})\/?$/.exec(
    process.argv[2] || "",
  );
if (!match || process.stdin.isTTY) {
  console.error(
    "Pipe a separate development bot token on stdin and pass a private Discord text channel URL.",
  );
  process.exitCode = 1;
} else {
  const [, guild, room] = match;
  process.env.SEASON26_MODE = "review";
  process.env.WRAPPED_GUILD_ID = guild;
  process.env.WRAPPED_REVIEW_CHANNEL = room;
  delete process.env.WRAPPED_RELEASE;
  delete process.env.WRAPPED_UPDATES_CHANNEL;

  const reviewers = new Set(["255834576742645761", "1096314509565640724"]);
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
    allowedMentions: { parse: [], repliedUser: false },
  });
  const commands = new Map();
  const allowed = new Set([
    "release2026",
    "release2026 preview",
    "release2026 demo",
    "release2026 invite",
    "wrapped",
    "wrapped community",
    "wrapped notify",
    "wrapped off",
    "donate",
  ]);

  // Use a dedicated guild with trusted administrators only. Reject extra
  // role/member grants even if @everyone is denied.
  function privateRoom(channel) {
    if (
      channel?.id !== room ||
      channel.guildId !== guild ||
      channel.type !== ChannelType.GuildText
    )
      return false;
    const me = channel.guild.members.me;
    if (
      !me ||
      me.permissions.has(P.Administrator) ||
      !channel
        .permissionsFor(me)
        ?.has([P.ViewChannel, P.SendMessages, P.ReadMessageHistory])
    )
      return false;
    const rules = channel.permissionOverwrites.cache;
    if (!rules.get(guild)?.deny.has(P.ViewChannel)) return false;
    return !rules.some(
      (rule) =>
        rule.allow.has(P.ViewChannel) &&
        (rule.type !== OverwriteType.Member ||
          (!reviewers.has(rule.id) && rule.id !== client.user.id)),
    );
  }

  function stop() {
    client.destroy();
  }
  function fail() {
    console.error(
      "Stopped. Check the development token, Message Content intent and private channel permissions.",
    );
    process.exitCode = 1;
    stop();
  }
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  client.on("error", fail);
  client.once("clientReady", async () => {
    try {
      if (
        client.guilds.cache.size !== 1 ||
        !privateRoom(await client.channels.fetch(room))
      )
        return fail();
      require("../commands/season2026").register(commands, client);
      client.on("messageCreate", async (message) => {
        if (
          message.author.bot ||
          !reviewers.has(message.author.id) ||
          !privateRoom(message.channel)
        )
          return;
        const raw = message.content.trim().toLowerCase();
        if (!raw.startsWith("!") || !allowed.has(raw.slice(1))) return;
        const [cmd, ...args] = raw.slice(1).split(" ");
        try {
          await commands.get(cmd)(message, args);
        } catch {
          console.error(
            "Private preview failed. Check the review socket and channel permissions.",
          );
        }
      });
      console.log(
        "REHEARSAL ONLY • " +
          client.user.tag +
          " • no production commands. Ctrl+C stops the preview.",
      );
    } catch {
      fail();
    }
  });
  client.on("channelUpdate", (_, channel) => {
    if (channel.id === room && !privateRoom(channel)) fail();
  });
  client.on("guildCreate", (server) => {
    if (server.id !== guild) fail();
  });
  const token = readFileSync(0, "utf8").trim();
  if (!token) fail();
  else client.login(token).catch(fail);
}
