"use strict";

const WEEK = 7 * 24 * 60 * 60 * 1000;
const SUFFIX = " 🤡";

async function markReturn(member, history) {
  if (member.user.bot) return;
  const guildId = member.guild.id;
  const userId = member.id;
  const joinedAt = member.joinedTimestamp || Date.now();
  if (!history.forUser(guildId, userId).length || member.displayName.endsWith(SUFFIX)) return;
  const base = member.displayName.slice(0, 32 - SUFFIX.length).replace(/[\uD800-\uDBFF]$/, "").trimEnd();
  const entry = { guildId, userId, joinedAt, original: member.nickname ?? null,
    marked: base + SUFFIX, expiresAt: joinedAt + WEEK };
  if (entry.expiresAt <= Date.now()) return;
  // Save before changing Discord so a restart can't strand the temporary nickname.
  history.setRejoin(entry);
  await member.setNickname(entry.marked, "Returning member — one week");
}

async function expireReturns(client, history) {
  for (const entry of history.rejoins()) {
    if (entry.expiresAt > Date.now()) continue;
    const guild = client.guilds.cache.get(entry.guildId);
    if (!guild?.available) continue;
    try {
      const member = await guild.members.fetch({ user: entry.userId, force: true });
      if (member.joinedTimestamp === entry.joinedAt && member.nickname === entry.marked) {
        await member.setNickname(entry.original, "Returning member week complete");
      }
      history.setRejoin(entry, true);
    } catch (error) {
      if (error.code === 10007) history.setRejoin(entry, true);
      else console.error("[rejoin] Could not restore nickname", entry.userId, error);
    }
  }
}

function register(client, history) {
  client.on("guildMemberAdd", member => markReturn(member, history)
    .catch(error => console.error("[rejoin] Could not mark member", member.id, error)));
  client.once("clientReady", () => {
    async function sweep() {
      try { await expireReturns(client, history); }
      catch (error) { console.error("[rejoin] Expiration check failed", error); }
      setTimeout(sweep, 60000).unref();
    }
    void sweep();
  });
}

module.exports = { register, markReturn, expireReturns };
