// commands/elowithdev.js
"use strict";

const { EmbedBuilder, AttachmentBuilder } = require("discord.js");
const config = require("../config");

const { teammateHistory } = require("../lib/teammateHistory");

function isAdmin(member) {
  const adminRole = config.roles.admin;
  return (
    member?.roles?.cache?.has(adminRole) ||
    member?.permissions?.has("Administrator")
  );
}

// --- Command Definition ---
module.exports = {
  name: "elowithdev",
  usage: "!elowithdev <user1_id|@user> <user2_id|@user>",
  cooldownMs: 0,

  async run(message, deps) {
    const { elo } = deps || {};

    // ✅ Admin-only access
    if (!isAdmin(message.member)) {
      return message.reply("🚫 You don't have permission to use this command.");
    }

    // Parse args
    const args = message.content.trim().split(/\s+/).slice(1);
    if (args.length < 2) {
      return message.reply("Usage: `!elowithdev <user1_id|@user> <user2_id|@user>`");
    }

    const extractId = (arg) => arg.replace(/[<@!>]/g, "");
    const uid = extractId(args[0]);
    const partnerId = extractId(args[1]);

    let sharedRows;
    try {
      sharedRows = teammateHistory(elo.db, uid, partnerId);
    } catch (error) {
      console.error("[elowithdev] history query failed:", error);
      return message.reply("Could not load teammate Elo history.");
    }

    if (!sharedRows.length) {
      return message.reply("⚠️ No shared matches found for these users.");
    }

    // --- CSV ---
    const csv = [
      "MatchId,Date,Map,Result,Before,Delta,After",
      ...sharedRows.map((r) =>
        [r.matchId, r.date, r.map, r.result, r.before, r.delta, r.after].join(",")
      ),
    ].join("\n");

    const attachment = new AttachmentBuilder(Buffer.from(csv, "utf8"), {
      name: `elowithdev_${uid}_${partnerId}.csv`,
    });

    // --- Embed summary ---
    const totalChange = sharedRows.reduce((s, r) => s + (r.delta || 0), 0);
    const emb = new EmbedBuilder()
      .setColor(0xffa500)
      .setTitle(`Teammate Elo History (${uid} with ${partnerId})`)
      .setDescription(
        `Found ${sharedRows.length} teammate match${
          sharedRows.length !== 1 ? "es" : ""
        }`
      )
      .addFields({
        name: "Total Elo Change (User1)",
        value: `${totalChange >= 0 ? "🟢 +" : "🔴 "}${totalChange}`,
        inline: false,
      })
      .setTimestamp();

    // --- DM the admin ---
    try {
      const dm = await message.author.createDM();
      await dm.send({
        content: `🧮 Here’s the shared match history for **${uid}** and **${partnerId}**:`,
        embeds: [emb],
        files: [attachment],
      });
    } catch (e) {
      console.error("[elowithdev] DM failed:", e);
      await message.reply("❌ Couldn’t DM you the results — check privacy settings.");
    }
  },
};
