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

function roster(row) {
  const extra = JSON.parse(row.offense_ids || "{}");
  const lists = [JSON.parse(row.blue_ids), JSON.parse(row.red_ids), extra.blue ?? [], extra.red ?? []];
  if (!lists.every(Array.isArray)) throw new Error("Invalid roster for " + row.match_id);
  return new Set(lists.flat().map(String));
}

function eligiblePlayers(db, matchId) {
  const rows = db.prepare(`SELECT match_id,blue_ids,red_ids,offense_ids FROM matches
    WHERE match_id=? OR status='in_progress'`).all(matchId);
  const finished = rows.find(row => row.match_id === matchId);
  if (!finished) return new Set();
  const eligible = roster(finished);
  for (const other of rows) {
    if (other === finished) continue;
    for (const id of roster(other)) eligible.delete(id);
  }
  return eligible;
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
    const eligible = eligiblePlayers(db, matchId);
    const attendees = [];
    for (const voice of guild.voiceStates.cache.values()) {
      if (!eligible.has(voice.id) || !sources.has(voice.channelId) || voice.member?.user.bot) continue;
      attendees.push({ id: voice.id, channelId: voice.channelId, sessionId: voice.sessionId });
    }
    if (!attendees.length) return;
    await wait(10000);
    let moved = 0;
    for (const { id, channelId, sessionId } of attendees) {
      try {
        const member = guild.members.cache.get(id) || await guild.members.fetch(id);
        const current = guild.voiceStates.cache.get(id);
        if (member.user.bot || current?.channelId !== channelId || current.sessionId !== sessionId) continue;
        // The lineup or another pickup may have changed during the delay or an earlier move.
        if (!eligiblePlayers(db, matchId).has(id)) continue;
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
