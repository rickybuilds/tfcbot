"use strict";

const fs = require("node:fs");
const { jailEvent, jailRankings } = require("./wrappedJail");

function parseLeave(message) {
  const embed = message.embeds.find(e => e.title === "🚪 Member Left Server");
  const userId = embed?.description?.match(/^<@!?(\d+)>/)?.[1];
  if (!userId) return null;
  const time = name => {
    const field = embed.fields.find(f => f.name === name);
    return Number(field?.value.match(/<t:(\d+)/)?.[1]) * 1000 || null;
  };
  return {
    guildId: message.guildId, userId, tag: embed.author?.name || null,
    joinedAt: time("Joined"), leftAt: time("Left") || message.createdTimestamp,
    auditMessageId: message.id,
  };
}

function createHistory(file = "leave.json") {
  let data;
  function load() {
    if (data) return data;
    const saved = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : { leaves: [] };
    if (!Array.isArray(saved.leaves)) throw new Error("Invalid leave.json");
    return (data = saved);
  }
  function save() {
    fs.writeFileSync(file + ".tmp", JSON.stringify(data, null, 2) + "\n");
    fs.renameSync(file + ".tmp", file);
  }
  function record(event) {
    load().leaves.push(event);
    delete data.rejoins?.[event.guildId + ":" + event.userId];
    save();
  }

  async function importAudit(channel, botId) {
    const permissions = channel.permissionsFor?.(botId);
    if (permissions && !permissions.has(["ViewChannel", "ReadMessageHistory"])) {
      throw new Error("Missing permission to read audit channel history");
    }
    const history = load();
    // Previous imports only tracked departures. Scan older messages once for jail history.
    const resume = history.auditChannelId === channel.id && history.jailEvents;
    const checkpoint = resume ? history.lastMessageId : null;
    const events = resume ? { ...history.jailEvents } : {};
    const seen = new Set(history.leaves.map(e => e.auditMessageId).filter(Boolean));
    let newest, before, count = 0;
    // Walk newest to oldest. Only advance the checkpoint after a complete scan.
    scan: while (true) {
      const page = await channel.messages.fetch({ limit: 100, before, cache: false });
      if (!page.size) break;
      newest ??= page.first().id;
      for (const message of page.values()) {
        if (checkpoint && BigInt(message.id) <= BigInt(checkpoint)) break scan;
        if (message.author.id !== botId || seen.has(message.id)) continue;
        const jail = jailEvent(message);
        if (jail) events[message.id] = jail;
        const event = parseLeave(message);
        if (!event) continue;
        // The old embed records seconds, while live events retain milliseconds.
        const live = history.leaves.find(e => !e.auditMessageId && e.guildId === event.guildId &&
          e.userId === event.userId && Math.floor(e.leftAt / 1000) === Math.floor(event.leftAt / 1000));
        if (live) live.auditMessageId = message.id;
        else {
          history.leaves.push(event);
          count++;
        }
        seen.add(message.id);
      }
      before = page.last().id;
      if (page.size < 100) break;
    }
    history.jailEvents = events;
    history.auditChannelId = channel.id;
    history.lastMessageId = newest || checkpoint || null;
    save();
    return count;
  }
  function jailStats(guildId) {
    return jailRankings(Object.values(load().jailEvents || {}), data.leaves.filter(e => e.guildId === guildId));
  }
  function forUser(guildId, userId) {
    return load().leaves
      .filter(e => e.guildId === guildId && e.userId === userId)
      .sort((a, b) => b.leftAt - a.leftAt);
  }
  function rejoin(guildId, userId) {
    return load().rejoins?.[guildId + ":" + userId];
  }
  function rejoins() {
    return Object.values(load().rejoins || {});
  }
  function setRejoin(entry, remove = false) {
    const active = load().rejoins ??= {};
    const key = entry.guildId + ":" + entry.userId;
    if (remove) {
      if (active[key] !== entry) return;
      delete active[key];
    } else active[key] = entry;
    save();
  }
  return { record, importAudit, jailStats, forUser, rejoin, rejoins, setRejoin };
}

module.exports = { createHistory };
