import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const [html, app, css, form, parser, portal, manifestText, popup, content] = await Promise.all([
  readFile(new URL("index.html", root), "utf8"), readFile(new URL("src/app.mjs", root), "utf8"),
  readFile(new URL("src/styles.css", root), "utf8"), readFile(new URL("ArcherPlan.Desktop/Form1.cs", root), "utf8"),
  readFile(new URL("ArcherPlan.Desktop/FlowchartParser.cs", root), "utf8"),
  readFile(new URL("ArcherPlan.Desktop/PortalConnector.cs", root), "utf8"), readFile(new URL("browser-bridge/manifest.json", root), "utf8"),
  readFile(new URL("browser-bridge/popup.js", root), "utf8"), readFile(new URL("browser-bridge/content.js", root), "utf8")
]);
const manifest = JSON.parse(manifestText);

assert.doesNotMatch(html, /class="term-switch"/);
assert.doesNotMatch(html, />Current term</);
assert.match(html, /id="autoEnlistToggle"/);
assert.match(html, /id="watchCourseSearch"/);
assert.match(html, /<h1>Calculator<\/h1>/);
assert.match(html, /class="chevron" aria-hidden="true"><\/span>/);
assert.match(html, /data-view="schedule" title="Schedule"[\s\S]*>▦</);
assert.match(html, /data-view="watchlist" title="Course watchlist"[\s\S]*>☆</);
assert.match(html, /data-view="prereq" title="Calculator"[\s\S]*>∑</);

assert.match(app, /let activeTerm = "incoming"/);
assert.doesNotMatch(app, /function switchTerm/);
assert.match(app, /courseWatchCodes/);
assert.match(app, /watchedOfferingKeys/);
assert.match(app, /requestWatchCourseSuggestions/);
assert.match(app, /refreshWatchedCourses/);
assert.match(app, /accountStorageKey\("autoEnlist"\)/);
assert.match(app, /setInterval\(autoEnlistTick, 750\)/);
assert.match(app, /sendNative\("enlistment-submit", \{ plan, automatic, finalize: false, reconcile: enlistmentStatusSynced, savedKeys: \[\.\.\.savedEnlistmentKeys\] \}\)/);
assert.match(app, /syncEnlistmentStatus/);
assert.match(app, /summaryRemainingUnits/);
assert.match(app, /flowchartCodes/);
assert.match(app, /setSidebarCollapsed\(storageGet\("archerplan\.sidebarCollapsed"\) !== "0"\)/);

assert.match(css, /auto-enlist-toggle/);
assert.match(css, /avatar-menu \.chevron[\s\S]*rotate\(45deg\)/);
assert.match(css, /prereq-fields\.three-fields/);
assert.match(css, /watch-search-panel/);

assert.match(form, /Access-Control-Allow-Private-Network/);
assert.match(form, /GetEnlistmentAvailabilityAsync/);
assert.match(parser, /links = sequential/);
assert.match(portal, /ShowPortalInSeparateWindow/);
assert.match(portal, /GetEnlistmentAvailabilityAsync/);
assert.match(portal, /failed\.length/);
assert.match(portal, /#btnConfirmEnlistment/);
assert.match(portal, /currentTermUnits,completedTerms/);

assert.equal(manifest.version, "0.2.0");
assert.ok(manifest.content_scripts?.some((entry) => entry.js.includes("content.js")));
assert.match(popup, /document\.querySelectorAll\("main h1,h1"\)/);
assert.match(content, /document\.querySelector\("main h1, h1"\)/);
assert.match(content, /automatic-visible-profile/);
assert.match(content, /api\/bridge\/archereye/);

console.log("PASS: ArcherPlan v0.9 incoming-only persistence, automatic ArcherEye sync, course watches, calculator defaults, separate account sign-in, and instant auto-enlist contract");
