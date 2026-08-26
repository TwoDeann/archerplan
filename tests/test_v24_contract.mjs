import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const connector = await readFile(new URL("../ArcherPlan.Desktop/PortalConnector.cs", import.meta.url), "utf8");
const app = await readFile(new URL("../src/app.mjs", import.meta.url), "utf8");
const submitter = connector.slice(connector.indexOf("public async Task<JsonElement> SubmitPlanAsync"), connector.indexOf("private async Task EnsureSessionReadyAsync"));

assert.match(submitter, /input\[id\^=\"hdnCourseCreationId\"\],input\[id\^=\"hdnRestudyCourseCreationId\"\]/);
assert.match(submitter, /select\[name=\"ddlSection\"\],select\[id\^=\"ddlSection\"\]/);
assert.match(submitter, /document\.querySelector\('#btnEnlistment'\)/);
assert.match(submitter, /status:'saved'/);
assert.match(submitter, /Save & Next/);
assert.doesNotMatch(submitter, /btnConfirmEnlistment/);
assert.doesNotMatch(submitter, /\.click\(\).*Final/);
assert.match(app, /\["saved", "save-request-sent", "submitted", "confirmed", "confirmation-sent"\]/);
assert.match(app, /finalize: false/);

console.log("PASS: ArcherPlan Save & Next enlistment mapping, guarded selection, and no-final-submit contract");
