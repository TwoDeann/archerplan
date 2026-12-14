# Brief: CORE (pure planning logic: terms, storage, search, schedule generator)

Read `docs/rework/BRIEF_COMMON.md` and `docs/rework/BRIDGE_API.md` (shapes: `Term`, `Offering`, `Course`, `Meeting`, `PlanItem`) first.

## You own

`src/core/**`, `src/domain.mjs`, `tests/core/**` (and `tests/core/fixtures/**`).

Pure ES modules: no DOM, no network, no globals; they run in the browser (WebView2/Chromium) and in Node 24 for tests. UI-A (another agent, in parallel) builds the new UI on top of these exports, so **keep the names and signatures below** (add optional params freely). Commit early and often; UI-A integrates whatever has landed. v0.19 reference code: `git show main:src/app.mjs`, `git show main:src/domain.mjs`.

## Modules and required exports

### `src/core/time.mjs`
- `toMinutes("HH:MM") -> number`, `fromMinutes(n) -> "HH:MM"`, `formatTime("HH:MM", { style: "12h"|"24h" }) -> "9:15 AM"`
- `manilaNow(serverOffsetMs = 0) -> Date`, `formatManila(date, opts)`, `countdownParts(targetIso, nowMs) -> { days, hours, minutes, seconds, ms, totalMs, past }`
- Asia/Manila is UTC+8 with no DST; do not depend on the PC time zone.

### `src/core/schedule.mjs` (port + extend `src/domain.mjs`; keep `src/domain.mjs` exporting its old names by re-exporting so nothing breaks)
- `DAYS = ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"]`
- `meetingsOverlap(a, b) -> boolean`, `findConflicts(offerings) -> [{ a: id, b: id, day, start, end }]` (same-section duplicate meetings never conflict with themselves)
- `conflictsWith(offering, others) -> conflict[]`
- `totalUnits(offerings) -> number`, `dayLoad(offerings) -> { Mon: minutes, ... }`, `campusDays(offerings) -> string[]` (days with an F2F meeting), `gaps(offerings) -> [{ day, start, end, minutes }]`
- `calendarRange(offerings, { minStart = "07:00", maxEnd = "21:00" }) -> { start, end }` (auto-fit with padding)
- `layoutDay(blocks) -> blocks with { column, columns }` for overlapping blocks in a day column

### `src/core/terms.mjs`
- `parseTermName("AY 2026-2027 Term 2") -> { ay: "2026-2027", startYear: 2026, termNumber: 2 }` (tolerant of variants: "Term 2 AY 2026-2027", "2nd Term", "T2"; returns nulls if unknown)
- `compareTerms(a, b)`, `sortTerms(terms)`, `nextTerm(term, available)`
- `termLabel(term, { short })` -> "Term 2 · AY 2026–27" / "T2 AY26–27"
- `describeRelation(current, target) -> "next"|"same"|"later"|"earlier"|"unknown"` (DLSU has 3 terms per AY; Term 3 -> next AY Term 1)

### `src/core/storage.mjs`
- `createStore(kv = localStorageAdapter())` -> store with `getAccount(accountId)`, `getTermState(accountId, termId)`, `updateTermState(accountId, termId, fn)`, `getSettings(accountId)`, `updateSettings(accountId, fn)`, `subscribe(fn)`, `flush()`; writes debounced (~250 ms) and flushed on `pagehide`/`visibilitychange` by the caller.
- Key layout: one key per account+term (`archerplan:v2:<accountId>:term:<termId>`), one per account settings, one index key; never one giant blob.
- `TermState = { plans: [{ id, name, items: PlanItem[], createdAt, updatedAt }], activePlanId, enlistPlanId, watches: [], hidden: [], notes?: string }`
- Resilient: corrupt JSON -> keep a `.corrupt` backup copy and start clean; quota errors -> report via `subscribe` event, never throw into the UI.
- `migrateV019(kv, { accountId, targetTermId }) -> { migrated: boolean, summary }`: read the v0.19 keys (find them in `git show main:src/app.mjs`: planOccurrences, registeredClasses, pendingBaselineClasses, watches, saved searches, settings, window dates, webhook, flowchart, etc.), convert the plan to `PlanItem[]` as "Plan A (imported)" under the given target term, carry settings over, leave the old keys untouched. Registered/baseline lists are NOT imported as plan items (they were saved-in-portal classes).
- `localStorageAdapter()` and `memoryAdapter()` (for tests).

### `src/core/search.mjs`
- `buildIndex({ courses, offerings }) -> index` and `search(index, query, { limit = 50, filters }) -> { courses: [{ course, offerings, score }], total }`
- Query grammar (free text plus tokens): course code or name words, section token (`gemat y02`, `GEMATMW Y02`), `prof:santos`, `online`/`f2f`/`hybrid`, day tokens (`mon`, `tth`, `mwf`), `after:9`/`before:3pm`, `open` (slots > 0), group tokens `ge`, `lc`, `misc` (derive the GE/LC/Misc rules from the v0.19 advanced-search filter in `git show main:src/app.mjs`).
- `filters = { modality, days, earliest, latest, openOnly, group, curriculum: Set<code>|null, professor }`
- Ranking: exact code > code prefix > code contains > name word prefix > professor match; ties by code.
- `suggest(index, text, limit = 8)` for type-ahead (codes and names).
- Performance (tested): build < 60 ms and query < 4 ms (median) on a synthetic 1,300-course / 15,000-section catalog.

### `src/core/generator.mjs` + `src/core/generator.worker.mjs`
- `generateSchedules({ courses: [{ courseCreationId, code, offerings: Offering[], lockedSectionId? }], fixed: Offering[] /* already saved in Archers Hub, always included */, constraints, weights }, { limit = 30, signal, onResult }) -> Promise<Result[]>`
- `constraints = { earliest?: "HH:MM", latest?: "HH:MM", daysOff?: string[], modality?: "any"|"online"|"f2f", openOnly?: boolean, minGapMinutes?: number, avoidProfessors?: string[], preferProfessors?: string[] }`
- `Result = { offerings: Offering[], score: number, stats: { campusDays, daysOff, earliest, latest, totalGapMinutes, units }, reasons: string[] /* short human explanations, e.g. "Fridays free", "Done by 3:00 PM" */ }`
- Algorithm guidance: filter candidates by constraints first; group sections with identical meeting patterns (explore one pattern, expand sections afterwards: big branching cut); order courses by fewest patterns; per-day bitmasks at 5-minute resolution for O(1) conflict checks; branch-and-bound on score; dedupe; abortable via `signal`; stream results via `onResult`. If a course has no feasible candidates, return a diagnostic (`{ infeasible: [{ code, reason }] }`) instead of an empty silence.
- Worker wrapper: `generator.worker.mjs` (module worker) with a tiny message protocol; `createGeneratorClient()` exported from `generator.mjs` that uses the worker when `Worker` exists and runs inline otherwise.
- Performance (tested): 8 courses x 40 sections each -> top 30 in < 150 ms inline in Node.

### `src/core/plan.mjs`
- `createPlan(name)`, `addItem(plan, offering)`, `removeItem(plan, courseCreationId)`, `swapSection(plan, courseCreationId, offering)`, `setBackups(plan, courseCreationId, sectionIds[])`, `moveBackup(...)`
- `resolvePlan(plan, offeringsById) -> { offerings, missing: PlanItem[] }` (handles stale section ids by matching code + section label)
- `diffAgainstSaved(planOfferings, savedOfferings) -> { keep, add, drop }` (drop = saved but not in plan; ArcherPlan never drops saved classes automatically, the UI shows it as info)
- `validatePlan(planOfferings, savedOfferings, { maxUnits }) -> { ok, conflicts, units, overCap, fullSections, warnings: string[] }`
- `createHistory(limit = 100)` -> `{ push(state), undo(), redo(), canUndo, canRedo }`

### `src/core/watch.mjs`
- Port the v0.19 watch logic (course watches, exact-class watches, saved-search watches) to pure functions: `snapshot(offerings, watches)`, `diffSnapshots(prev, next) -> changes[]` (new sections, slots opened, slots filled, removed), `discordPayload(changes, { userId }) -> { content, embeds, allowed_mentions }`.

## Tests (`tests/core/*.test.mjs`, node:test)

- Unit tests per module with invented fixtures; a synthetic catalog generator in `tests/core/fixtures/synth.mjs` (deterministic seed, realistic DLSU-like codes such as `CCPROG3`, `GEMATMW`, sections `S11`, `Y02`, `X21`, meeting patterns MW/TH/F/S, online rooms) used by the perf tests.
- Term tests include AY rollover and "current vs target" relations; storage tests include migration from a v0.19 localStorage snapshot fixture and corruption handling.
- Keep `tests/core/domain.legacy.test.mjs` passing (domain.mjs compatibility).

## Report

`docs/rework/reports/CORE.md`: exports delivered (exact signatures), measured perf numbers, migration mapping table (v0.19 key -> v2), open issues.
