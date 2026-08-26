import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const [app, portal, server, form, program, packaging, csproj, changelog] = await Promise.all([
  readFile(new URL("src/app.mjs", root), "utf8"),
  readFile(new URL("ArcherPlan.Desktop/PortalConnector.cs", root), "utf8"),
  readFile(new URL("server.mjs", root), "utf8"),
  readFile(new URL("ArcherPlan.Desktop/Form1.cs", root), "utf8"),
  readFile(new URL("ArcherPlan.Desktop/Program.cs", root), "utf8"),
  readFile(new URL("packaging/Package.ps1", root), "utf8"),
  readFile(new URL("ArcherPlan.Desktop/ArcherPlan.Desktop.csproj", root), "utf8"),
  readFile(new URL("CHANGELOG.md", root), "utf8")
]);

assert.match(app, /FINDER_PAGE_SIZE/);
assert.match(app, /data-load-more-classes/);
assert.match(app, /hideSuggestions\("#watchCourseSuggestions"\)/);
assert.match(app, /suppressCourseSuggestions/);
assert.match(app, /courseSearchController\?\.abort\(\)/);
assert.match(app, /Math\.min\(4, pending\.length\)/);
assert.match(app, /setInterval\(hydrateArcherEyeStats, 30000\)/);
assert.match(portal, /detailCandidates=selectedId\?selectedCourses/);
assert.match(portal, /query\?matched:normalized/);
assert.match(server, /const courses = query \? (suggestions|visibleSuggestions) : \[\.\.\.courseMap\.values\(\)\]/);
assert.match(form, /if \(_latestCurriculum is null\)/);
assert.match(form, /TryStartLocalServer\(\)/);
assert.match(form, /SubmitPlanAsync\(plan, reconcile, savedKeys\)/);
assert.match(form, /_localAppOrigin/);
assert.match(program, /SingleInstance/);
assert.match(program, /FocusExistingInstance/);
assert.match(packaging, /PublishTrimmed=false/);
assert.doesNotMatch(packaging, /PublishTrimmed=true/);
assert.match(csproj, /<Version>0\.19\.21<\/Version>/);
assert.match(changelog, /0\.19\.5 — bounded advanced GE search and native request backpressure/);

console.log("PASS: ArcherPlan v0.19.5 single-instance startup, port fallback, and stable WinForms packaging contract");
