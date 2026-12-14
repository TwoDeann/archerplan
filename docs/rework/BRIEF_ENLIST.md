# Brief: ENLIST (portal reverse engineering + instant enlistment engine)

Read `docs/rework/BRIEF_COMMON.md` and `docs/rework/BRIDGE_API.md` first.

## You own

- `ArcherPlan.Desktop/PortalConnector.cs` (embedded Archers Hub WebView2: sign-in, session, in-page scripts)
- `ArcherPlan.Desktop/Enlistment/**` (new): `Contracts.cs`, `EnlistmentService.cs`, `AutoEnlistJob*.cs`, `PortalScripts/*.js` (embedded resources)
- `ArcherPlan.Desktop/ArcherPlan.Desktop.csproj` (only for your embedded resources; HOST asks you for other changes)
- `docs/rework/PORTAL_PROTOCOL.md` (new), `docs/ENLISTMENT_REVERSE_ENGINEERING.md`, `docs/REVERSE_ENGINEERING.md`
- `tests/engine/enlist/**`, `tests/engine/sim/server.mjs`, `tests/engine/sim/routes-enlistment.mjs`, `tests/engine/sim/fixtures/enlist-*`, `tests/clone_enlistment_test.mjs`, `tests/engine/ArcherPlan.Engine.Tests/Enlist*.cs`

HOST (another agent, working in parallel) owns `Form1.cs`, `Program.cs`, `ArcherPlan.Desktop/Host/**`, the bridge routes, the native HttpClient channel, terms, catalog, curriculum, and the C# test project skeleton. HOST calls your service through the interface below.

## Phase 0 (do this first, commit within your first few steps): the interface HOST compiles against

Create `ArcherPlan.Desktop/Enlistment/Contracts.cs`:

```csharp
using System.Text.Json;
namespace ArcherPlan.Desktop.Enlistment;

public sealed record BackupSection(string SectionCreationId, string Section);
public sealed record PlanItem(string CourseCreationId, string SectionCreationId, string Code, string Section, IReadOnlyList<BackupSection> Backups);

public interface IEnlistmentService
{
    Task<JsonElement> GetWindowAsync(string termId, CancellationToken ct = default);   // BRIDGE_API GET /api/enlistment/window
    Task<JsonElement> GetSavedAsync(string termId, CancellationToken ct = default);    // GET /api/enlistment/saved
    Task<JsonElement> PreviewAsync(string termId, IReadOnlyList<PlanItem> items, CancellationToken ct = default); // POST preview
    Task<JsonElement> SaveAsync(string termId, IReadOnlyList<PlanItem> items, CancellationToken ct = default);    // POST save
    JsonElement GetAutoJob(string termId);                                               // GET /api/enlistment/auto
    Task<JsonElement> ArmAsync(string termId, IReadOnlyList<PlanItem> items, DateTimeOffset? opensAt, DateTimeOffset? closesAt);
    Task DisarmAsync(string termId);
    Task<JsonElement?> GetEnlistmentTermHintAsync(CancellationToken ct = default);       // academic session of the active/announced enlistment activity, if the portal exposes it
    event Action<string, object>? Event;                                                 // ("auto-enlist"|"enlistment-saved"|"window"|"log", payload)
}
```

Also add to `PortalConnector` (keep all existing public members and signatures, HOST uses them): `public string UserAgent { get; }` (WebView2 UA once created) and `public Task<IReadOnlyList<Microsoft.Web.WebView2.Core.CoreWebView2Cookie>> GetPortalCookiesAsync()` for `https://archershub.dlsu.edu.ph/` (or `ARCHERPLAN_PORTAL_BASE` when set), and `public Microsoft.Web.WebView2.Core.CoreWebView2CookieManager? CookieManager` (HOST writes `Set-Cookie` results from its HttpClient back through it). Honour `ARCHERPLAN_PORTAL_BASE` (dev/test only) for every portal URL in PortalConnector. Make `dotnet build` pass with a stub `EnlistmentService` that throws `NotImplementedException` if needed, and commit. Tell nobody; HOST checks `git log`.

## Phase 1: reverse engineering -> `docs/rework/PORTAL_PROTOCOL.md`

From `research/portal-scripts/Enlistment_V2.js` (and `Enlistment.js`, `CourseFinder.js`), with line references, document precisely:

1. Page init: which request fills which hidden field/global: `#hdfAcademicSessionId`, `#hdfEnlistmentRuleId`, `#hdfRuleAllocationId`, `campusNo`, `curriculumCreationId`, `enrollmentSemesterId`, `IsExamRegistration`, `Is_AutoAdvising`, `EnlistmentMethod`, `IsAllowMultiAttempt`, `IsAllowMultiRestriction`, `DownPayCheck`, `#ddlStep2Section`, travel-gap config, credit limits. What `GetAllDropDown` returns and how the page decides the activity is open / not open ("Enlistment Activity is currently not available"). Whether the portal exposes the window start/end time (so ArcherPlan can show the real opening time instead of manual dates).
2. Step 1 -> Step 2: does Step 1 ("Student Details": campus, modality, provisional semester, enrollment method, section mode) send any request that must happen before Save & Next will succeed? Which?
3. Step 2 course rows: which request returns them (`GetAllCourseSectionData`, `GetCourseWiseSectionData`), the row fields, how section options are built, and how already-saved selections show up on load (pre-checked rows? which field/flag?).
4. The `#btnEnlistment` (Save & Next) click handler: exactly how `EnlistmentArray` / `CourseSelectionList` items are built (every field and its source), plus `BucketSegmentArray`, `EnlistmentFeeArray`, `EnlistmentAdditionalDetails`, `CrossCamousEnlistmentArray`, `EnlistmentClashArray`; all client-side validations before `SubmitEnlistment` (required sections, credit min/max, prerequisites/co-requisites, equivalence, clash via `/Enlistment/GetCourseClashDetails/`, travel gap). `SubmitEnlistment` is at ~line 3689.
5. Whether `SaveEnlistmentData` with `INSERT_UPDATE_STUDENT_ENLISTMENT` replaces the student's whole selection set or merges, judged from the client code (the page always sends every checked row, including previously saved ones?). Response codes (`"1"`, `"-786"`, `"-120"`, `"-7"`, `"-777"`, others) and what `CommonCallBack` shows for each, and how a full section is reported.
6. Course Finder routes and the session list fields (`IS_CURRENT_SESSION`, ordering) for HOST's term resolver; whether `GetCourseWiseSectionData` accepts many course ids in one call (bulk section fetch) and when it is usable.
7. Any session keep-alive / timeout behaviour visible in the scripts.

Be explicit about what is certain (read in code) vs inferred. HOST reads sections 1, 6 and 7 for terms/catalog, so commit the doc as soon as those are written, then finish the rest.

## Phase 2: instant enlistment engine (`EnlistmentService`)

Design (lead decision; deviate only with a reason in the report):

- **Primary path = direct Save & Next from the page context.** Keep the hidden portal WebView parked on `Enlistment_V2/Index/2` while a job is armed (a closed-window page is fine: same-origin `fetch` works and carries the real cookies, headers, and origin). At submit time run one in-page script that: reads the activity config (`GetAllDropDown`), reads the student's Step 2 rows/sections (`GetAllCourseSectionData` / `GetCourseWiseSectionData`) and current saved selections, builds the `SaveEnlistmentData` body exactly the way the page's own handler would (existing saved selections + planned additions, `IS_FINAL_CONFIRM: 0`, `COMMAND_TYPE: "INSERT_UPDATE_STUDENT_ENLISTMENT"`), POSTs it, and returns the parsed result. Target: < 1 s from "window open detected" to response, versus tens of seconds before.
- Put the payload builder in a pure JS file (`PortalScripts/enlist-core.js`, no DOM access) with a thin page wrapper (`PortalScripts/enlist-page.js`) so node tests can load the builder directly. Embed them as resources.
- **Fallback path = page-driving** (improved v0.19 logic): select sections, check rows, click `#btnEnlistment`, wait for Step 3. Cut the artificial waits (v0.19 waited 60 ms per section change, up to 12 s for Step 2, refreshed a stale closed page at most once per 8 s). Use it when the direct path cannot build a payload (missing config fields) or returns an unrecognised response.
- **Local validation before any write**: no time conflicts among the final set, credits within the portal's limit when known, every item resolves to a live section id. Refuse with a clear status otherwise.
- **Backups**: if the portal reports a full section (or the section has 0 slots in the fresh row data), swap that course to its next backup section and resubmit immediately. Report per-class results.
- **Window detection + timing** (runs in C#, not UI timers, so it keeps working while the app is hidden to tray): server clock offset from the HTTP `Date` header; from T-15 min keep the session alive (light same-origin request every few minutes; raise a `log` + `window` event at once if the session is signed out so the user can sign in before opening); T-60 s re-park/refresh the enlistment page and pre-warm; from T-3 s poll the activity config every ~300 ms (with jitter) until open, then submit immediately; back off to 1 s after the first minute; stop polling at `closesAt` or after 15 min without opening. If `opensAt` is unknown, poll at 2 s until armed-and-open.
- Persist armed jobs to `%LOCALAPPDATA%\ArcherPlan\jobs\<profileKey>\<termId>.json` and re-arm after restart. Raise `auto-enlist` events on every phase change, `enlistment-saved` with the fresh saved list after success.
- **Final Submit guard**: the builder throws if `IS_FINAL_CONFIRM` is anything but 0; no code path references `btnConfirmEnlistment` except to assert it is never clicked. Test both.
- Term safety: every method takes `termId`; refuse (status `term-mismatch`) if the portal's enlistment academic session differs from the requested term.

## Phase 3: verification without the live portal

- `tests/engine/sim/server.mjs`: a small Archers Hub simulator (node http) that serves the enlistment page route and emulates `GetAllDropDown` (closed until a configurable open time, then open), the Step 2 data routes, `SaveEnlistmentData` (replace semantics, response codes, full sections, credit cap), status/report routes, and `Date` headers. It loads every `tests/engine/sim/routes-*.mjs` module so HOST can add catalog routes in its own file. The portal base URL is overridable with env `ARCHERPLAN_PORTAL_BASE` (dev/test only; coordinate the name with HOST, who uses it too).
- Node tests (`tests/engine/enlist/*.test.mjs`): builder output for fixtures (keeps saved items, adds planned, `IS_FINAL_CONFIRM` 0, backups swap, conflict refusal, term mismatch), timing loop logic if written in JS, and an end-to-end run of `enlist-page.js` against the simulator in node (fetch available in Node 24) measuring open-to-saved time.
- Stretch: a parity test that runs the portal's own Save & Next handler from `research/portal-scripts/Enlistment_V2.js` in jsdom (dev dependency) with fixture data and compares its request body with our builder's. If it is not feasible with reasonable effort, document the field-by-field mapping with line references instead and say so.
- `dotnet build` green. Update `docs/ENLISTMENT_REVERSE_ENGINEERING.md` to the new design.

## Report

`docs/rework/reports/ENLIST.md`: protocol findings summary, the design as built, measured timings from the simulator, what is certain vs inferred about the live portal, and a short "what the user must verify on the real portal" checklist (e.g. run Preview on the real page once and compare with a manual Save & Next).
