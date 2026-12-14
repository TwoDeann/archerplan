# Brief: HOST (native host, bridge API, fast catalog indexing, terms)

Read `docs/rework/BRIEF_COMMON.md` and `docs/rework/BRIDGE_API.md` first.

## You own

- `ArcherPlan.Desktop/Form1.cs`, `ArcherPlan.Desktop/Program.cs`, `ArcherPlan.Desktop/FlowchartParser.cs` (keep working, no redesign needed)
- `ArcherPlan.Desktop/Host/**` (new): API router, SSE event hub, `PortalHttp`, `TermResolver`, `CatalogService`, `CurriculumService`, `DiskCache`, notifications
- `tests/engine/ArcherPlan.Engine.Tests/**` (create the xunit test project; files named `Enlist*.cs` belong to ENLIST), `tests/engine/sim/routes-catalog.mjs`, `tests/engine/host/**`

ENLIST (another agent, in parallel) owns `PortalConnector.cs`, `ArcherPlan.Desktop/Enlistment/**`, and the `.csproj`. ENLIST commits `Enlistment/Contracts.cs` (interface `IEnlistmentService`, records `PlanItem`/`BackupSection`) plus `PortalConnector.UserAgent` and `PortalConnector.GetPortalCookiesAsync()` early. Until that commit appears in `git log`, work on parts that do not need it. Need a csproj change (e.g. a package)? Write it in your report and ask the lead; for the test project use its own csproj under `tests/engine/`.

v0.19 sources for porting: `git show main:<path>` (ENLIST is rewriting `PortalConnector.cs` in the working copy).

## Goals

1. Implement `docs/rework/BRIDGE_API.md` in the desktop host, replacing the v0.19 routes and the `postMessage` action protocol:
   - per-launch random token, injected into `index.html` as `<meta name="archerplan-token">` when served; `X-ArcherPlan-Token` required on `/api/*`; `Host` header check; SSE `GET /api/events?token=` with `hello` + 15 s heartbeats and multiple clients.
   - Session/account routes delegate to the existing `PortalConnector` methods (`OpenAsync`, `AddAccountAsync`, `SelectAccountAsync`, `SwitchAccountAsync`, `GetSessionAsync`, `SessionChanged`). Keep multi-account profiles working (each account = its own WebView2 profile). Add `GET /api/session` `profiles` from the existing saved-profile list.
   - Enlistment routes delegate to `IEnlistmentService` (ENLIST implements). Reject any body containing `finalize` or `IS_FINAL_CONFIRM` with `final-submit-blocked`.
   - Discord, flowchart, ArcherEye routes keep working.
   - Serve static files from the new UI layout (`index.html`, `src/**`, `assets/**`) with correct MIME types incl. `.woff2`, `.svg`, `.webp`, `.json`; `Cache-Control: no-cache` for html, long cache for fonts.
2. **Native portal HTTP channel** (`PortalHttp`): `HttpClient` + `CookieContainer` seeded from `PortalConnector.GetPortalCookiesAsync()`, the WebView2 user agent, `X-Requested-With: XMLHttpRequest`, matching `Referer`/`Origin`; form and JSON posts; detects a sign-in page/redirect or non-JSON answer -> re-seed cookies once and retry, else `authentication-required`; writes received `Set-Cookie` back to the WebView2 cookie manager through `PortalConnector.CookieManager` (ENLIST adds it in its phase 0) so the embedded portal and your client share one session. Bounded concurrency (start at 12, tune). The base URL is overridable with env `ARCHERPLAN_PORTAL_BASE` for the simulator (ENLIST uses the same variable). This removes the v0.19 bottleneck where every Course Finder call navigated and serialized the single portal WebView.
3. **Terms** (`TermResolver`, `GET /api/terms`): campus + `current` from Course Finder `GetAllDropDownList` (`IS_CURRENT_SESSION`), `target` from `IEnlistmentService.GetEnlistmentTermHintAsync()` when it returns a session, else the first session ordered after `current`, else the latest. Note the v0.19 bug in `PortalConnector.SearchCoursesAsync`: `ordered.find(x => id >= current.id)` returns the CURRENT session itself, which is why the planner mixed up the current and incoming term. Order sessions by parsed AY + term number (see `docs/rework/PORTAL_PROTOCOL.md` from ENLIST and the session label "AY 2026-2027 Term 1"), not only by id. Nothing hard-coded (no 155, no 2026).
4. **Fast catalog index** (`CatalogService`): `GET /api/catalog` serves the per-account, per-term disk cache instantly (`%LOCALAPPDATA%\ArcherPlan\cache\<profileKey>\<termId>\catalog.json`, atomic writes); `POST /api/catalog/index` fetches `GetCourseList` once then every course's sections (`GetCFData`) in parallel through `PortalHttp`, streaming `catalog-batch` events as results arrive, `catalog-progress`, then `catalog-done`; failures retried with backoff and reported; `force` re-fetches, otherwise only stale courses (slots go stale fast: treat > 20 min as stale for refresh, but serve stale data instantly). If ENLIST's protocol doc shows a bulk route (e.g. `GetCourseWiseSectionData` with many ids), use it when it works and fall back to per-course. Normalize offerings in C# into the BRIDGE_API `Offering` shape (port the v0.19 JS normalizer from `PortalConnector.SearchCoursesAsync`: schedule regex `[DAY - h:mm AM - h:mm PM : room]`, modality Online/F2F/Hybrid, capacity/enlisted/slots, ids) with unit tests on fixtures. Log measured timings (`log` event): courses, sections, elapsed ms.
5. **Curriculum** (`CurriculumService`, `GET /api/curriculum`) via `PortalHttp` (port the v0.19 `SyncCurriculumAsync` logic: `/StdCurriculumProgression/GetExamModelData/`, status mapping), cached per account.
6. **Process/UX hygiene for friends**: WebView2 runtime missing -> friendly dialog with the Evergreen download link instead of a crash; environment `AdditionalBrowserArguments = "--disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows"` so hidden-to-tray work is not throttled; Windows notification (tray balloon) for `auto-enlist` done/failed events and for "session signed out while auto-enlist is armed"; keep single-instance + port fallback + tray behaviour; window minimum size ~ 960x640, remember size/position.
7. Remove dead v0.19 code paths you replaced in your files (the old `postMessage` action handler, `/api/coursefinder*` routes) once the new routes exist.

## Verification

- xunit project `tests/engine/ArcherPlan.Engine.Tests` (references the desktop project): normalizer, term ordering/resolution (current vs target incl. AY rollover Term 3 -> next AY Term 1), token/Host checks, cache staleness, SSE formatting.
- `tests/engine/sim/routes-catalog.mjs` for the ENLIST simulator (`tests/engine/sim/server.mjs` loads every `routes-*.mjs`): `CourseFinder/GetAllDropDownList`, `GetCourseList`, `GetCFData` with a synthetic 1,300-course catalog and realistic latency (e.g. 80-200 ms per call). Measure a full index against it and report the time and request count (v0.19 baseline: 8 parallel in-page fetches behind one serialized WebView).
- `dotnet build` and `dotnet test` green; also `node tests/run.mjs` unaffected.

## Report

`docs/rework/reports/HOST.md`: routes implemented, measured index timings, tests, open issues, contract changes, and anything the lead must wire at integration.
