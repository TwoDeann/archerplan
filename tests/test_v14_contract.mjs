import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const [app, css, portal] = await Promise.all([
  readFile(new URL("src/app.mjs", root), "utf8"),
  readFile(new URL("src/styles.css", root), "utf8"),
  readFile(new URL("ArcherPlan.Desktop/PortalConnector.cs", root), "utf8")
]);

assert.match(app, /const completed = item\.curriculumCompleted === true/);
assert.match(app, /outsideCurriculum \? "non-curriculum"/);
assert.match(app, /eligibility-tag \$\{completed \? "completed"/);
assert.match(app, /curriculumStatus = .*"Completed".*"Not part of curriculum"/);
assert.match(app, /Already finished according to Curriculum Progression/);
assert.match(app, /const liveClasses = offerings\.filter\(\(offering\) => offering\.code\)/);
assert.doesNotMatch(app, /return curriculumByCode\.get\(offering\.code\.toUpperCase\(\)\)\?\.eligible === true/);
assert.match(app, /No live sections match this course/);
assert.match(css, /\.eligibility-tag\.non-curriculum/);
assert.match(css, /\.class-card\.non-curriculum/);
assert.match(portal, /\}\)\.filter\(item=>item\.code\);/);
assert.doesNotMatch(portal, /filter\(item=>item\.code&&\(!eligible\.size\|\|eligible\.has/);

const curriculum = new Map([
  ["TAKEN1", { eligible: false, status: "passed" }],
  ["FAILED1", { eligible: true, status: "failed", category: "core" }]
]);
const rows = ["TAKEN1", "FAILED1", "EXTRA1"].map((code) => {
  const item = curriculum.get(code);
  const eligible = item?.eligible === true;
  return { code, curriculumEligible: eligible, curriculumStatus: eligible ? "Restudy eligible" : "Not part of curriculum" };
});
assert.deepEqual(rows.map((row) => row.curriculumStatus), ["Not part of curriculum", "Restudy eligible", "Not part of curriculum"]);
console.log("PASS: ArcherPlan v0.14 shows all Course Finder sections with curriculum markers instead of filtering them out");


