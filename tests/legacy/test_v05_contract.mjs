import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const [app, css, portal, form] = await Promise.all([
  readFile(new URL("src/app.mjs", root), "utf8"),
  readFile(new URL("src/styles.css", root), "utf8"),
  readFile(new URL("ArcherPlan.Desktop/PortalConnector.cs", root), "utf8"),
  readFile(new URL("ArcherPlan.Desktop/Form1.cs", root), "utf8")
]);

assert.match(app, /fetch\(`\/api\/coursefinder\/search\?q=/);
assert.match(app, /courseSearchSerial/);
assert.match(app, /result\?\.status !== "signed-out"/);
assert.match(app, /pointerdown/);
assert.match(css, /\.account-popover\.hidden \{ display: none !important; \}/);
assert.match(css, /\.avatar-menu \{[^}]*background: rgba\(7, 63, 46/);
assert.match(portal, /EnsureSessionReadyAsync/);
assert.match(portal, /navigateWhenConnected: false/);
assert.match(portal, /ProbeSessionAsync\(bool publish, bool allowDisconnect\)/);
assert.match(portal, /PersistSessionCookiesAsync/);
assert.doesNotMatch(portal, /NavigationCompleted \+= async \(_,\_\) => await ProbeSessionAsync\(\)/);
assert.match(form, /_contentSurface\.Controls\.Add\(_webView\)/);
assert.match(form, /LayoutAppSurface\(\)/);
assert.match(form, /\/api\/coursefinder\/search/);
assert.match(form, /LinearGradientBrush/);
console.log("PASS: ArcherPlan v0.5 stable session, live finder, and chrome layout contract");
