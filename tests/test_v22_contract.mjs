import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const [program, form, packaging, launcher, docs] = await Promise.all([
  readFile(new URL("ArcherPlan.Desktop/Program.cs", root), "utf8"),
  readFile(new URL("ArcherPlan.Desktop/Form1.cs", root), "utf8"),
  readFile(new URL("packaging/Package.ps1", root), "utf8"),
  readFile(new URL("Start-ArcherPlan.cmd", root), "utf8"),
  readFile(new URL("docs/RELEASE.md", root), "utf8")
]);

assert.match(program, /Local\\\\ArcherPlan\.Desktop\.SingleInstance/);
assert.match(program, /FindWindow\(null, WindowTitle\)/);
assert.match(program, /SendMessage\(handle, ShowExistingMessage/);
assert.match(form, /m\.Msg == Program\.ShowExistingMessage/);
assert.match(form, /for \(var port = 4173; port <= 4183; port\+\+\)/);
assert.match(form, /_listener\?\.Close\(\)/);
assert.match(packaging, /PublishTrimmed=false/);
assert.match(launcher, /ArcherPlan-0\.19\.20-win-x64\.exe/);
assert.match(docs, /without \.NET trimming/);

console.log("PASS: ArcherPlan v0.19.5 duplicate-launch, port-lock, and WinForms teardown regression contract");
