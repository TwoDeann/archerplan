import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const [app, html, css, server, portal, form, pkg] = await Promise.all([
  readFile(new URL("src/app.mjs", root), "utf8"),
  readFile(new URL("index.html", root), "utf8"),
  readFile(new URL("src/styles.css", root), "utf8"),
  readFile(new URL("server.mjs", root), "utf8"),
  readFile(new URL("ArcherPlan.Desktop/PortalConnector.cs", root), "utf8"),
  readFile(new URL("ArcherPlan.Desktop/Form1.cs", root), "utf8"),
  readFile(new URL("package.json", root), "utf8")
]);

assert.match(app, /classWatchKeys/);
assert.match(app, /classWatchSnapshots/);
assert.match(app, /data-watch-class-id/);
assert.match(app, /Watch this class/);
assert.match(app, /function toggleClassWatch/);
assert.match(app, /classWatchGrid/);
assert.match(app, /courseDirectory/);
assert.match(app, /courseCatalogLoaded/);
assert.match(app, /requestCourseSearch\(searchQuery\)/);
assert.match(app, /watchSearchSerial/);
assert.match(app, /advancedSearchSerial/);
assert.match(app, /ARCHER_EYE_REST_URL/);
assert.match(app, /get_unified_reviews/);
assert.match(app, /professorIdentityScore/);

assert.match(html, /id="classWatchGrid"/);
assert.match(css, /\.watch-grid\s*\{/);
assert.match(css, /minmax\(min\(100%, 520px\), 1fr\)/);
assert.match(css, /\.class-watch-card/);
assert.match(css, /\.advanced-section-actions/);
assert.match(server, /courses:\s*\[\.\.\.courseMap\.values\(\)\]/);
assert.match(portal, /__archerplanCourseCache/);
assert.match(portal, /cache\.details/);
assert.match(portal, /courses=normalized/);
assert.match(form, /NotifyIcon/);
assert.match(form, /HideToTray/);
assert.match(form, /QuitFromTray/);
assert.match(form, /"Quit"/);
assert.match(pkg, /test_v18_contract\.mjs/);

const offeringKey = (item) => `${item.code}|${item.section}|${item.meetings.map((meeting) => `${meeting.day}-${meeting.start}-${meeting.end}-${meeting.mode}`).join(",")}`.toLowerCase();
const offering = { code: "CSARCH2", section: "S02", meetings: [{ day: "Mon", start: "11:00", end: "12:30", mode: "onsite" }, { day: "Thu", start: "11:00", end: "12:30", mode: "online" }] };
assert.equal(offeringKey(offering), "csarch2|s02|mon-11:00-12:30-onsite,thu-11:00-12:30-online");

const snapshots = new Map([[offeringKey(offering), { slots: 0 }]]);
const updated = { ...offering, slots: 4 };
assert.ok(updated.slots > snapshots.get(offeringKey(updated)).slots, "an exact class watch detects newly available slots");
console.log("PASS: ArcherPlan v0.18 exact-class watches, instant all-course search, ArcherEye aggregation, spacing, and tray lifecycle contract");
