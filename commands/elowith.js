// commands/elowith.js
"use strict";

const { EmbedBuilder, AttachmentBuilder } = require("discord.js");
const { sendAuditLog } = require("../lib/auditLog");

function formatTimestamp() {
  const now = new Date();
  return now.toLocaleString("en-US", {
    timeZone: "America/New_York", // adjust if needed
    month: "2-digit",
    day: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}


const { teammateHistory } = require("../lib/teammateHistory");

// 🔍 name-based lookup (instead of mention)
function findPlayerIdByName(elo, query) {
  try {
    const stmt = elo.db.prepare(`
      SELECT player_id, display_name
      FROM ratings
      WHERE LOWER(display_name) LIKE LOWER(?)
      LIMIT 5
    `);
    const rows = stmt.all(`%${query}%`);
    if (!rows.length) return { error: "⚠️ No player found matching that name." };
    if (rows.length > 1) {
      const names = rows.map((r) => `• ${r.display_name}`).join("\n");
      return { error: `⚠️ Multiple matches found:\n${names}` };
    }
    return { id: String(rows[0].player_id), name: rows[0].display_name };
  } catch (e) {
    console.error("[findPlayerIdByName] failed:", e);
    return { error: "⚠️ Failed to search player." };
  }
}

module.exports = {
  name: "elowith",
  aliases: ["with", "elowpartner"],
  usage: "!elowith <name>",
  cooldownMs: 30_000,

  async run(message, deps) {
    const { elo } = deps || {};

    // ------------------ audit log ------------------
    await sendAuditLog({
      client: message.client,
      channelId: deps?.config?.channels?.audit,
      payload: `🤝 **ELOWITH** — <@${message.author.id}> ran \`!elowith ${message.content.split(/\s+/)[1] || ""}\` • ${formatTimestamp()}`,
      errorMessage: "[elowith audit] failed:",
    });
    // ------------------------------------------------

    const uid = String(message.author?.id || "");
    const isDM = message.channel?.isDMBased?.() || message.channel?.type === 1;

    // --- New lookup logic
    let partnerId = null;
    let partnerName = null;

    const arg = message.content.split(/\s+/)[1];
    if (!arg) {
      const msg = "Usage: `!elowith <name>`";
      if (isDM) return message.channel.send(msg);
      else return message.reply(msg);
    }

    const lookup = findPlayerIdByName(elo, arg);
    if (lookup.error) {
      if (isDM) return message.channel.send(lookup.error);
      else return message.reply(lookup.error);
    }

    partnerId = lookup.id;
    partnerName = lookup.name;

    let sharedRows;
    try {
      sharedRows = teammateHistory(elo.db, uid, partnerId);
    } catch (error) {
      console.error("[elowith] history query failed:", error);
      return message.reply("Could not load teammate Elo history.");
    }

    if (!sharedRows.length) {
      const noDataMsg = `⚠️ You and **${partnerName}** have not played **on the same team** yet.`;
      if (isDM) return message.channel.send(noDataMsg);
      else return message.reply(noDataMsg);
    }

    // --- Embed summary
    const emb = new EmbedBuilder()
      .setColor(0x57f287)
      .setTitle(`Elo History with ${partnerName}`)
      .setDescription(`Recent shared matches between you and **${partnerName}**`)
      .setTimestamp();

    const maxShown = 5;
    const shown = Math.min(sharedRows.length, maxShown);
    const extraNote = sharedRows.length > maxShown ? " (showing last 5)" : "";

    const list = sharedRows
      .slice(0, maxShown)
      .map((r, i) => {
        const sign = r.delta > 0 ? "🟢" : r.delta < 0 ? "🔴" : "⚪";
        const delta = r.delta > 0 ? `+${r.delta}` : r.delta;
        return `**#${i + 1}** — *${r.map}* — Elo: **${r.before} → ${r.after}** (${sign} ${delta})\nMatch: \`${r.matchId}\` • Result: ${r.result} • ${r.date}`;
      })
      .join("\n\n");

    emb.addFields({
      name: `Recent ${shown} of ${sharedRows.length} shared match${
        sharedRows.length !== 1 ? "es" : ""
      }.${extraNote}`,
      value: list || "No data available.",
    });

    const totalChange = sharedRows.reduce((sum, r) => sum + (r.delta || 0), 0);
    emb.addFields({
      name: "Overall Change",
      value: `${totalChange >= 0 ? "🟢 +" : "🔴 "}${totalChange}`,
      inline: false,
    });

    // --- CSV
    const csv = [
      "MatchId,Date,Map,Result,Before,Delta,After",
      ...sharedRows.map((r) =>
        [r.matchId, r.date, r.map, r.result, r.before, r.delta, r.after].join(",")
      ),
    ].join("\n");

    const attachment = new AttachmentBuilder(Buffer.from(csv, "utf8"), {
      name: `elowith_${partnerName}.csv`,
    });

    // --- Send output
    try {
      if (isDM) {
        await message.channel.send({
          content: `Here’s your **shared match history** with **${partnerName}**:`,
          embeds: [emb],
          files: [attachment],
        });
      } else {
        const dm = await message.author.createDM();
        await dm.send({
          content: `Here’s your **shared match history** with **${partnerName}**:`,
          embeds: [emb],
          files: [attachment],
        });
      }
    } catch (e) {
      console.error("[elowith] DM failed:", e);
      if (!isDM) {
        await message.reply(`I couldn’t DM you your matches with ${partnerName}. Please enable DMs.`);
      }
    }
  },
};
