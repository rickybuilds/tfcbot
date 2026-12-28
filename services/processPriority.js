"use strict";

const os = require("node:os");

// Linux nice values: lower runs first under contention. Keep scheduling
// time-shared, and preserve any stronger priority supplied by the host.
module.exports = function processPriority(role) {
  if (process.platform !== "linux") return;
  const target = role === "voice" ? -8 : -5;
  try {
    if (os.getPriority(0) > target) os.setPriority(0, target);
    console.info("[priority]", role, "nice", os.getPriority(0));
  } catch (error) {
    console.warn("[priority]", role, "could not raise priority; continuing", error.code);
  }
};
