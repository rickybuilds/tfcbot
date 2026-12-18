require("dotenv").config();
const { REST, Routes, ApplicationCommandType } = require("discord.js");
const { name } = require("../services/translation");

async function main() {
  const guild = process.env.TRANSLATION_GUILD_ID;
  if (!/^\d{17,20}$/.test(guild) || !process.env.DISCORD_TOKEN)
    throw new Error("Missing configuration");
  const rest = new REST({ version: "10" }).setToken(process.env.DISCORD_TOKEN);
  const app = await rest.get(Routes.oauth2CurrentApplication());
  const route = Routes.applicationGuildCommands(app.id, guild);
  const type = ApplicationCommandType.Message;
  if (process.argv[2] === "--remove") {
    const command = (await rest.get(route)).find(c => c.type === type && c.name === name);
    if (command) await rest.delete(Routes.applicationGuildCommand(app.id, guild, command.id));
    console.log("Translation command removed");
  } else {
    await rest.post(route, { body: { name, type } });
    console.log("Translation command registered");
  }
}

main().catch(() => {
  console.error("Check Discord token, guild ID and application command permissions.");
  process.exitCode = 1;
});
