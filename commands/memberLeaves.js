// commands/memberLeaves.js
"use strict";

const { EmbedBuilder } = require("discord.js");

const fs = require("node:fs");
const { createHistory } = require("../lib/leaveHistory");

function register(client, config, history = createHistory()) {
  const { audit, request } = config.channels;
  const destinations = [...new Set([audit, request].filter(Boolean))];
  require("../lib/rejoinNicknames").register(client, history);
  if (audit) client.once("clientReady", async () => {
    try {
      const channel = await client.channels.fetch(audit);
      const count = await history.importAudit(channel, client.user.id);
      console.log("[memberLeaves] Imported", count, "historical departures");
      const seconds = history.wrappedJail(channel.guildId);
      const file = "wrapped-jail-2026.json";
      fs.writeFileSync(file + ".tmp", JSON.stringify(seconds), { mode: 0o600 });
      fs.renameSync(file + ".tmp", file);
      console.log("[wrapped] 2026 recorded jail seconds:", seconds.community || 0);
    } catch (error) {
      console.error("[memberLeaves] Audit import failed:", error);
    }
  });

  client.on("guildMemberRemove", async (member) => {
    try {
      if (!destinations.some(id => member.guild.channels.cache.has(id))) {
        const channels = await Promise.all(destinations.map(id => member.guild.channels.fetch(id).catch(() => null)));
        if (!channels.some(channel => channel?.guildId === member.guild.id)) return;
      }
      const user = member.user;
      const joinedAt = member.joinedAt ? member.joinedAt.getTime() : null;
      const leftAt = Date.now();

      let count;
      try {
        history.record({ guildId: member.guild.id, userId: user.id, tag: user.tag,
          joinedAt, leftAt });
        count = history.forUser(member.guild.id, user.id).length;
      } catch (error) {
        console.error("[memberLeaves] Could not save leave.json:", error);
      }

      // Build readable info
      const joinedAgo = joinedAt
        ? `<t:${Math.floor(joinedAt / 1000)}:R>` // “joined 2 months ago”
        : "unknown";

      const joinedDate = joinedAt
        ? `<t:${Math.floor(joinedAt / 1000)}:f>` // “Jun 2, 2025 3:00 PM”
        : "unknown";

      const leftDate = `<t:${Math.floor(leftAt / 1000)}:f>`;

      // Duration
      let stayedDays = "";
      if (joinedAt) {
        const diffDays = Math.floor((leftAt - joinedAt) / (1000 * 60 * 60 * 24));
        stayedDays = diffDays >= 1 ? `${diffDays} day${diffDays === 1 ? "" : "s"}` : "<1 day";
      }

      // Create embed
      const emb = new EmbedBuilder()
        .setColor(0xed4245)
        .setAuthor({ name: user.tag, iconURL: user.displayAvatarURL({ dynamic: true }) })
        .setTitle("🚪 Member Left Server")
        .setDescription(`<@${user.id}> (${user.id})`)
        .addFields(
          { name: "Joined", value: `${joinedDate} (${joinedAgo})`, inline: true },
          { name: "Left", value: leftDate, inline: true },
          { name: "Stayed", value: stayedDays || "unknown", inline: true }
        )
        .setTimestamp();

      if (count) emb.addFields({ name: "Total departures", value: String(count) });

      await Promise.all(destinations.map(async id => {
        try {
          const channel = await member.guild.channels.fetch(id);
          if (!channel?.isTextBased()) throw new Error("Missing text channel");
          await channel.send({ embeds: [emb] });
        } catch (error) {
          console.error("[memberLeaves] Failed to post to", id, error);
        }
      }));
      console.log(`[audit] ${user.tag} left ${member.guild.name} (joined ${joinedAgo}, stayed ${stayedDays})`);
    } catch (err) {
      console.error("[memberLeaves] Error logging leave:", err);
    }
  });
}

module.exports = { register };
