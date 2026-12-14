import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const portal = await readFile(new URL("../ArcherPlan.Desktop/PortalConnector.cs", import.meta.url), "utf8");
const app = await readFile(new URL("../src/app.mjs", import.meta.url), "utf8");

assert.match(portal, /_portalOperationGate/);
assert.match(portal, /RunSerializedAsync\(async \(\) =>/);
assert.match(portal, /SyncEnlistmentStatusAsync\(\) => RunSerializedAsync/);
assert.match(portal, /SearchCoursesAsync\(string query.*RunSerializedAsync/s);
assert.match(portal, /GetEnlistmentAvailabilityAsync\(bool openEnlistment = false\) => RunSerializedAsync/);
assert.match(portal, /const diagnostics=\{url:location\.href/);
assert.match(portal, /status:'status-not-readable'/);
assert.match(portal, /"script-failed"/);
assert.match(app, /Sync unavailable · \$\{result\?\.status/);
assert.match(app, /"status-not-readable"/);

console.log("PASS: ArcherPlan v0.19.17 serialized portal operations and diagnostic sync errors contract");
