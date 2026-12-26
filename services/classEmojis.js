"use strict";

const path = require("node:path");

// Rendered from nonamepickup-web's LivePage .classPortrait at 4x.
const tags = {
  scout: "SCT", sniper: "SNP", soldier: "SOL", demoman: "DEM", medic: "MED",
  heavy: "HW", pyro: "PYR", spy: "SPY", engineer: "ENG", civilian: "CIV",
};
const portraits = new Map();

function classTag(role) {
  if (typeof role !== "string") return;
  const key = role.toLowerCase();
  if (key === "hwguy" || key === "heavyweapons") return tags.heavy;
  if (Object.hasOwn(tags, key)) return tags[key];
}

function classBadge(tag) {
  return portraits.get(tag) ?? "`" + (tag ?? "—") + "`";
}

async function registerClassEmojis(application) {
  const manager = application.emojis;
  const existing = await manager.fetch();
  for (const [role, tag] of Object.entries(tags)) {
    const name = "tfc_" + role;
    try {
      const emoji = existing.find(item => item.name === name) ?? await manager.create({
        name,
        attachment: path.join(__dirname, "../assets/class-emojis", role + ".png"),
      });
      portraits.set(tag, emoji.toString());
    } catch (error) {
      console.warn("[class emojis] Failed to register", name, error.message);
    }
  }
}

module.exports = { classTag, classBadge, registerClassEmojis };
