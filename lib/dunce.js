"use strict";

const { escapeMarkdown } = require("discord.js");
const queries = new WeakMap();

function storage(db) {
  if (!queries.has(db)) {
    db.exec("CREATE TABLE IF NOT EXISTS dunces (player_id TEXT PRIMARY KEY, reason TEXT NOT NULL)");
    queries.set(db, {
      list: db.prepare("SELECT player_id, reason FROM dunces ORDER BY rowid DESC"),
      get: db.prepare("SELECT reason FROM dunces WHERE player_id = ?"),
      add: db.prepare("INSERT INTO dunces VALUES (?, ?)"),
      clear: db.prepare("DELETE FROM dunces WHERE player_id = ?"),
    });
  }
  return queries.get(db);
}

function dunceLines(db, guild) {
  const cap = hat(guild);
  return storage(db).list.all().map(({ player_id, reason }) =>
    `${cap} <@${player_id}> — ${escapeMarkdown(reason)}`);
}

function toggleDunce(db, id, reason) {
  const store = storage(db);
  const previous = store.get.get(id);
  if (previous) {
    store.clear.run(id);
    return `is no longer a dunce! (original reason: ${escapeMarkdown(previous.reason)})`;
  }
  if (!reason || reason.length > 120) return null;
  store.add.run(id, reason);
  return `is a dunce! Reason: ${escapeMarkdown(reason)}`;
}

async function ensureDunceEmoji(client) {
  if (process.env.DUNCE_EMOJI) return;
  const manager = client.application.emojis;
  const existing = await manager.fetch();
  if (!existing.some(e => e.name === "tfcdunce")) {
    await manager.create({ name: "tfcdunce", attachment: require("node:path").join(__dirname, "../assets/dunce.png") });
  }
}

function hat(guild) {
  const appEmoji = guild?.client?.application?.emojis?.cache.find(e => e.name === "tfcdunce");
  const emoji = guild?.emojis?.cache?.find(e => /^dunce(_?hat|_?cap)?$/i.test(e.name));
  return process.env.DUNCE_EMOJI || appEmoji?.toString() || emoji?.toString() || "[DUNCE]";
}

function reasonFor(elo, id) {
  return elo?.db?.exec && storage(elo.db).get.get(String(id))?.reason;
}

function queueName(elo, guild, id, name, emblems, limit = Infinity) {
  const reason = reasonFor(elo, id);
  if (!reason) return (emblems.get(String(id)) || "") + name;
  const line = `${hat(guild)} ${name} — ${escapeMarkdown(reason)}`;
  return line.length < limit ? line : line.slice(0, limit - 2) + "…";
}

function teamName(elo, guild, id, name) {
  return reasonFor(elo, id) ? `${hat(guild)} ${name}` : name;
}

module.exports = { dunceLines, ensureDunceEmoji, toggleDunce, queueName, teamName };
