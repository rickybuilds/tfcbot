// commands/help.js
"use strict";

const { EmbedBuilder } = require("discord.js");
const { isAdmin, isRunner } = require("../lib/guards");

function register(reg, { config }) {
  reg.set("help", async (message) => {
    const admin = isAdmin(message);

    // Clean pickup channel
    if (message.channel?.id === config.channels.pickup) {
      try { await message.delete().catch(() => {}); } catch {}
    }

    const emb = new EmbedBuilder()
      .setColor(0x57f287)
      .setTitle("NoNamePickups — Command List")
      .setDescription("Here are the available commands:")
      .setTimestamp();

    // Player Commands
    emb.addFields({
      name: "🎮 Player Commands",
      value:
        "`!add` / `++` — Join the regular pickup queue\n" +
        "`!steal` — Take a random non-voter's spot in the last 30s of the server vote\n" +
        "`!addadl` / `++adl` / `**` — Join the ADL (Attack & Defend) queue\n" +
        "`!addoff` / `++off` — Join the next pickup as full-time offense (doesn’t fill the queue, no map vote, no Elo)\n" +
        "`!remove` / `--` — Leave the current queue\n" +
        "`!removeoff` / `--off` — Leave full-time offense\n" +
        "`!status` — Show current queue status\n" +
        "`!notice` — Ping @TFCPlayer role when queue ≥ 5\n" +
        "`!admin` — Ping admin role for assistance\n" +
        "`!botch` — Visit the coolest dude page\n" +
        "`!selfdestruct` — Trigger the owner-only fake self-destruct prank\n" +
        "`!timeleft` — Show current map and time left on the active server\n" +  // ✅ added here
        "`!maplist` — Shows current maplist\n",
    }, {
      name: "Player Stats & Maps",
      value:
        "`!ranks` — Display Elo rank bands\n" +
        "`!elo` — DM you your current Elo stats\n" +
        "`!elowith <name>` — Shared Elo stats with a player\n" +
        "`!eloagainst <name>` — Head-to-head Elo comparison\n" +
        "`!permapelo` — Per-map Elo & W/L/T stats (DM)\n" +
        "`!elocsv` — Export your Elo history as CSV\n" +
        "`!tfcmap <mapname>` — Check if a map exists on mrclan/tfcmaps.net",
    });


    if (config.predictionsEnabled) emb.addFields({
      name: "Private Match Predictions",
      value: "Use Blue / Team 1, Red / Team 2 or Tie on the match card. New games start your maximum at 100 points, increasing by 10 per settled game you bet on, up to 500. My Bet privately shows your pick, points and applicable limit. Edit/cancel before closure. All eight confirmed starts the full two-minute window. Participants cannot bet.",
    });
    emb.addFields({name:"Your Prediction Bank",value:"`!bank` or `!points` — privately DM your points, betting and loan limits, loan balance, last five bets and player rewards from your last five settled prediction games. The bot deletes the command in servers when permitted. Available even with predictions disabled."});
    if(config.pointGamesEnabled) emb.addFields({name:"Point Games",value:`${config.channels?.casino ? `Use !casino in <#${config.channels.casino}> to open the Casino Activity.` : "Casino channel is not configured."} Play Craps, Blackjack, Roulette, Keno, Baccarat, Coin Flip, or Duels. !give @player <points> shares available points.`});
    if(config.predictionsOwnerId&&String(message.author.id)===config.predictionsOwnerId)emb.addFields({
      name:"Prediction Owner Controls",
      value:"`!pred unresolved` privately lists unfinished prediction games. The owner can use `!pred reopen <matchId>` and confirm by DM to reopen a verified pregame match with existing bets. Use `!pred status <matchId>` for details and `!pred audit <matchId|userId>` for history. `!pred settle <matchId> <blue|red|tie> <reason>` recovers a reviewed game matching its completed official report, after private confirmation. `!loan @player <points>` offers a loan up to 25% of settled casino wagers for the player to accept, with 10% interest; 10% of winning profit (rounded down to whole points) automatically repays the loan. These remain available with predictions disabled.",
    });

    if (!admin && isRunner(message, config)) {
      emb.addFields({
        name: "Runner Commands",
        value: [
          "`!fv` — Start map/server vote",
          "`!cancelvote` / `!requeue` — Cancel voting and restore the saved queue",
          "`!addplayer @user` — Add a player to the pickup queue",
          "`!unlock <matchId>` — Unlock a stuck server in the maps channel",
          "`!shuffle <matchId> [#]` — Apply the next or a numbered team split",
          "`!sub <old> <new> [matchId]` — Replace a player in a match",
          "`!clear` — Reset queue and cancel votes in pickup",
          "`!kick @user` — Remove a player from the queue",
          "`!rcon <server> <command>` — Run a game-server console command",
        ].join("\n"),
      });
    }

    // ---------------- Admin Commands ----------------
    if (admin) {
      if (config.pointGamesEnabled) emb.addFields({ name: "⚙️ Casino Admin", value: "`!fixbj` — Cancel the open blackjack table in this channel and refund all outstanding wagers." });
      emb.addFields(
        {
          name: "⚙️ Queue & Match Control",
          value:
            "`!clear` — Reset queue + cancel votes\n" +
            "`!addplayer @user` / `!removeplayer @user` — Manage queue manually\n" +
            "`!addcap @user` — Add or mark a player as captain (max 2)\n" +
            "`!dunces [page]` — List current dunces and reasons\n" +
            "`!left @user | ID [page]` — Show recorded server departures\n" +
            "`!dunce @user <reason>` — Repeat without a reason to clear\n" +
            "`!kick @user` — Kick player from queue\n" +
            "`!fv` — Start map/server vote\n" +
            "`!cancelvote` — Cancel active vote\n" +
            "`!requeue` — Reset and rebuild queue\n" +
            "`!report <id> (blue|red|tie)` — Report match result\n" +
            "`!fixreport <id> (blue|red|tie)` — Correct match result\n" +
            "`!delmatch <id>` — Delete match and revert Elo\n" +
            "`!shuffle <matchId> [#]` — Apply the next or a numbered Elo scenario\n" +
            "`!setmap <matchId> <map>` — Manually correct the map name\n" +
            "`!unlock <matchId>` — Force-unlock a stuck server",
        },
        {
          name: "📈 Elo Management",
          value:
            "`!searchelo <name>` — Search player Elo\n" +
            "`!bumpelo @user <delta>` — Adjust Elo (e.g. -15 or +10)\n" +
            "`!allelo` — List all users’ Elo ratings\n" +
            "`!deluser <discordId>` — Remove user from Elo DB\n",
        },
        {
          name: "🚫 Moderation & Jail",
          value:
            "`!ban @user <games> [reason]` — Temporary ban (x games)\n" +
            "`!permaban @user` — Permanent ban (adds permaban role)\n" +
            "`!rule8 @user` — Transfer 1 Elo and record a Rule 8 infraction\n" +
            "`!rule8clear @user` — Clear the most recent Rule 8 infraction\n" +
            "`!unban @user` — Remove active ban / restore permissions\n" +
            "`!reducejail @user <duration> <reason>` — Reduce remaining jail time (e.g. 6h good behaviour)\n" +
            "`!unjail @user` — Restore roles to a jailed player\n" +
            "`!listbans` — Show active game bans",
        },
        {
          name: "🗺️ Map Management",
          value:
            "`!addmap <map> <mirvs> <tier>` — Add map to CTF pool\n" +
            "`!mapedit <#> <map> <mirvs> <tier>` — Edit map entry\n" +
            "`!mapdel <#>` / `!mapremove <#>` — Delete map\n" +
            "`!maplist` — List all CTF maps\n" +
            "`!adladdmap <map> <mirvs>` — Add map to ADL pool\n" +
            "`!adlmapedit <#> <map> <mirvs>` — Edit ADL map entry\n" +
            "`!adlmapdel <#>` / `!adlmapremove <#>` — Delete ADL map\n" +
            "`!adlmaplist` — List all ADL maps",
        },
        {
          name: "🖥️ Server & RCON",
          value:
            "`!rcon <server> <command>` — Run RCON command\n" +
            "`!timeleft [server]` — Show live match map/timeleft info",
        }
      );
    }

    // ---------------- DM Send ----------------
    try {
      await message.author.send({ embeds: [emb] });
    } catch {
      // ignore if DMs closed
    }
  });
}

module.exports = { register };
