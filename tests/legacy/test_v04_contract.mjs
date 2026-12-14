import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = process.env.PROJECT_ROOT || new URL("..", import.meta.url);
const read = (path) => readFile(new URL(path, root instanceof URL ? `${root.href.replace(/\/?$/, "/")}` : `file:///${String(root).replaceAll("\\", "/").replace(/\/?$/, "/")}`), "utf8");
const [app, html, css, portal, form, project] = await Promise.all([
  read("src/app.mjs"), read("index.html"), read("src/styles.css"),
  read("ArcherPlan.Desktop/PortalConnector.cs"), read("ArcherPlan.Desktop/Form1.cs"),
  read("ArcherPlan.Desktop/ArcherPlan.Desktop.csproj")
]);

assert.match(html, /id="signinGate"/);
assert.match(html, /id="landingSignInButton"/);
assert.match(html, /id="switchAccountButton"/);
assert.match(html, /dlsu-logo\.png/);
assert.match(app, /function applySessionState\(result\)/);
assert.match(app, /archerplan\.account\.\$\{id\}/);
assert.match(app, /courseSuggestions/);
assert.match(app, /data-suggestion-code/);
assert.match(app, /sendNative\("switch-account"\)/);
assert.match(portal, /Panel\? _host/);
assert.doesNotMatch(portal, /Form\? _window/);
assert.match(portal, /SwitchAccountAsync/);
assert.match(portal, /direct:\/CourseFinder\/GetCourseList/);
assert.match(portal, /suggestions,offerings/);
assert.match(form, /FormBorderStyle = FormBorderStyle\.None/);
assert.match(form, /BuildIntegratedTitleBar/);
assert.match(project, /<ApplicationIcon>Assets\\dlsu-logo\.ico<\/ApplicationIcon>/);
assert.match(css, /\* v0\.4 integrated sign-in/);
assert.match(css, /\*::-webkit-scrollbar-thumb/);
console.log("PASS: ArcherPlan v0.4 integrated account and direct Course Finder contract");
