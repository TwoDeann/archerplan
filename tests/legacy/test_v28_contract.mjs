import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const app = await readFile(new URL("../src/app.mjs", import.meta.url), "utf8");
const portal = await readFile(new URL("../ArcherPlan.Desktop/PortalConnector.cs", import.meta.url), "utf8");
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");

assert.match(portal, /AbortController\(\)/);
assert.match(portal, /Promise\.all\(\[approvalTask,reportTask\]\)/);
assert.match(portal, /sourceCounts/);
assert.match(portal, /Date\.now\(\)\+10000/);
assert.match(portal, /reviewChangedAt/);
assert.match(portal, /checkedBefore/);
assert.match(portal, /selection-preservation-failed/);
assert.doesNotMatch(portal, /knownSaved\.has\(identity\)/);
assert.match(app, /enlistmentSyncRetryCount/);
assert.match(app, /savedEnlistmentKeys/);
assert.match(app, /savedKeys: \[\.\.\.savedEnlistmentKeys\]/);
assert.match(app, /function prepareSaveAndNext\(\)/);
assert.match(app, /function pendingPlanChanges\(\)/);
assert.doesNotMatch(app.slice(app.indexOf("function prepareSaveAndNext"), app.indexOf("function closePlanModal")), /autoEnlistTick\(\);/);
assert.match(html, /Stage only changed incoming-term classes for review/);

console.log("PASS: ArcherPlan v0.19.17 bounded status sync, retry recovery, and prepared Save & Next contract");
