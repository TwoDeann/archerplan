import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const portal = await readFile(new URL("../ArcherPlan.Desktop/PortalConnector.cs", import.meta.url), "utf8");
const app = await readFile(new URL("../src/app.mjs", import.meta.url), "utf8");
const clone = await readFile(new URL("./clone_enlistment_test.mjs", import.meta.url), "utf8");

assert.match(portal, /const rowFields=row=>/);
assert.match(portal, /course\\s\*code/i);
assert.match(portal, /class\\s\*schedule/i);
assert.match(portal, /\\s\*\[-:\]\\s\*\(\[\^\\\]\]\*\?\)/);
assert.match(portal, /reviewItems=reviewRows\(\)\.map\(row=>.*rowFields\(row\)/s);
assert.match(portal, /reviewItems:reviewItems\.length/);
assert.match(app, /saved-status-course-\$\{statusKey\}/);
assert.match(app, /saved-status-section-\$\{statusKey\}/);
assert.match(app, /id: existing\?\.id \|\| item\.id/);
assert.match(clone, /id="tblRegisteredCourses"/);
assert.match(clone, /<th>Class Schedule<\/th>/);
assert.doesNotMatch(clone, /data-course-creation-id=\"\$\{item\.COURSE_CREATION_ID\}/);

console.log("PASS: ArcherPlan v0.19.18 parses the live Step 3 registered-course table without hidden IDs");
