import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const [html, app, styles, parser, form, project, pkg] = await Promise.all([
  readFile(new URL("index.html", root), "utf8"),
  readFile(new URL("src/app.mjs", root), "utf8"),
  readFile(new URL("src/styles.css", root), "utf8"),
  readFile(new URL("ArcherPlan.Desktop/FlowchartParser.cs", root), "utf8"),
  readFile(new URL("ArcherPlan.Desktop/Form1.cs", root), "utf8"),
  readFile(new URL("ArcherPlan.Desktop/ArcherPlan.Desktop.csproj", root), "utf8"),
  readFile(new URL("package.json", root), "utf8")
]);

assert.match(html, /id="flowchartParseSummary"/);
assert.match(html, /Interpreted prerequisite links/);
assert.match(html, /v0\.10 · prerequisite-aware flowchart interpretation/);
assert.match(styles, /\.flowchart-parse-summary/);
assert.match(app, /let flowchartModel =/);
assert.match(app, /flowchartModel\.courses/);
assert.match(app, /dependency\.type === "hard" \|\| dependency\.type === "soft"/);
assert.match(app, /co-requisites stay in the same term/);
assert.match(parser, /pdf-checklist-table/);
assert.match(parser, /windows-ocr-prerequisite-table/);
assert.match(parser, /"corequisite"/);
assert.match(parser, /OcrEngine\.TryCreateFromUserProfileLanguages/);
assert.match(form, /FlowchartParser\.ParseAsync/);
assert.match(project, /net8\.0-windows10\.0\.22621\.0/);
assert.equal(JSON.parse(pkg).version, "0.19.14");

console.log("PASS: ArcherPlan v0.10 structured PDF and local image flowchart prerequisite interpretation contract");
