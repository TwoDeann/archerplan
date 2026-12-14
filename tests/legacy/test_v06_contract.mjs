import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const [app, portal, form] = await Promise.all([
  readFile(new URL("src/app.mjs", root), "utf8"),
  readFile(new URL("ArcherPlan.Desktop/PortalConnector.cs", root), "utf8"),
  readFile(new URL("ArcherPlan.Desktop/Form1.cs", root), "utf8")
]);

assert.match(portal, /ConcurrentDictionary<string, TaskCompletionSource<JsonElement>>/);
assert.match(portal, /window\.chrome\.webview\.postMessage\(\{__archerPlanAsyncResult:true/);
assert.match(portal, /HandlePortalWebMessage/);
assert.match(portal, /private async Task<JsonElement> ExecuteJsonAsync\(string script, int timeoutMs = 30000\)/);
assert.match(portal, /Task\.WhenAny\(completion\.Task, Task\.Delay\(timeoutMs\)\)/);
assert.match(portal, /NewWindowRequested/);
assert.match(portal, /StartSignInWatch/);
assert.match(portal, /WatchForAuthenticatedSessionAsync/);
assert.match(portal, /const rank=item=>/);
assert.match(portal, /const selectedCourses=selectedId\?matched\.filter/);
assert.match(portal, /exactMatches\.length\?exactMatches:matched/);
assert.match(portal, /rank\(a\)-rank\(b\)\|\|a\.code\.localeCompare\(b\.code\)/);
assert.match(portal, /input\[type=\"password\"\]/);
assert.match(form, /WriteJsonAsync\(HttpListenerContext context, JsonElement body\)/);
assert.match(form, /body\.GetRawText\(\)/);
assert.match(form, /\/api\/dlsu\/session/);
assert.match(app, /page: "coursefinder", autoClose: true/);
assert.match(app, /if \(activeAccount\) requestCourseSearch\(searchQuery\)/);
assert.match(app, /data-suggestion-id/);
assert.match(app, /courseId=\$\{encodeURIComponent\(courseCreationId\)\}/);
assert.match(app, /courseSelected \? \[\]/);
assert.match(app, /setTimeout\(restoreNativeSession, 900\)/);
console.log("PASS: ArcherPlan v0.6 awaited Course Finder and one-step sign-in contract");
