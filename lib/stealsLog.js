"use strict";

const fs = require("node:fs");
const path = require("node:path");

function appendSteal(stealer, replaced, file = path.join(process.cwd(), "steals.json")) {
  const entries = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : [];
  if (!Array.isArray(entries)) throw new Error("Expected an array in steals.json");
  entries.push({ timestamp: new Date().toISOString(), stealer, replaced });

  // Replace the log only after the entire new array has been written.
  const temp = file + ".tmp.json";
  fs.writeFileSync(temp, JSON.stringify(entries, null, 2) + "\n");
  fs.renameSync(temp, file);
}

module.exports = { appendSteal };
