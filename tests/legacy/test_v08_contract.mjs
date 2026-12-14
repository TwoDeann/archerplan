import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { meetingOccurrences } from "../src/domain.mjs";

const hybrid = {
  code: "GEMATMW", section: "C46A", professor: "Joshua Mengorio", modality: "Hybrid",
  meetings: [
    { day: "Tue", start: "14:30", end: "16:00", room: "M406" },
    { day: "Fri", start: "14:30", end: "16:00", room: "Online" }
  ]
};
const occurrences = meetingOccurrences(hybrid);
assert.deepEqual(occurrences.map(({ day, modality }) => ({ day, modality })), [
  { day: "Tue", modality: "Onsite" },
  { day: "Fri", modality: "Online" }
]);

const root = new URL("../", import.meta.url);
const [html, app, css, form, bridge] = await Promise.all([
  readFile(new URL("index.html", root), "utf8"),
  readFile(new URL("src/app.mjs", root), "utf8"),
  readFile(new URL("src/styles.css", root), "utf8"),
  readFile(new URL("ArcherPlan.Desktop/Form1.cs", root), "utf8"),
  readFile(new URL("browser-bridge/popup.js", root), "utf8")
]);

assert.match(html, /id="sidebarToggle"/);
assert.match(html, /data-view="prereq"[^>]*>[\s\S]*Calculator/);
assert.doesNotMatch(html, /<div class="metric-grid">/);
assert.match(html, /calendar-legend[\s\S]*online-chip[\s\S]*Online/);
assert.match(html, /calendar-legend[\s\S]*onsite-chip[\s\S]*Onsite/);
assert.match(app, /const meetings = classMeetings\(classItem\)/);
assert.doesNotMatch(app, /const days = dayOverride/);
assert.match(app, /day-event-heading/);
assert.match(app, /day-event-prof/);
assert.match(app, /meeting-breakdown/);
assert.match(app, /renderCalendar\(\); renderClassList\(\); renderWatchlist\(\);\s*hydrateArcherEyeStats\(\)/);
assert.match(app, /preserveProfessorName|function exactProfessorName/);
assert.match(css, /sidebar-collapsed/);
assert.match(css, /grid-template-columns: minmax\(520px, 2\.05fr\)/);
assert.match(css, /day-event\.online/);
assert.match(css, /day-event\.onsite/);
assert.match(form, /ProfessorNamesEquivalent/);
assert.match(form, /Controls\.Add\(minimize\); _titleBar\.Controls\.Add\(maximize\); _titleBar\.Controls\.Add\(close\)/);
assert.match(bridge, /queryMode: "preserve-visible-full-name"/);

console.log("PASS: ArcherPlan v0.8 bundled meetings, per-day modality, compact calendar, sidebar, controls, and preserved ArcherEye names");
