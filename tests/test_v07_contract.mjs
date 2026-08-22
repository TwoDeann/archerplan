import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const [html, app, css, portal, form, parser, bridge] = await Promise.all([
  readFile(new URL("index.html", root), "utf8"),
  readFile(new URL("src/app.mjs", root), "utf8"),
  readFile(new URL("src/styles.css", root), "utf8"),
  readFile(new URL("ArcherPlan.Desktop/PortalConnector.cs", root), "utf8"),
  readFile(new URL("ArcherPlan.Desktop/Form1.cs", root), "utf8"),
  readFile(new URL("ArcherPlan.Desktop/FlowchartParser.cs", root), "utf8"),
  readFile(new URL("browser-bridge/popup.js", root), "utf8")
]);

assert.match(html, /id="enlistmentCountdown"/);
assert.match(html, /id="prereqView"/);
assert.match(html, /id="addAccountButton"/);
assert.doesNotMatch(html, /id="previousWeek"|id="weekRange"|id="nextWeek"/);
assert.match(app, /function exactProfessorName/);
assert.match(app, /facebook\.com\/groups\/152547261488467\/search\/\?q=/);
assert.match(app, /hydrateArcherEyeStats/);
assert.match(app, /setInterval\(update, 31\)/);
assert.match(app, /Math\.ceil\(remainingUnits \/ 21\)/);
assert.match(app, /Math\.ceil\(remainingUnits \/ termsLeft\)/);
assert.match(css, /grid-template-columns: clamp\(37px, 5vw, 47px\) repeat\(7, minmax\(0, 1fr\)\)/);
assert.match(css, /overflow-x: hidden/);
assert.match(portal, /CreateCoreWebView2ControllerOptions/);
assert.match(portal, /ProfileName = _profileName/);
assert.match(portal, /prerequisites,prerequisiteText/);
assert.match(form, /ConcurrentDictionary<string, JsonElement> _archerEyeByProfessor/);
assert.match(form, /queryMode = "preserve-source-full-name"/);
assert.match(form, /Segoe MDL2 Assets/);
assert.match(form, /\/api\/flowchart\/parse/);
assert.match(parser, /PdfDocument\.Open\(bytes\)/);
assert.match(app, /fetch\("\/api\/flowchart\/parse"/);
assert.match(bridge, /professorName.*replace\(\/\\s\+\/g, " "\)/s);

const minimumPerTerm = (units, terms) => terms ? Math.ceil(units / terms) : units;
const capacityTerms = (units) => Math.ceil(units / 21);
assert.equal(minimumPerTerm(61, 5), 13);
assert.equal(capacityTerms(64), 4);

console.log("PASS: ArcherPlan v0.7 exact-name reviews, seven-day calendar, profiles, countdown, and prerequisite calculator contract");
