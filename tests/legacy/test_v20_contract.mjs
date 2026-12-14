import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const [packaging, workflow, docs, launcher] = await Promise.all([
  readFile(new URL("packaging/Package.ps1", root), "utf8"),
  readFile(new URL(".github/workflows/release.yml", root), "utf8"),
  readFile(new URL("docs/RELEASE.md", root), "utf8"),
  readFile(new URL("Start-ArcherPlan.cmd", root), "utf8")
]);

assert.match(packaging, /PublishSingleFile=true/);
assert.match(packaging, /IncludeAllContentForSelfExtract=true/);
assert.match(packaging, /publishedFiles\.Count -ne 1/);
assert.match(workflow, /release\/\*\.exe/);
assert.doesNotMatch(workflow, /release\/\*\.zip/);
assert.match(docs, /single-file.*EXE/i);
assert.match(launcher, /ArcherPlan-0\.19\.(2|3|4|5|6|7|8|9|10|11|12|13|14|15|16|17|18|19|20|21)-win-x64\.exe/);

console.log("PASS: ArcherPlan v0.19.2+ single-file Windows EXE packaging contract");
