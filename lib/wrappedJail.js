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

function summarize(events, leaves) {
  const timeline = [...events, ...leaves.map(({ userId, leftAt }) => ({ userId, at: leftAt, type: "end" }))];
  const open = new Map();
  const totals = {};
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
    const elapsed = Math.min(at, END) - Math.max(stay.start, START);
    if (elapsed > 0) totals[userId] = (totals[userId] || 0) + elapsed;
  }
  // Never substitute the original sentence length for a missing release.
  const seconds = {};
  let total = 0;
  for (const [id, ms] of Object.entries(totals)) {
    seconds[id] = Math.ceil(ms / 1000);
    total += seconds[id];
  }
  if (total) seconds.community = total;
  return seconds;
}

module.exports = { jailEvent, summarize };
