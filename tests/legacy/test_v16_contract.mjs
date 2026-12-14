import assert from "node:assert/strict";
import fs from "node:fs";

const app = fs.readFileSync("src/app.mjs", "utf8");
const html = fs.readFileSync("index.html", "utf8");
const portal = fs.readFileSync("ArcherPlan.Desktop/PortalConnector.cs", "utf8");
const bridge = fs.readFileSync("browser-bridge/content.js", "utf8");

assert.ok(app.includes("function courseGroupFor(item)"));
assert.ok(app.includes('code.startsWith("GE")'));
assert.ok(app.includes('code.startsWith("LAS")'));
assert.ok(app.includes("/^(PE|NSTP|SAS)/"));
assert.ok(app.includes("function advancedSearchFetchQuery()"));
assert.ok(app.includes("api/coursefinder/search?q="));
assert.ok(app.includes("encodeURIComponent(query)"));
assert.ok(app.includes("const groups = [...results.reduce"));
assert.ok(app.includes("function processAdvancedSearchWatches"));
assert.ok(app.includes("searchLabel: watch.label"));
assert.ok(app.includes("curriculumCompleted"));
assert.ok(app.includes("Already finished according to Curriculum Progression"));
assert.ok(app.includes("renderAdvancedResults();"));

assert.ok(html.includes('id="advancedCourseTypeFilter"'));
assert.ok(html.includes('value="ge">GE · General Education'));
assert.ok(html.includes('id="advancedWatchButton"'));
assert.ok(html.includes('id="searchWatchGrid"'));
assert.ok(html.includes("calculator-icon"));

assert.ok(portal.includes("selectedCourses=selectedId?matched.filter"));
assert.ok(portal.includes("exactMatches.length?exactMatches:matched"));
assert.ok(bridge.includes("Would Take It Again"));
assert.ok(bridge.includes("Workload(?: Distribution| Rating)"));

console.log("PASS: ArcherPlan v0.16 grouped advanced search, GE/misc filters, search watches, completed curriculum markers, and calculator icon contract");
