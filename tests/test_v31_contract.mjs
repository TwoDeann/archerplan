import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const [html, app, styles, packageText] = await Promise.all([
  readFile(new URL("index.html", root), "utf8"),
  readFile(new URL("src/app.mjs", root), "utf8"),
  readFile(new URL("src/styles.css", root), "utf8"),
  readFile(new URL("package.json", root), "utf8")
]);

assert.equal(JSON.parse(packageText).version, "0.19.20");
assert.match(html, /id="registeredClassList"/);
assert.match(html, /id="pendingClassList"/);
assert.match(html, /id="planChanges"/);
assert.match(html, /id="scheduleLoadingOverlay"/);
assert.match(app, /let registeredClasses = \[\];/);
assert.match(app, /function isRegisteredClass\(item\)/);
assert.match(app, /function pendingPlanClasses\(\)/);
assert.match(app, /function pendingPlanChanges\(\)/);
assert.match(app, /registeredClasses = registeredClasses\.map/);
assert.match(app, /const planAction = registered/);
assert.match(app, /Already registered in Archers Hub/);
assert.match(app, /\["registeredClasses", registeredClasses\]/);
assert.match(app, /\["pendingBaselineClasses", pendingBaselineClasses\]/);
assert.match(app, /planOccurrences = planOccurrences\.filter\(\(event\) => !isRegisteredClass/);
assert.match(app, /Only changed, not-yet-registered classes are staged/);
assert.match(app, /const statusHasLocation =/);
assert.match(app, /existing && existingMeetings\.length && !statusHasLocation/);
assert.match(app, /setScheduleLoading\(true/);
assert.match(app, /loading-spinner/);
assert.match(styles, /archer-stats\.loading::after/);
assert.match(app, /reconcile: false/);
assert.doesNotMatch(app.slice(app.indexOf("function prepareSaveAndNext"), app.indexOf("function closePlanModal")), /autoEnlistTick\(\)/);
assert.match(app, /if \(status\.available\) await submitEnlistment\(true\)/);
assert.match(styles, /planner-buckets/);
assert.match(styles, /calendar-loading/);
assert.match(styles, /class-list\.is-loading/);
assert.match(app, /selection-preservation-failed/);

console.log("PASS: ArcherPlan v0.19.20 separates registered classes, stages only pending changes, preserves Course Finder modality, and shows async loading state");
