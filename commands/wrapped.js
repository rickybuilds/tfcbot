const {
  SlashCommandBuilder,
  MessageFlags,
  ButtonBuilder,
  ButtonStyle,
  ActionRowBuilder,
} = require("discord.js");

const command = new SlashCommandBuilder()
  .setName("wrapped")
  .setDescription("Relive a NoName PUGs season")
  .addUserOption((o) => o.setName("player").setDescription("Default: you"))
  .addIntegerOption((o) =>
    o
      .setName("year")
      .setDescription("Default: latest archive")
      .setMinValue(2026)
      .setMaxValue(9999),
  )
  .addBooleanOption((o) =>
    o.setName("community").setDescription("Watch the whole server's year"),
  )
  .addBooleanOption((o) =>
    o
      .setName("public")
      .setDescription("Post your own or the community card in this channel"),
  );

async function handle(i) {
  if (!i.isChatInputCommand() || i.commandName !== command.name) return;
  if (
    (process.env.SEASON26_MODE ? !require("./season2026").active() : process.env.WRAPPED_RELEASE !== "approved") ||
    Date.now() < Date.parse("2027-01-01T00:00:00-05:00")
  )
    return i.reply({
      content: "Wrapped is not open yet.",
      flags: MessageFlags.Ephemeral,
    });
  const id = i.options.getBoolean("community")
    ? "community"
    : (i.options.getUser("player") || i.user).id;
  const publish =
    i.options.getBoolean("public") && (id === "community" || id === i.user.id);
  await i.deferReply(publish ? {} : { flags: MessageFlags.Ephemeral });
  try {
    const base = new URL(
      process.env.WRAPPED_ORIGIN || "https://nonamepickup.servehalflife.com",
    );
    const signal = AbortSignal.timeout(8000);
    const fetchFile = async (path, type) => {
      const r = await fetch(new URL("/api/wrapped/" + path, base), {
        signal,
        redirect: "error",
      });
      if (!r.ok || !r.headers.get("content-type")?.includes(type))
        throw Error("Unavailable");
      return r;
    };
    const year = String(
      i.options.getInteger("year") ||
        (await (await fetchFile("years.json?id=" + id, "json")).json())
          .years[0],
    );
    if (!/^\d{4}$/.test(year)) throw Error("Invalid archive");
    const image = await fetchFile(year + "/" + id + ".png", "image/png");
    const attachment = Buffer.from(await image.arrayBuffer());
    const story = new URL(process.env.SEASON26_MODE ? "/wrapped.html" : "/v3/wrapped.html", base);
    story.search = new URLSearchParams({ year, id });
    if (!publish && id === i.user.id && year === "2026") story.searchParams.set("journey", "1");
    await i.editReply({
      content: "**NoName PUGs • Wrapped " + year + "**",
      files: [{ attachment, name: "NoName-" + year + ".png" }],
      components: [
        new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setLabel("Play Wrapped")
            .setStyle(ButtonStyle.Link)
            .setURL(story.href),
        ),
      ],
      allowedMentions: { parse: [] },
    });
  } catch {
    await i.editReply(
      "No Wrapped card available right now. Try another year or the community recap.",
    );
  }
}
module.exports = { command, handle };
