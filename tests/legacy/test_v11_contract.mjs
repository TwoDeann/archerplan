import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const [html, app, styles, server, form] = await Promise.all([
  readFile(new URL("index.html", root), "utf8"),
  readFile(new URL("src/app.mjs", root), "utf8"),
  readFile(new URL("src/styles.css", root), "utf8"),
  readFile(new URL("server.mjs", root), "utf8"),
  readFile(new URL("ArcherPlan.Desktop/Form1.cs", root), "utf8")
]);

assert.match(html, /class="course-search-wrap"/);
assert.match(html, /id="searchSuggestions" role="listbox"/);
assert.match(html, /class="watch-search-wrap"/);
assert.match(html, /id="watchCourseSuggestions"/);
assert.match(styles, /\.course-search-wrap \.search-suggestions, \.watch-search-wrap \.search-suggestions \{ position: absolute;/);
assert.match(styles, /:has\(\.search-suggestions\.visible\) \.search-box/);
assert.doesNotMatch(styles, /\.watch-search-wrap \.search-suggestions \{ top: 45px/);
assert.match(app, /function professorLastName\(name\)/);
assert.match(app, /replace\(\/\[\^A-ZÀ-ÖØ-Ý'-\]/);
assert.match(app, /lastNameMatches\.length === 1/);
assert.match(app, /lastNameMatches\.length > 1/);
assert.match(app, /result\.matchedName \|\| professor/);
assert.match(app, /function findArcherEyeStats\(professor\)/);
assert.match(server, /matchMode: "last-name-unique"/);
assert.match(server, /matchMode: "last-name-first-name"/);
assert.match(server, /requestUrl\.pathname === "\/api\/coursefinder\/search"/);
assert.match(server, /const suggestions = \[\.\.\.courseMap\.values\(\)\]/);
assert.match(server, /replace\(\/\[\^A-ZÀ-ÖØ-Ý'-\]/);
assert.match(form, /matchMode = "last-name-unique"/);
assert.match(form, /matchMode = "last-name-first-name"/);
assert.match(form, /cleanedLastName/);

console.log("PASS: ArcherPlan v0.11 attached suggestions and last-name-aware ArcherEye matching contract");
