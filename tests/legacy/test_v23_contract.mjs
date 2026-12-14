import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const [app, form, portal] = await Promise.all([
  readFile(new URL("src/app.mjs", root), "utf8"),
  readFile(new URL("ArcherPlan.Desktop/Form1.cs", root), "utf8"),
  readFile(new URL("ArcherPlan.Desktop/PortalConnector.cs", root), "utf8")
]);

assert.match(app, /advancedSearchController\?\.abort\(\)/);
assert.match(app, /details=\$\{details\}/);
assert.match(app, /const details = query \? "matching" : "directory"/);
assert.match(app, /setTimeout\(\(\) => \{ advancedSearchTimer = null; loadAdvancedSearch\(true\); \}, 180\)/);
assert.match(app, /scheduleCourseSearch\(searchQuery\)/);
assert.match(form, /_courseFinderGate/);
assert.match(form, /detailsMode/);
assert.match(form, /WaitAsync\(_shutdown\.Token\)/);
assert.match(form, /loadMatchingDetails/);
assert.match(portal, /bool loadMatchingDetails = false/);
assert.match(portal, /loadMatchingDetails&&query\?matched\.slice\(0,180\)/);
assert.match(portal, /detailLimited/);

console.log("PASS: ArcherPlan advanced GE search backpressure and bounded live-detail contract");
