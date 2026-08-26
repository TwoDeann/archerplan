import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const [html, app, form, portal, docs] = await Promise.all([
  readFile(new URL("index.html", root), "utf8"),
  readFile(new URL("src/app.mjs", root), "utf8"),
  readFile(new URL("ArcherPlan.Desktop/Form1.cs", root), "utf8"),
  readFile(new URL("ArcherPlan.Desktop/PortalConnector.cs", root), "utf8"),
  readFile(new URL("docs/ENLISTMENT_REVERSE_ENGINEERING.md", root), "utf8")
]);
const submitterStart = portal.indexOf("public Task<JsonElement> SubmitPlanAsync");
const submitter = portal.slice(submitterStart, portal.indexOf("private async Task EnsureSessionReadyAsync"));
assert.ok(submitterStart >= 0, "Save & Next operation was not found");

assert.match(html, /id="syncEnlistmentButton"/);
assert.match(html, /Final Submit is never clicked/);
assert.match(app, /function syncEnlistmentStatus\(\{ retry = false \} = \{\}\)/);
assert.match(app, /sendNative\("enlistment-sync"\)/);
assert.match(app, /function applyEnlistmentStatus\(result\)/);
assert.match(app, /Archers Hub returned no saved classes; the planner was left unchanged/);
assert.match(app, /Partial sync · planner preserved/);
assert.match(portal, /const authoritative=/);
assert.match(portal, /step3TabSelector/);
assert.match(portal, /reviewItems/);
assert.match(docs, /Step 3\/review tab/);
assert.match(app, /reconcile: false/);
assert.match(app, /step2-unavailable.*enlistment-control-unavailable.*save-timeout/s);
assert.match(app, /Read the review step before/);
assert.match(form, /action == "enlistment-sync"/);
assert.match(form, /SubmitPlanAsync\(plan, reconcile, savedKeys\)/);
assert.match(form, /final-submit-blocked/);
assert.match(portal, /SyncEnlistmentStatusAsync/);
assert.match(portal, /GetEnlistmentApprovalStatus/);
assert.match(portal, /const reconcile=__RECONCILE__/);
assert.match(submitter, /checkedBefore/);
assert.match(submitter, /selection-preservation-failed/);
assert.doesNotMatch(submitter, /if\(reconcile\).*checkbox\.click\(\)/s);
assert.doesNotMatch(submitter, /btnConfirmEnlistment/);
assert.match(docs, /Saved-status reconciliation/);

console.log("PASS: ArcherPlan saved enlistment status sync, additive selection, planner reconciliation, and no-final-submit contract");
