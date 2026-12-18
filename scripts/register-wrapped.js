// Explicit post-approval guild registration. Never replace the command collection.
require("dotenv").config();
const { REST, Routes } = require("discord.js");
const { command } = require("../commands/wrapped");

async function register() {
  const guild = process.env.WRAPPED_GUILD_ID;
  if (!/^\d{17,20}$/.test(guild) || !process.env.DISCORD_TOKEN)
    throw Error("Configure WRAPPED_GUILD_ID and DISCORD_TOKEN");
  const rest = new REST({ version: "10" }).setToken(process.env.DISCORD_TOKEN);
  const app = await rest.get(Routes.oauth2CurrentApplication());
  await rest.post(Routes.applicationGuildCommands(app.id, guild), {
    body: command.toJSON(),
  });
}
register().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
