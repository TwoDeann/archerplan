import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const [app, server, popup, content, manifest, popupHtml] = await Promise.all([
  readFile(new URL("src/app.mjs", root), "utf8"),
  readFile(new URL("server.mjs", root), "utf8"),
  readFile(new URL("browser-bridge/popup.js", root), "utf8"),
  readFile(new URL("browser-bridge/content.js", root), "utf8"),
  readFile(new URL("browser-bridge/manifest.json", root), "utf8"),
  readFile(new URL("browser-bridge/popup.html", root), "utf8")
]);

assert.match(popup, /main h1,main h2,main h3,main h4,h1,h2,h3,h4/);
assert.match(popup, /PASCUAL|isProfessorName/);
assert.match(popup, /nameFormat: "source-full-name"/);
assert.match(popup, /Would Take Again\", \"Retake\?/);
assert.match(popup, /4\.0 Attainable\", \"4\.0 attainable\?/);
assert.match(popup, /slug = location\.pathname\.match/);
assert.match(content, /main h1,main h2,main h3,main h4,h1,h2,h3,h4/);
assert.match(content, /nameFormat: "source-full-name"/);
assert.match(content, /Would Take Again\", \"Retake\?/);
assert.match(manifest, /https:\/\/www\.archer-eye\.com\/\*/);
assert.match(popupHtml, /Sync visible ArcherEye results/);
assert.match(app, /const sourceName = exactProfessorName\(result\.matchedName \|\| professor\)/);
assert.match(app, /archerEyeByProfessor\.set\(professor, result\.stats\)/);
assert.match(server, /matchMode: "last-name-unique"/);
assert.match(server, /matchMode: "last-name-first-name"/);
assert.match(server, /preserve-source-full-name/);

const sourceName = "PASCUAL, RONALD MAGANDA";
const hubName = "Ronald Pascual";
const lastName = (value) => {
  const normalized = value.toUpperCase().replace(/\s+/g, " ");
  return (normalized.includes(",") ? normalized.split(",")[0] : normalized.split(" ").at(-1)).replace(/[^A-ZÀ-ÖØ-Ý'-]/g, "");
};
assert.equal(lastName(sourceName), lastName(hubName));
console.log("PASS: ArcherPlan v0.13 preserved ArcherEye source names and parsed search-result metrics contract");


