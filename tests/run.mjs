// ArcherPlan test runner: runs every tests/{core,ui,engine}/**/*.test.mjs file
// with node:test. tests/legacy/ holds the v0.19 source-string contract tests,
// which the rework replaces; they are kept for reference and not run.
import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("./", import.meta.url));
const suites = ["core", "ui", "engine"];
const files = [];
const walk = (dir) => {
  let entries = [];
  try { entries = readdirSync(dir); } catch { return; }
  for (const name of entries) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full);
    else if (name.endsWith(".test.mjs")) files.push(full);
  }
};
for (const suite of suites) walk(join(root, suite));
if (!files.length) { console.log("No test files found."); process.exit(0); }
console.log(`Running ${files.length} test file(s):\n  ${files.map((f) => relative(root, f)).join("\n  ")}`);
const result = spawnSync(process.execPath, ["--test", ...files], { stdio: "inherit" });
process.exit(result.status ?? 1);
