"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const dotenv = require("dotenv");
const { ChannelType } = require("discord.js");

function channelIds(env = process.env, read = fs.readFileSync) {
  function source(team) {
    const override = env[team.toUpperCase() + "_VOICE_CHANNEL_ID"]?.trim();
    if (override) return override;
    // Parse in isolation: never merge another bot's DISCORD_TOKEN into process.env.
    const file = path.resolve(__dirname, "..", ".env." + team);
    return dotenv.parse(read(file)).VOICE_CHANNEL_ID;
  }
  const ids = [source("blue"), source("red"), env.POSTGAME_VOICE_CHANNEL_ID?.trim() || "1427086019169222686"];
  if (new Set(ids).size !== 3 || !ids.every(id => /^\d{17,20}$/.test(id))) {
    throw new Error("Expected three distinct voice channel IDs");
  }
  return ids;
}

function rosterOnly(db, matchId) {
  const other = db.prepare("SELECT 1 FROM matches WHERE status='in_progress' AND match_id<>? LIMIT 1").get(matchId);
  if (!other) return null;
  const row = db.prepare("SELECT blue_ids,red_ids,offense_ids FROM matches WHERE match_id=?").get(matchId);
  if (!row) return new Set();
  const extra = JSON.parse(row.offense_ids || "{}");
  return new Set([...JSON.parse(row.blue_ids), ...JSON.parse(row.red_ids),
    ...(extra.blue || []), ...(extra.red || [])].map(String));
}

function createReunion(client, db, { load = channelIds, wait = delay } = {}) {
  let channels;
  try {
    channels = load().map(id => client.channels.cache.get(id));
    if (!channels.every(c => c?.type === ChannelType.GuildVoice && c.guild === channels[0].guild)) {
      throw new Error("Blue, Red and postgame must be accessible voice channels in the same guild");
    }
  } catch (err) {
    console.warn("[reunion] Disabled:", err.message);
    return undefined;
  }
  const [blue, red, destination] = channels;
  const guild = destination.guild;
  const sources = new Set([blue.id, red.id]);
  console.log("[reunion] Ready:", blue.id, red.id, "->", destination.id);

  return async function reunite(matchId) {
    const eligible = rosterOnly(db, matchId);
    const attendees = [];
    for (const voice of guild.voiceStates.cache.values()) {
      if (!sources.has(voice.channelId) || voice.member?.user.bot || (eligible && !eligible.has(voice.id))) continue;
      attendees.push({ id: voice.id, channelId: voice.channelId, sessionId: voice.sessionId });
    }
    if (!attendees.length) return;
    await wait(10000);
    const roster = eligible || rosterOnly(db, matchId);
    let moved = 0;
    for (const { id, channelId, sessionId } of attendees) {
      if (roster && !roster.has(id)) continue;
      try {
        const member = guild.members.cache.get(id) || await guild.members.fetch(id);
        const current = guild.voiceStates.cache.get(id);
        if (member.user.bot || current?.channelId !== channelId || current.sessionId !== sessionId) continue;
        await member.voice.setChannel(destination.id, "Postgame reunion for " + matchId);
        moved++;
      } catch (err) {
        console.warn("[reunion] Could not move", id, err.message);
      }
    }
    console.log("[reunion]", matchId, "moved", moved, "to", destination.id);
  };
}

module.exports = { channelIds, createReunion };
