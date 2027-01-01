"use strict";

// Wrapped uses New York calendar years. Both January boundaries are EST.
const ms = require("ms");
const START = Date.parse("2026-01-01T00:00:00-05:00");
const END = Date.parse("2027-01-01T00:00:00-05:00");

function jailEvent(message) {
  const text = message.content || "";
  const at = message.createdTimestamp;
  const event = (userId, type) => ({ userId, type, at });
  let match = /^⛓️? JAIL: <@!?\d+> jailed <@!?(\d+)> for (\S{1,100})/.exec(text);
  if (match) return { ...event(match[1], "start"), duration: ms(match[2]) };
  match = /^⚖️? RULE 8: <@!?\d+> issued an infraction to <@!?(\d+)>; .*; total (\d+)$/.exec(text);
  if (match && +match[2] > 0 && +match[2] % 5 === 0) return { ...event(match[1], "extend"), duration: (+match[2] / 5) * 86400000 };
  match = /^🔒 <@!?(\d+)> rejoined and was automatically \*\*re-jailed\*\*/.exec(text);
  if (match) return event(match[1], "return");
  match = /^✅ (?:MANUAL UNJAIL: <@!?\d+> unjailed |UNJAIL: )<@!?(\d+)>/.exec(text);
  if (match) return event(match[1], "end");
  match = /^JAIL REDUCTION: <@!?\d+> reduced <@!?(\d+)>'s sentence by .*; released immediately\. Previous release: /.exec(text);
  if (match) return event(match[1], "end");
  match = /^✅ Cleared the most recent Rule 8 infraction for <@!?(\d+)> .*The jail was also cleared\.$/.exec(text);
  if (match) return event(match[1], "end");
  // This is a watcher notification, not the departure time.
  match = /^🚪 User <@!?(\d+)> left the server while jailed/.exec(text);
  if (match) return event(match[1], "missing");
  return null;
}

function jailRankings(events, leaves) {
  const timeline = [...events, ...leaves.map(({ userId, leftAt }) => ({ userId, at: leftAt, type: "end" }))];
  const open = new Map();
  const totals = new Map();
  for (const { userId, type, at, duration } of timeline.sort((a, b) => a.at - b.at)) {
    const stay = open.get(userId);
    if (type === "return" || type === "start" || type === "extend") {
      // Don't bridge two sentences months apart if an earlier release went missing.
      // The expected deadline only helps distinguish overlaps, never supplies an end.
      const overlap = stay && type !== "return" && at <= stay.due;
      const due = type === "extend" && overlap ? stay.due : at;
      open.set(userId, {
        start: overlap ? stay.start : at,
        due: type === "return" ? Infinity : due + (duration || 0),
      });
      continue;
    }
    open.delete(userId);
    if (!stay || type !== "end") continue;
    if (at <= stay.start) continue;
    for (const [period, elapsed] of [
      ["all", at - stay.start],
      ["2026", Math.min(at, END) - Math.max(stay.start, START)],
    ]) {
      if (elapsed <= 0) continue;
      const key = period + ":" + userId;
      const row = totals.get(key) || { period, id: userId, stays: 0, elapsed: 0, longest: 0 };
      row.stays++;
      row.elapsed += elapsed;
      row.longest = Math.max(row.longest, elapsed);
      totals.set(key, row);
    }
  }
  return Array.from(totals.values(), ({ elapsed, longest, ...row }) => ({
    ...row, seconds: Math.ceil(elapsed / 1000), longest: Math.ceil(longest / 1000),
  }));
}

function wrappedTotals(rows) {
  const seconds = {};
  for (const row of rows) {
    if (row.period !== "2026") continue;
    seconds[row.id] = row.seconds;
    seconds.community = (seconds.community || 0) + row.seconds;
  }
  return seconds;
}

module.exports = { jailEvent, jailRankings, wrappedTotals };
