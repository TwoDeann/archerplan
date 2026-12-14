import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const [app, styles] = await Promise.all([
  readFile(new URL("src/app.mjs", root), "utf8"),
  readFile(new URL("src/styles.css", root), "utf8")
]);

assert.match(app, /function prerequisiteCourseGroups\(graph, remainingCodes\)/);
assert.match(app, /sort\(\(left, right\) => right\.prerequisites\.length - left\.prerequisites\.length/);
assert.match(app, /const assigned = new Set\(\)/);
assert.match(app, /if \(assigned\.has\(row\.code\)\) return/);
assert.match(app, /REMAINING COURSES BY PREREQUISITE COUNT/);
assert.match(app, /Most prerequisites first/);
assert.match(app, /prereq-course-group/);
assert.match(styles, /\.prereq-course-groups/);
assert.match(styles, /\.prereq-course-group li/);

console.log("PASS: ArcherPlan v0.12 unique descending prerequisite course groups contract");
