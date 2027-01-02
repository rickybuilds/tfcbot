"use strict";

const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags } = require("discord.js");
const { isAdmin } = require("../../lib/guards");
const { isValidSteamId } = require("../../lib/steamLinks");

async function steamCard(steamLinks, targetId, targetName, admin) {
  const rows = await steamLinks.getSteamActivity(targetId);
  const primaries = rows.filter(row => Number(row.is_primary) === 1);
  const conflict = rows.length > 1 && primaries.length !== 1;
  const embed = new EmbedBuilder()
    .setTitle("Steam Links")
    .setColor(conflict ? 0xffb64c : 0x72d8ff)
    .setDescription(`**${targetName}**\n\`${targetId}\``)
    .setTimestamp();
  if (!rows.length) embed.addFields({ name: "Linked Steam IDs", value: "No Steam IDs linked." });
  if (conflict) {
    embed.addFields({
      name: primaries.length ? "⚠️ Multiple primary Steam IDs" : "⚠️ No primary Steam ID",
      value: "1v1 is unavailable until an admin selects one primary account."
    });
  }
  const components = [];
  for (const row of rows) {
    const primary = Number(row.is_primary) === 1;
    const activity = row.games == null ? "" : "\n" + row.games + (row.games === 1 ? " game" : " games") +
      (row.last_played ? " · Last played <t:" + row.last_played + ":R>" : "");
    embed.addFields({ name: primary ? "🟢 Primary" : "⚪ Secondary", value: "`" + row.steam_id + "`" + activity });
    if (admin && (!primary || conflict)) {
      if (!components.length || components.at(-1).components.length === 3) components.push(new ActionRowBuilder());
      components.at(-1).addComponents(new ButtonBuilder()
        .setCustomId("steam-primary:" + targetId + ":" + row.steam_id)
        .setLabel("Make primary · " + row.steam_id.replace(/^STEAM_/, ""))
        .setStyle(ButtonStyle.Primary));
    }
  }
  return { embeds: [embed], components };
}

module.exports = {
  name: "steamids",
  description: "Show linked Steam IDs for a user",

  async execute(message, args = [], { steamLinks }) {
    try {
      let targetId;
      let targetName;

      if (message.mentions.users.size) {
        const user = message.mentions.users.first();
        targetId = user.id;
        targetName = user.username;
      } else if (args[0] && /^\d{17,20}$/.test(args[0])) {
        targetId = args[0];
        const player = await steamLinks.getPlayerName(targetId);
        targetName = player?.display_name ? `${player.display_name}` : targetId;
      } else {
        targetId = message.author.id;
        targetName = message.author.username;
      }

      await message.channel.send(await steamCard(steamLinks, targetId, targetName, isAdmin(message)));

    } catch (err) {
      console.error("[steamids]", err);
      await message.channel.send("❌ Failed to retrieve Steam IDs.");
    }
  },

  async handleInteraction(interaction, { steamLinks }) {
    if (!interaction.isButton() || !interaction.customId.startsWith("steam-primary:")) return;
    const privateReply = content => interaction.reply({ content, flags: MessageFlags.Ephemeral });
    if (!isAdmin(interaction)) return privateReply("Only admins can change the primary Steam ID.");
    const match = /^steam-primary:(\d{17,20}):(.+)$/.exec(interaction.customId);
    if (!match || !isValidSteamId(match[2])) return privateReply("Invalid Steam account selection.");
    const [, id, steamId] = match;
    await interaction.deferUpdate();
    const { changes } = await steamLinks.setPrimary(id, steamId);
    const player = await steamLinks.getPlayerName(id);
    await interaction.editReply(await steamCard(steamLinks, id, player?.display_name || id, true));
    await interaction.followUp({
      content: changes ? "Primary Steam ID set to `" + steamId + "`." : "That account is no longer linked. Nothing changed.",
      flags: MessageFlags.Ephemeral
    });
  }
};
