require("dotenv").config();
const { REST, Routes, ApplicationCommandType } = require("discord.js");
const { name, spanishName } = require("../services/translation");

async function main() {
  const guild = process.env.TRANSLATION_GUILD_ID;
  if (!/^\d{17,20}$/.test(guild) || !process.env.DISCORD_TOKEN)
    throw new Error("Missing configuration");
  const rest = new REST({ version: "10" }).setToken(process.env.DISCORD_TOKEN);
  const app = await rest.get(Routes.oauth2CurrentApplication());
  const route = Routes.applicationGuildCommands(app.id, guild);
  const type = ApplicationCommandType.Message;
  const names = process.argv.includes("--spanish-only") ? [spanishName] : [name, spanishName];
  if (process.argv.includes("--remove")) {
    for (const command of await rest.get(route)) {
      if (command.type === type && names.includes(command.name))
        await rest.delete(Routes.applicationGuildCommand(app.id, guild, command.id));
    }
    console.log("Removed:", names.join(", "));
  } else {
    for (const commandName of names) {
      await rest.post(route, { body: { name: commandName, type } });
      console.log("Registered:", commandName);
    }
  }
}

main().catch(() => {
  console.error("Check Discord token, guild ID and application command permissions.");
  process.exitCode = 1;
});
