"use strict";

const { EmbedBuilder } = require("discord.js");
const { isAdmin } = require("../../lib/guards");
const { isValidSteamId } = require("../../lib/steamLinks");

module.exports = {
  name: "linksteam",
  description: "Link a Discord user to a Steam ID",

  async execute(message, args = [], { steamLinks }) {
    try {
      if (!isAdmin(message)) {
        return message.channel.send("❌ Admin only.");
      }

      const user = message.mentions.users.first();
      const discordId = user?.id || (args[0] && /^\d{17,20}$/.test(args[0]) ? args[0] : null);
      const steamId = user ? args[1] : args[1] || args[0];

      if (!discordId || !isValidSteamId(steamId)) {
        return message.channel.send("Usage: `!linksteam @user STEAM_0:1:12345` or `!linksteam DISCORD_ID STEAM_0:1:12345`");
      }

      const player = await steamLinks.getPlayerName(discordId);
      const displayName = user?.username || player?.display_name || discordId;

      await steamLinks.linkSteam(discordId, steamId, displayName);
      const links = await steamLinks.getSteamIds(discordId);
      const primary = links.find(row => row.steam_id === steamId)?.is_primary;

      const embed = new EmbedBuilder()
        .setTitle("Steam Link Added")
        .setColor(0x72d8ff)
        .addFields(
          { name: "Discord", value: `**${displayName}**\n\`${discordId}\``, inline: false },
          { name: primary ? "Primary Steam ID" : "Secondary Steam ID", value: `\`${steamId}\``, inline: false }
        )
        .setTimestamp();
      if (links.length > 1) embed.setFooter({ text: "Manage the primary account with !steamids " + discordId });

      await message.channel.send({ embeds: [embed] });

    } catch (err) {
      console.error("[linksteam]", err);
      await message.channel.send("❌ Failed to link Steam ID.");
    }
  }
};
