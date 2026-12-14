import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const [html, app, css] = await Promise.all([
  readFile(new URL("index.html", root), "utf8"),
  readFile(new URL("src/app.mjs", root), "utf8"),
  readFile(new URL("src/styles.css", root), "utf8")
]);

assert.doesNotMatch(html, /class="status-item source-status"/);
assert.equal((html.match(/class="status-item"/g) || []).length, 2);
assert.match(html, /Data connections/);
assert.match(app, /const setText = \(selector, value\)/);
assert.match(app, /setText\("#archerHubConnection"/);
assert.match(css, /\.source-pulse\s*\{/);
assert.doesNotMatch(css, /\.source-status\s*\{/);

console.log("PASS: ArcherPlan v0.19 compact schedule status and retained settings diagnostics contract");
