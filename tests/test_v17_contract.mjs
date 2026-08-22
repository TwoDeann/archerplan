import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const app = fs.readFileSync(path.join(root, "src", "app.mjs"), "utf8");
const css = fs.readFileSync(path.join(root, "src", "styles.css"), "utf8");
const packageJson = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));

assert.match(app, /function curriculumPrerequisiteState\(/);
assert.match(app, /function prerequisiteDisplay\(/);
assert.match(app, /unfinishedPrerequisites/);
assert.match(app, /const maxOpenPrerequisites/);
assert.match(app, /EVERY COURSE · OPEN PREREQUISITES AFTER CURRICULUM PROGRESS/);
assert.match(app, /finished prerequisites excluded from this count/);
assert.match(app, /\["passed", "credited", "completed", "exempt"\]/);
assert.match(css, /\.prereq-comparison/);
assert.match(css, /\.brand-name, \.brand-caption/);
assert.match(packageJson.scripts.test, /test_v17_contract\.mjs/);

console.log("v0.17 contract checks passed");
