"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

test("Hampalyzer uses one file for parseLog and two for parseGame", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hamp-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const paths = [2, 1].map(n => {
    const file = path.join(dir, `L000${n}.log`);
    fs.writeFileSync(file, "round " + n);
    return file;
  });
  const requests = [];
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    requests.push({ route: req.url, body });
    if (requests.length === 3) {
      res.writeHead(400);
      res.end(JSON.stringify({ failure: { message: "invalid log" } }));
    } else {
      res.end(JSON.stringify({ success: { path: "/games/123" } }));
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const base = "http://127.0.0.1:" + server.address().port;
  process.env.HAMPALYZER_BASE = base;
  process.env.HAMPALYZER_UPLOAD_URL = base + "/api/parseGame";
  process.env.HAMPALYZER_API_KEY = "";
  const { uploadToHampalyzer } = require("../services/hldsTransfer");
  const single = await uploadToHampalyzer({ paths: paths.slice(1) });
  assert.equal(single.url, base + "/games/123");
  assert.equal(requests[0].route, "/api/parseLog");
  assert.equal(requests[0].body.match(/name="logs\[\]"/g).length, 1);
  assert.match(requests[0].body, /round 1/);
  const pair = await uploadToHampalyzer({ paths });
  assert.equal(pair.ok, true);
  assert.equal(requests[1].route, "/api/parseGame");
  assert.equal(requests[1].body.match(/name="logs\[\]"/g).length, 2);
  assert.match(requests[1].body, /round 1[\s\S]*round 2/);
  const failed = await uploadToHampalyzer({ paths: paths.slice(1) });
  assert.equal(failed.ok, false);
  assert.equal(failed.url, null);
});
