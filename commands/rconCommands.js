"use strict";

const { isRunner } = require("../lib/guards");

const { runRconCommand } = require("../services/rconClient");
const { getStoredPlayerName } = require("../lib/util");
const { calculateMatchScores, getTeamStartPlan } = require("../lib/teamStart");
const { EmbedBuilder, escapeMarkdown } = require("discord.js");
const servers = require("../config/rcon");

const FORBIDDEN = ["quit", "exit", "restart"];
const publicServerEntries = () =>
  Object.entries(servers).filter(([, cfg]) => !cfg.trackingOnly);

const classTags = {
  scout: "SCT", sniper: "SNP", soldier: "SOL", demoman: "DEM", medic: "MED",
  hwguy: "HW", pyro: "PYR", spy: "SPY", engineer: "ENG", civilian: "CIV",
};

function classTag(role) {
  const key = typeof role === "string" && role.toLowerCase();
  return Object.hasOwn(classTags, key) ? classTags[key] : undefined;
}

async function queueClasses(match, serverKey) {
  try {
    const response = await fetch("https://nonamepickup.servehalflife.com/api/queue", {
      signal: AbortSignal.timeout(2000),
    });
    if (!response.ok) return;
    const { liveMatches } = await response.json();
    if (!Array.isArray(liveMatches)) return;
    return liveMatches.find(live =>
      live?.active === true && live.serverKey === serverKey &&
      live.match_id === match.matchId && live.map === match.map &&
      live.round === (match.half ?? 0) + 1
    )?.playerClasses;
  } catch {
    // A slow or unavailable website must not block the Discord scoreboard.
    return;
  }
}

async function rosterFields(match, elo, guild, serverKey) {
  let teams = match.teams;
  // Substitutions update the stored match after the initial teams are armed.
  try {
    const row = elo?.db?.prepare("SELECT blue_ids, red_ids FROM matches WHERE match_id=?").get(match.matchId);
    if (row) teams = { blue: JSON.parse(row.blue_ids), red: JSON.parse(row.red_ids) };
  } catch {
    // Keep the clock available even when the stored roster is unavailable.
  }
  const sides = ["blue", "red"];
  const missing = sides.some(side => Array.isArray(teams?.[side]) &&
    teams[side].some(id => !classTag(match.playerClasses?.[id])));
  const fallback = missing && !match.done && !match.mapInterrupted && (match.half ?? 0) < 2
    ? await queueClasses(match, serverKey)
    : undefined;
  return sides.flatMap((side, index) => {
    const ids = teams?.[side];
    if (!Array.isArray(ids) || !ids.length) return [];
    const lines = ids.map(id => {
      const name = getStoredPlayerName(elo, id, guild?.members.cache.get(String(id))?.displayName)
        .replace(/\s+/g, " ").trim();
      const chars = Array.from(name);
      const short = chars.length > 14 ? chars.slice(0, 13).join("") + "…" : name;
      const tag = classTag(match.playerClasses?.[id]) ?? classTag(fallback?.[id]) ?? "—";
      return "`" + tag + "` " + escapeMarkdown(short);
    });
    return [{
      name: index ? "🔴 Team 2" : "🔵 Team 1",
      value: lines.join("\n"),
      inline: true,
    }];
  });
}

module.exports = {
  name: "rcon",
  description: "RCON utilities: !rcon <server> <command>",

  async execute(message, args, deps) {
    const { config } = deps;
    let requestedServer = null;
    let command = null;

    if (args.length >= 2) {
      requestedServer = String(args[0]).toLowerCase();
      command = args.slice(1).join(" ");
    } else if (args.length === 1) {
      command = args[0];
    }

    if (!command) return message.reply("Usage: !rcon <server> <command>");
    const cmdLower = command.trim().toLowerCase();

    /* ---------------------------------------------------------------------- */
    /* 🕒 Special case: !timeleft                                             */
    /* ---------------------------------------------------------------------- */
    if (cmdLower === "timeleft") {
      const allowedChannels = [
        String(config.channels.pickup || ""),
        String(config.channels.maps || ""),
        String(config.channels.recap || "")
      ].filter(Boolean);

      if (!allowedChannels.includes(String(message.channel.id)))
        return message.channel.send("🚫 You can’t use !timeleft in this channel.");

      try {
        const { armed } = require("../services/autoRecap");
        if (requestedServer) {
          return module.exports.runForServer(message, requestedServer, deps, armed.get(requestedServer));
        }

        if (armed.size) {
          const embeds = [];
          for (const [key, match] of armed) {
            if (!servers[key] || servers[key].trackingOnly) continue;
            const embed = await module.exports.runForServer(message, key, deps, match, true);
            if (embed) embeds.push(embed);
          }
          if (embeds.length) return message.channel.send({ embeds });
          return message.channel.send("Timeleft is unavailable for the armed matches.");
        }

        // 🧩 Case 3: nothing armed → show all live servers
        console.log("[!timeleft] No armed matches found, showing all servers");
        const embeds = [];
        for (const [srvKey, srvCfg] of publicServerEntries()) {
          try {
            const rawStatus = await runRconCommand(srvKey, "status").catch(() => "");
            const rawTime = await runRconCommand(srvKey, "mp_timeleft").catch(() => "Unknown");

            let mapName = "Unknown";
            const mapLine = String(rawStatus || "")
              .split("\n")
              .find(l => l.toLowerCase().includes("map"));
            if (mapLine) {
              const parts = mapLine.split(":");
              if (parts.length > 1) mapName = parts[1].trim().split(/\s+/)[0];
            }

            const embed = new EmbedBuilder()
              .setColor(0x57f287)
              .setTitle(`🟢 ${srvCfg.name}`)
              .addFields([
                { name: "🗺️ Map", value: `\`${mapName}\``, inline: true },
                { name: "⏱️ Timeleft", value: `\`${String(rawTime || "Unknown")}\``, inline: true }
              ])
              .setFooter({ text: "No active matches currently armed" })
              .setTimestamp();

            embeds.push(embed);
          } catch (err) {
            console.error(`[!timeleft fallback] Failed for ${srvKey}:`, err);
          }
        }

        return embeds.length
          ? message.channel.send({ embeds })
          : message.channel.send("❌ Could not fetch live map/timeleft info.");
      } catch (err) {
        console.error("[RCON ERROR]", err);
        return message.channel.send("❌ Failed to fetch timeleft info.");
      }
    }

    /* ---------------------------------------------------------------------- */
    /* ⚙️  Normal RCON commands                                              */
    /* ---------------------------------------------------------------------- */
    const rconRole = String(config.roles.admin || "");
    if (!(rconRole && message.member?.roles?.cache?.has(rconRole)) && !isRunner(message, config))
      return message.channel.send("🚫 No permission to use !rcon commands.");

    if (FORBIDDEN.includes(cmdLower))
      return message.channel.send("⚠️ Command ignored: that could restart or kill the TFC server.");

    try {
      const serverKey = requestedServer && servers[requestedServer] ? requestedServer : null;
      const targetServer = serverKey || publicServerEntries()[0]?.[0]; // fallback to first public server if none provided

      if (!targetServer) {
        return message.channel.send("❌ No public servers are configured.");
      }

      const result = await runRconCommand(targetServer, command);

      const embed = new EmbedBuilder()
        .setColor(0x57f287)
        .setTitle(`RCON Response — ${servers[targetServer].name}`)
        .addFields(
          { name: "Command", value: `\`${command}\`` },
          {
            name: "Result",
            value:
              typeof result === "string" && result.length
                ? result.slice(0, 1900)
                : "No response"
          }
        )
        .setTimestamp();

      return message.channel.send({ embeds: [embed] });
    } catch (err) {
      console.error("[RCON ERROR]", err);
      const errorEmbed = new EmbedBuilder()
        .setColor(0xff0000)
        .setTitle(`RCON Error — ${requestedServer || "unknown"}`)
        .setDescription("```" + (err?.message || "Unknown error") + "```")
        .setTimestamp();

      return message.channel.send({ embeds: [errorEmbed] });
    }
  },

  /* ---------------------------------------------------------------------- */
  /* 🧩 Helper: show timeleft for one server                                */
  /* ---------------------------------------------------------------------- */
  async runForServer(message, requestedServer, deps, armedMatch = null, returnEmbedOnly = false) {
    const { runRconCommand } = require("../services/rconClient");
    const { EmbedBuilder } = require("discord.js");
    const servers = require("../config/rcon");

    try {
      const serverCfg = servers[requestedServer];
      const readField = async (command) => {
        try {
          return await runRconCommand(requestedServer, command);
        } catch (err) {
          if (!armedMatch) throw err;
          console.warn(`[!timeleft] ${requestedServer} ${command} failed:`, err.message);
          return null;
        }
      };
      const rawMap = await readField("status");
      const rawTime = await readField("mp_timeleft");

      let mapName = armedMatch?.map || "Unknown";
      const mapLine = String(rawMap || "")
        .split("\n")
        .find(l => l.toLowerCase().includes("map"));
      if (mapLine) {
        const parts = mapLine.split(":");
        if (parts.length > 1) mapName = parts[1].trim().split(/\s+/)[0];
      }

      const embed = new EmbedBuilder()
        .setColor(0x57f287)
        .setTitle("⏱️ " + (rawTime || "Unknown").trim() + " · " + mapName)
        .setTimestamp();
      if (armedMatch) {
        const { half = 0, halfScores = [], team1Starts } = armedMatch;
        const completed = armedMatch.done || half >= 2;
        const round = completed ? "Completed" : `Round ${half + 1}`;
        let { totalBlue, totalRed } = calculateMatchScores(halfScores[0], halfScores[1], team1Starts);
        if (!completed) {
          const score = armedMatch.liveScore ?? (armedMatch.liveCaps || 0) * 10;
          const plan = getTeamStartPlan(team1Starts);
          const attack = half === 1 ? plan.round2 : plan.round1;
          if (attack.offenseTeam === "team1") totalBlue += score;
          else totalRed += score;
        }
        embed.setDescription(`**${round}** · Overall score: 🔵 **${totalBlue}** — 🔴 **${totalRed}**`)
          .addFields(...await rosterFields({ ...armedMatch }, deps.elo, message.guild, requestedServer))
          .setFooter({ text: serverCfg.name + " · #" + armedMatch.matchId });
      } else {
        embed.setFooter({ text: serverCfg.name });
      }

		if (returnEmbedOnly) return embed;
		return message.channel.send({ embeds: [embed] });

    } catch (err) {
      console.error("[runForServer error]", err);
      if (!returnEmbedOnly)
        return message.channel.send("❌ Failed to fetch timeleft info for that server.");
    }
  }
};
