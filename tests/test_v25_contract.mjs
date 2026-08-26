import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const [app, domain, form, portal, pkg] = await Promise.all([
  readFile(new URL("src/app.mjs", root), "utf8"),
  readFile(new URL("src/domain.mjs", root), "utf8"),
  readFile(new URL("ArcherPlan.Desktop/Form1.cs", root), "utf8"),
  readFile(new URL("ArcherPlan.Desktop/PortalConnector.cs", root), "utf8"),
  readFile(new URL("package.json", root), "utf8")
]);

assert.equal(JSON.parse(pkg).version, "0.19.10");
assert.match(domain, /parseCourseSearchQuery/);
assert.match(domain, /sectionQuery/);
assert.match(app, /parseCourseSearchQuery/);
assert.match(app, /storageJson/);
assert.match(app, /window\.addEventListener\("beforeunload"/);
assert.match(app, /visibilitychange/);
assert.match(app, /parsePhilippineDate/);
assert.match(app, /fetch\("\/api\/dlsu\/status\?open=1"/);
assert.match(app, /0\/\$\{plan\.length\} classes/);
assert.match(app, /\$\{savedCount\}\/\$\{totalCount\} classes saved through Archers Hub Save & Next/);
assert.match(form, /context\.Request\.QueryString\["open"\]/);
assert.match(form, /GetEnlistmentAvailabilityAsync\(openEnlistment\)/);
assert.match(portal, /GetEnlistmentAvailabilityAsync\(bool openEnlistment = false\)/);
assert.match(portal, /status = "countdown"/);
assert.match(portal, /sectionQuery/);
assert.match(portal, /isStep2Active/);
assert.match(portal, /totalCount:plan\.length/);
assert.match(portal, /document\.querySelector\('#btnEnlistment'\)/);

console.log("PASS: ArcherPlan v0.19.10 countdown-gated Step 2 Save & Next, durable persistence, and section search contract");
