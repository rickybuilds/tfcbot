"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { validateReviewChannel } = require("../services/hltvReviewAlerts");

const channel = {
  guildId: "guild",
  isTextBased: () => true,
  isThread: () => false,
  permissionOverwrites: { cache: new Map() },
};
const disabled = { HLTV_REVIEW_PRIVACY_CHECK: "false" };

test("review privacy is enforced unless explicitly disabled", () => {
  for (const value of [undefined, "true", "typo"]) {
    assert.throws(() => validateReviewChannel(channel, { HLTV_REVIEW_PRIVACY_CHECK: value },
      new Set(["reviewer"]), "bot"), /privacy check failed/);
  }
  validateReviewChannel(channel, disabled, new Set(), "bot");
});

test("Discord-only review still rejects DMs, threads and non-text channels", () => {
  for (const change of [{ guildId: null }, { isThread: () => true }, { isTextBased: () => false }]) {
    assert.throws(() => validateReviewChannel({ ...channel, ...change }, disabled, new Set(), "bot"),
      /server text channel/);
  }
});
