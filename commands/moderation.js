// commands/moderation.js
"use strict";

const { dunceLines, toggleDunce, teamName } = require("../lib/dunce");

const { isRunner } = require("../lib/guards");

const { EmbedBuilder, PermissionsBitField } = require("discord.js");
const { postQueueBoard } = require("./queue");
const { refreshBotName } = require("../lib/botName");
const { sendAuditLog } = require("../lib/auditLog");
const { removeFromOffense } = require("../lib/offense");

	function isAdmin(message, config) {
	  const m = message.member;
	  if (!m) return false;
	  if (m.permissions?.has(PermissionsBitField.Flags.Administrator)) return true;
	  const roleId = String(config.roles.admin || "");
	  return roleId && m.roles?.cache?.has(roleId);
	}

	async function removeFromQueueAndRefresh(userId, message, { state, elo, privacy }) {
	  const before = state.queue.length;
	  state.queue = state.queue.filter(p => String(p.id) !== String(userId));
	  const removedOffense = removeFromOffense(state, userId);
	  if (state.queue.length !== before || removedOffense) {
		try { await postQueueBoard(message.channel, state, elo, privacy); } catch {}
		try { await refreshBotName(message.client, state); } catch {}
	  }
	  try { message.client?.persistQueueSoon?.(); } catch {}
	}

	async function giveRole(member, roleId) { if (roleId) await member.roles.add(roleId).catch(() => {}); }
	async function removeRole(member, roleId) { if (roleId) await member.roles.remove(roleId).catch(() => {}); }

	const audit = (message, text, config) => sendAuditLog({
	  client: message.client,
	  channelId: config.channels.audit,
	  payload: text,
	});

	function register(registry, deps) {
	  const { state, elo, privacy, config, banStore } = deps;
	  const ROLE_PERMABAN = config.roles.permaban;
	  const ROLE_RETURN_AFTER = config.roles.returnAfter;

	  state.bannedUsers = state.bannedUsers || new Set();


  registry.set("left", async (message, args = []) => {
    if (!isAdmin(message, config)) return;
    const match = /^(?:<@!?(\d{17,20})>|(\d{17,20}))$/.exec(args[0]);
    const page = Number(args[1] ?? 1);
    if (!match || args.length > 2 || !Number.isSafeInteger(page) || page < 1) {
      return message.channel.send("Usage: `!left @user [page]` or `!left <Discord ID> [page]`");
    }
    const id = match[1] || match[2];
    const events = deps.leaveHistory.forUser(message.guild.id, id);
    const size = 25;
    const pages = Math.max(1, Math.ceil(events.length / size));
    if (page > pages) return message.channel.send(`Please choose a page from 1 to ${pages}.`);
    const start = (page - 1) * size;
    const dates = events.slice(start, start + size).map(e => {
      const seconds = Math.floor(e.leftAt / 1000);
      return `• <t:${seconds}:F> (<t:${seconds}:R>)`;
    });
    const embed = new EmbedBuilder()
      .setColor(0xed4245)
      .setTitle("🚪 Server departure history")
      .setDescription(`<@${id}> (${id}) — **${events.length} recorded departure${events.length === 1 ? "" : "s"}**` + (dates.length ? "\n\n" + dates.join("\n") : ""))
      .setFooter({ text: "Includes kicks and bans" });
    if (pages > 1) embed.setFooter({ text: `Includes kicks and bans · Page ${page}/${pages}` +
      (page < pages ? ` · Next: !left ${id} ${page + 1}` : "") });
    return message.channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
  });
  registry.set("leaves", registry.get("left"));

  registry.set("dunces", async (message, args = []) => {
    if (!isAdmin(message, config)) return;
    const page = Number(args[0] ?? 1);
    const lines = dunceLines(elo.db, message.guild);
    const size = 10;
    const pages = Math.max(1, Math.ceil(lines.length / size));
    if (args.length > 1 || !Number.isSafeInteger(page) || page < 1 || page > pages) {
      return message.channel.send(`Usage: \`!dunces [page]\` (1–${pages})`);
    }
    const start = (page - 1) * size;
    const embed = new EmbedBuilder()
      .setColor(0xff9e51)
      .setTitle(`Current dunces (${lines.length})`)
      .setDescription(lines.slice(start, start + size).join("\n") || "Nobody is wearing the cap.");
    if (pages > 1) embed.setFooter({ text: `Page ${page}/${pages}` +
      (page < pages ? ` · Next: !dunces ${page + 1}` : "") });
    return message.channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
  });

  registry.set("dunce", async (message, args = []) => {
    if (!isAdmin(message, config)) return;
    const id = /^<@!?(\d+)>$/.exec(args[0])?.[1];
    const target = message.mentions?.users?.get(id);
    if (!target) return message.channel.send("Usage: `!dunce @user <reason>`");
    const result = toggleDunce(elo.db, id, args.slice(1).join(" ").trim());
    if (!result) return message.channel.send("Please provide a reason of 1–120 characters.");
    const player = teamName(elo, message.guild, id, `<@${id}>`);
    await message.channel.send({ content: `${player} ${result}`, allowedMentions: { parse: [] } });
    if ([...state.queue, ...(state.offenseQueue || [])].some(p => String(p.id) === id)) {
      await postQueueBoard(message.channel, state, elo, privacy);
    }
  });

	/* ---------------- !kick ---------------- */
	registry.set("kick", async (message) => {
	  if (!isAdmin(message, config) && !isRunner(message, config)) return;
	  const target = message.mentions?.users?.first();
	  if (!target) return message.channel.send("Usage: `!kick @user`");

	  await removeFromQueueAndRefresh(target.id, message, { state, elo, privacy });

	  // ✅ FIXED: pass config as 3rd argument
	  await audit(
		message,
		`👞 KICK: <@${message.author.id}> kicked <@${target.id}> from queue.`,
		config
	  );

	  try {
		await message.channel.send(`Kicked <@${target.id}> from the queue.`);
	  } catch {}
	});

	/* ---------------- !permaban ---------------- */
	registry.set("permaban", async (message) => {
	  if (!isAdmin(message, config)) return;
	  const target = message.mentions?.users?.first();
	  if (!target) return message.channel.send("Usage: `!permaban @user`");

	  const member = await message.guild.members.fetch(target.id).catch(() => null);
	  if (!member) return message.channel.send("I can't find that member in this server.");

	  await giveRole(member, ROLE_PERMABAN);
	  state.bannedUsers.add(String(target.id));
	  await removeFromQueueAndRefresh(target.id, message, { state, elo, privacy });

	  try {
		await target.send(
		  "⛔ You have been **permanently banned**. The bot will ignore your interactions.\n" +
		  `Contact ${message.author} for further details.`
		);
	  } catch {
		console.log(`[permaban notice failed] Could not DM ${target.id}`);
	  }

	  // ✅ FIXED
	  await audit(message, `⛔ PERMABAN: <@${message.author.id}> permabanned <@${target.id}>.`, config);

	  try { await message.delete().catch(() => {}); } catch {}
	});


	/* ---------------- !ban (game-based) ---------------- */
	registry.set("ban", async (message, args = []) => {
	  if (!isAdmin(message, config)) return;
	  const target = message.mentions?.users?.first();
	  const games = parseInt(args[1], 10);

	  if (!target || isNaN(games) || games <= 0) {
		return message.channel.send("Usage: `!ban @user <games>` — e.g., `!ban @user 2`");
	  }

	  const reason = args.slice(2).join(" ") || "unspecified";
	  banStore.upsertBan(target.id, games, reason);

	  state.bannedUsers.add(String(target.id));
	  await removeFromQueueAndRefresh(target.id, message, { state, elo, privacy });

	  try {
		await target.send(
		  `You have been banned for **${games} game(s)**.\n` +
		  `Reason: ${reason}.\n` +
		  `Contact ${message.author} for more details.`
		);
	  } catch {
		console.log(`[ban notice failed] Could not DM ${target.id}`);
	  }

	  // ✅ FIXED
	  await audit(
		message,
		`🚫 BAN: <@${message.author.id}> banned <@${target.id}> for ${games} games. Reason: ${reason}`,
		config
	  );

	  try { await message.delete().catch(() => {}); } catch {}
	});


	/* ---------------- !unban ---------------- */
	registry.set("unban", async (message) => {
	  if (!isAdmin(message, config)) return;
	  const target = message.mentions?.users?.first();
	  if (!target) return message.channel.send("Usage: `!unban @user`");

	  banStore.deleteBan(target.id);
	  state.bannedUsers.delete(String(target.id));

	  const member = await message.guild.members.fetch(target.id).catch(() => null);
	  if (member) {
		await removeRole(member, ROLE_PERMABAN);
		await giveRole(member, ROLE_RETURN_AFTER);
	  }

	  try {
		await target.send("✅ You have been unbanned by an admin. Contact staff if you have any questions.");
	  } catch {
		console.log(`[unban notice failed] Could not DM ${target.id}`);
	  }

	  // ✅ FIXED
	  await audit(message, `✅ UNBAN: <@${message.author.id}> unbanned <@${target.id}>.`, config);

	  try { await message.delete().catch(() => {}); } catch {}
	});

  /* ---------------- !listbans ---------------- */
  registry.set("listbans", async (message) => {
    if (!isAdmin(message, config)) return;
    const bans = banStore.getAllBans();
    if (!bans.length) return message.channel.send("No active bans.");

    const lines = bans.map(
      b => `<@${b.userId}> — ${b.gamesRemaining} games remaining (reason: ${b.reason})`
    );
    await message.channel.send("**Active Bans:**\n" + lines.join("\n"));
  });
}

/* ---------------- vote text-only moderation ---------------- */

const MEDIA_URL_REGEX =
  /(tenor\.com|giphy\.com|klipy\.com|media\.discordapp\.net|cdn\.discordapp\.com|\bgifs?\b|\.jpg|\.jpeg|\.png|\.webp|\.mp4|\.mov)/i;

function hasBlockedVoteMedia(message) {
  if (message.attachments?.size > 0) return true;
  if (message.stickers?.size > 0) return true;
  if (message.embeds?.length > 0) return true;
  if (MEDIA_URL_REGEX.test(message.content || "")) return true;

  return false;
}

async function handleVoteMediaModeration(message, state, config) {
  if (!message.guild) return false;
  if (message.author.bot) return false;

  // Only moderate the pickup channel
  if (message.channel.id !== config.channels.pickup) return false;

  // Only during voting
  if (!state.isVotingInProgress) return false;

  if (!hasBlockedVoteMedia(message)) return false;

  await message.delete().catch(() => {});
  return true;
}

module.exports = {
  register,
  hasBlockedVoteMedia,
  handleVoteMediaModeration,
};
