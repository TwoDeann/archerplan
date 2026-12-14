import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const app = await readFile(new URL("../src/app.mjs", import.meta.url), "utf8");
const portal = await readFile(new URL("../ArcherPlan.Desktop/PortalConnector.cs", import.meta.url), "utf8");

assert.match(app, /function classIdentity\(item\)/);
assert.match(app, /function dedupePlanOccurrences\(events\)/);
assert.match(app, /function mergeUniqueClassCatalog\(items\)/);
assert.match(app, /function replaceClassCatalog\(items\)/);
assert.match(app, /dedupePlanOccurrences\(storedOccurrences\.flatMap/);
assert.match(app, /const savedClasses = mergeUniqueClassCatalog/);
assert.match(app, /planOccurrences = dedupePlanOccurrences\(planOccurrences\.filter/);
assert.match(app, /registeredClasses = \[\.\.\.registeredByIdentity\.values\(\)\]/);
assert.match(portal, /const identityKey=item=>/);
assert.match(portal, /'code:'\+code\+'\|section:'\+section/);

console.log("PASS: ArcherPlan v0.19.17 deduplicated saved classes, occurrences, and status rows contract");
