import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const [app, portal, changelog] = await Promise.all([
  readFile(new URL("src/app.mjs", root), "utf8"),
  readFile(new URL("ArcherPlan.Desktop/PortalConnector.cs", root), "utf8"),
  readFile(new URL("CHANGELOG.md", root), "utf8")
]);

assert.match(portal, /ExecuteJsonAsync\(script, 50000\)/);
assert.match(portal, /ExecuteJsonAsync\(script, 60000\)/);
assert.match(portal, /waitForStep2=async\(maxWait=12000\)/);
assert.match(portal, /const post=async\(url,values=\{\},timeoutMs=12000\)/);
assert.match(portal, /loadDetailWorker=async/);
assert.match(portal, /Math\.min\(8,detailCandidates\.length\)/);
assert.match(portal, /detailErrors/);
assert.match(app, /autoEnlistStatusInFlight/);
assert.match(app, /autoEnlistStatusInFlight = false/);
assert.match(changelog, /0\.19\.21 — resilient auto-enlist requests and bounded Course Finder loading/);
console.log("PASS: ArcherPlan v0.19.21 resilient auto-enlist timeouts and bounded live Course Finder loading contract");
