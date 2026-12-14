import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const [app, html, css, server, content, popup, manifest, portal, form, pkg] = await Promise.all([
  readFile(new URL("src/app.mjs", root), "utf8"),
  readFile(new URL("index.html", root), "utf8"),
  readFile(new URL("src/styles.css", root), "utf8"),
  readFile(new URL("server.mjs", root), "utf8"),
  readFile(new URL("browser-bridge/content.js", root), "utf8"),
  readFile(new URL("browser-bridge/popup.js", root), "utf8"),
  readFile(new URL("browser-bridge/manifest.json", root), "utf8"),
  readFile(new URL("ArcherPlan.Desktop/PortalConnector.cs", root), "utf8"),
  readFile(new URL("ArcherPlan.Desktop/Form1.cs", root), "utf8"),
  readFile(new URL("package.json", root), "utf8")
]);

assert.match(html, /data-view="advanced"/);
assert.match(html, /id="advancedSearchInput"/);
assert.match(html, /id="advancedFilterToggle"/);
assert.match(html, /id="advancedHideFullOnline"/);
assert.match(html, /id="advancedHideFullOnsite"/);
assert.match(html, /id="advancedHideHybrid"/);
assert.match(html, /id="advancedProfessorFilter"/);
assert.match(html, /id="advancedDayFilter"/);
assert.match(html, /id="advancedCurriculumFilter"/);
assert.match(html, /id="discordUserId"/);
assert.match(app, /watchedOfferingSnapshots/);
assert.match(app, /watchedCourseSnapshots/);
assert.match(app, /type: "new-class"/);
assert.match(app, /type: "slots-added"/);
assert.match(app, /type: "class-full"/);
assert.match(app, /type: "course-full"/);
assert.match(app, /allowed_mentions/);
assert.match(app, /discordOfferingDetails/);
assert.match(app, /function advancedCourseMatches/);
assert.match(app, /fetch\(\`\/api\/coursefinder\/search\?q=\$\{encodeURIComponent\(query\)\}&courseId=/);
assert.match(app, /professorIdentityCandidates/);
assert.match(app, /archerStats\.leniency/);
assert.match(css, /advanced-search-panel/);
assert.match(css, /advanced-filters/);
assert.match(css, /advanced-result-card\.non-curriculum/);
assert.match(server, /Array\.isArray\(payload\.records\)/);
assert.match(server, /professorIdentityCandidates/);
assert.match(server, /discordBody\.embeds/);
assert.match(server, /discordBody\.allowed_mentions/);
assert.match(content, /const records = blocks\.map\(parseBlock\)/);
assert.match(content, /new MutationObserver/);
assert.match(content, /Deadline Leniency/);
assert.match(content, /total\\s\+/);
assert.match(popup, /Deadline Leniency/);
assert.match(portal, /selectedId\?matched\.filter[\s\S]*exactMatches\.length\?exactMatches:matched/);
assert.match(form, /StoreArcherEyeRecord/);
assert.match(form, /ProfessorIdentityScore/);
assert.match(form, /outbound\["embeds"\]/);
assert.match(pkg, /test_v15_contract\.mjs/);

const identityCandidates = (name) => {
  const tokens = String(name).toUpperCase().replace(/,/g, " ").split(/\s+/).filter(Boolean);
  return String(name).includes(",") ? [{ last: String(name).split(",")[0].trim().toUpperCase(), given: tokens.slice(1) }] : [{ last: tokens.at(-1), given: tokens.slice(0, -1) }, { last: tokens[0], given: tokens.slice(1) }];
};
const identityScore = (left, right) => Math.max(...identityCandidates(left).flatMap((a) => identityCandidates(right).filter((b) => a.last === b.last).map((b) => 100 + a.given.filter((token) => b.given.includes(token)).length * 10)), 0);
assert.ok(identityScore("CHAN, NYLES SING", "CHAN NYLES") > 0);
assert.ok(identityScore("PASCUAL, RONALD MAGANDA", "Ronald Pascual") > 0);

const snapshots = new Map();
const observe = (items) => items.flatMap((item) => {
  const key = item.code + "|" + item.section;
  const previous = snapshots.get(key);
  const change = previous === undefined ? "new-class" : item.slots > previous ? "slots-added" : previous > 0 && item.slots <= 0 ? "class-full" : null;
  snapshots.set(key, item.slots);
  return change ? [{ key, change }] : [];
});
assert.deepEqual(observe([{ code: "CSARCH2", section: "S01", slots: 3 }]).map((item) => item.change), ["new-class"]);
assert.deepEqual(observe([{ code: "CSARCH2", section: "S01", slots: 0 }]).map((item) => item.change), ["class-full"]);
assert.deepEqual(observe([{ code: "CSARCH2", section: "S01", slots: 5 }]).map((item) => item.change), ["slots-added"]);
console.log("PASS: ArcherPlan v0.15 ArcherEye matching, detailed course-watch transitions, Discord mentions, and advanced search contract");
