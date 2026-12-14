import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const appPath = process.env.APP_PATH || new URL("../src/app.mjs", import.meta.url);
const source = await readFile(appPath, "utf8");

assert.match(source, /function renderCalendar\(\)/);
assert.match(source, /function renderClassList\(\)/);
assert.match(source, /function handleClassListDrop\(event\)/);

if (process.env.EXPECT_MODIFIED === "1") {
  assert.match(source, /let classCatalog = \[\];/);
  assert.match(source, /let activeTerm = "incoming";/);
  assert.match(source, /function sendNative\(action, payload = \{\}\)/);
  assert.match(source, /function applyCurriculumResult\(result\)/);
  assert.match(source, /function submitEnlistment\(\)/);
  assert.doesNotMatch(source, /\["cssweng", "csarch2", "csnetwk"/);
  console.log("PASS: ArcherPlan incoming-term and native connector contract");
} else {
  console.log("PASS: ArcherPlan baseline planner contract");
}
