"use strict";

const WEEK = 7 * 24 * 60 * 60 * 1000;
const SUFFIX = " 🤡";

async function enforce(member, history, entry) {
  if (!entry || entry.expiresAt <= Date.now() || (entry.marked && member.nickname === entry.marked)) return;
  if (member.joinedTimestamp && member.joinedTimestamp !== entry.joinedAt) return;

  // Remember the latest choice, including clearing a nickname, without extending the week.
  const original = member.nickname?.replace(/(?: 🤡)+$/u, "") || null;
  const name = original || member.user.displayName || member.displayName;
  const base = name.slice(0, 32 - SUFFIX.length).replace(/[\uD800-\uDBFF]$/, "").trimEnd();
  const marked = base + SUFFIX;
  if (entry.original !== original || entry.marked !== marked) {
    history.setRejoin({ ...entry, original, marked });
  }
  if (member.nickname !== marked) await member.setNickname(marked, "Returning member — one week");
}

async function markReturn(member, history) {
  if (member.user.bot) return;
  const guildId = member.guild.id;
  const userId = member.id;
  const joinedAt = member.joinedTimestamp || Date.now();
  if (!history.forUser(guildId, userId).length) return;
  await enforce(member, history, { guildId, userId, joinedAt, expiresAt: joinedAt + WEEK });
}

async function expireReturns(client, history, checkActive = false) {
  for (const entry of history.rejoins()) {
    if (!checkActive && entry.expiresAt > Date.now()) continue;
    const guild = client.guilds.cache.get(entry.guildId);
    if (!guild?.available) continue;
    try {
      const member = await guild.members.fetch({ user: entry.userId, force: true });
      if (history.rejoin(entry.guildId, entry.userId) !== entry) continue;
      if (member.joinedTimestamp === entry.joinedAt && entry.expiresAt > Date.now()) {
        await enforce(member, history, entry);
        continue;
      }
      if (member.joinedTimestamp === entry.joinedAt && member.nickname === entry.marked) {
        await member.setNickname(entry.original, "Returning member week complete");
      }
      history.setRejoin(entry, true);
    } catch (error) {
      if (error.code === 10007) history.setRejoin(entry, true);
      else console.error("[rejoin] Could not sync nickname", entry.userId, error);
    }
  }
}

function register(client, history) {
  client.on("guildMemberAdd", member => markReturn(member, history)
    .catch(error => console.error("[rejoin] Could not mark member", member.id, error)));
  client.on("guildMemberUpdate", async (previous, member) => {
    if (previous.nickname === member.nickname) return;
    try {
      await enforce(member, history, history.rejoin(member.guild.id, member.id));
    } catch (error) {
      console.error("[rejoin] Could not reapply nickname", member.id, error);
    }
  });
  client.once("clientReady", () => {
    // Reconcile missed edits on startup and every 15 minutes. Check expiry every minute.
    let tick = 0;
    async function sweep() {
      try { await expireReturns(client, history, tick++ % 15 === 0); }
      catch (error) { console.error("[rejoin] Expiration check failed", error); }
      setTimeout(sweep, 60000).unref();
    }
    void sweep();
  });
}

module.exports = { register, markReturn, expireReturns };
