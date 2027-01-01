"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const SFTP = require("ssh2-sftp-client");
const transfer = require("../services/hldsTransfer");
const { parseOneVOneLogLine } = require("../oneVOne/logParser");

test("open duel logs upload on matching result and transfer errors still allow recaps", async t => {
  const log = process.env.DUEL_TEST_LOG
    ? fs.readFileSync(process.env.DUEL_TEST_LOG, "latin1").match(/^[\s\S]*?1V1_MATCH_END[^\n]*\n/)[0]
    : 'L 12/31/2026 - 19:39:39: Loading map "ass_dm2"\n' +
      'L 12/31/2026 - 19:50:58: [TFCBOT] 1V1_MATCH_END server=central map=ass_dm2 winner=STEAM_0:1:1 loser=STEAM_0:1:2 winner_score=50 loser_score=49 duration=562 kill_goal=50 rounds_won=1 rounds_required=1\n';
  const evt = parseOneVOneLogLine(log.trim().split("\n").at(-1));
  const file = { name: "L1231008.log", size: log.length, modifyTime: Date.now() };
  const stub = (name, fn) => t.mock.method(SFTP.prototype, name, fn);
  stub("connect", async () => {});
  stub("end", async () => {});
  stub("list", async () => [file]);
  stub("stat", async () => file);
  stub("fastGet", async (_, local) => {
    fs.writeFileSync(local, log, "latin1");
    t.after(() => fs.unlinkSync(local));
  });
  let downloaded = false;
  t.mock.method(transfer, "downloadAndUploadLogs", async options => {
    if (downloaded) throw new Error("simulated SFTP outage");
    assert.equal(options.hasDuelResult(log.replace("winner_score=50", "winner_score=48")), false);
    const result = await transfer.downloadLogs(options);
    downloaded = result.localPaths.length === 1;
    return { upload: { ok: true, url: "https://example.org/result" } };
  });
  const { createCompletionHandler } = require("../oneVOne/completion");
  const posts = [];
  let releases = 0;
  const complete = createCompletionHandler({
    client: { channels: { fetch: async () => ({ send: msg => posts.push(msg) }) } },
    matchesStore: { db: { prepare: () => ({ run() {}, get: () => ({ wins: 1, losses: 0 }) }) } },
    manager: { restoreAndComplete: async () => releases++ },
  });
  const reservation = { id: "test-" + process.pid, playerDiscordIds: ["1", "2"], playerSteamIds: [evt.winner, evt.loser] };
  const first = await complete(evt, { reservation });
  assert.equal(downloaded, true);
  assert.equal(first.hampalyzerUrl, "https://example.org/result");
  const second = await complete(evt, { reservation });
  assert.equal(second.hampalyzerUrl, null);
  assert.equal(posts.length, 2);
  assert.match(JSON.stringify(posts[1]), /50–49/);
  assert.equal(releases, 2);
});
