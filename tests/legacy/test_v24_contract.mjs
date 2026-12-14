import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const connector = await readFile(new URL("../ArcherPlan.Desktop/PortalConnector.cs", import.meta.url), "utf8");
const app = await readFile(new URL("../src/app.mjs", import.meta.url), "utf8");
const submitterStart = connector.indexOf("public Task<JsonElement> SubmitPlanAsync");
const submitter = connector.slice(submitterStart, connector.indexOf("private async Task EnsureSessionReadyAsync"));
assert.ok(submitterStart >= 0, "Save & Next operation was not found");

assert.match(submitter, /courseHiddenSelector/);
assert.match(submitter, /input\[id\^=\"hdnCourseCreationId\" i\]/);
assert.match(submitter, /sectionSelector/);
assert.match(submitter, /select\[name=\"ddlSection\" i\]/);
assert.match(submitter, /step2NextSelector/);
assert.match(submitter, /waitForStep2=async\(maxWait=12000\)/);
assert.match(submitter, /document\.querySelector\('#btnEnlistment'\)/);
assert.match(submitter, /status:'saved'/);
assert.match(submitter, /Save & Next/);
assert.doesNotMatch(submitter, /btnConfirmEnlistment/);
assert.doesNotMatch(submitter, /\.click\(\).*Final/);
assert.match(app, /\["saved", "save-request-sent"\]/);
assert.match(app, /finalize: false/);

console.log("PASS: ArcherPlan Save & Next enlistment mapping, guarded selection, and no-final-submit contract");
