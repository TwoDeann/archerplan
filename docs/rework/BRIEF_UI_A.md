# Brief: UI-A (complete UI/UX rework with impeccable: foundations, planner, enlist center)

Read `docs/rework/BRIEF_COMMON.md` and `docs/rework/BRIDGE_API.md` first.

## You own

`index.html`, `src/main.mjs` (new entry), `src/ui/**`, `src/styles/**`, `src/bridge.mjs`, `assets/**` (keep the existing DLSU logo files), `server.mjs`, `dev/**`, `tests/ui/**`, `PRODUCT.md`, `DESIGN.md`.

Do not edit `src/app.mjs` / `src/styles.css` (old v0.19 UI, reference only; the lead deletes them later) or `src/core/**` (CORE agent, in parallel, delivering the modules listed in `docs/rework/BRIEF_CORE.md`: time, schedule, terms, storage, search, generator, plan, watch). Import from `src/core/*` as their commits land (`git log --oneline -- src/core`). If something you need is missing at the end, note it in your report; do not write it inside `src/core`.

## Use the impeccable skill (the user asked for it; the lead will check that it was really used)

1. `skill_view(name='impeccable')`, then run its context launcher once from the repo root: `C:/Users/deanr/AppData/Local/hermes/skills/creative/impeccable/scripts/impeccable.cmd context` (the skill text calls it `.hermes/skills/impeccable/scripts/impeccable`; the base dir is `C:/Users/deanr/AppData/Local/hermes/skills/creative/impeccable`). Follow its directives.
2. This is a **redesign** (replacement world, the old look is anti-reference): run the `init` playbook and write `PRODUCT.md` from the answers below (do not ask the user; he is not available to you), then `new-work` (world + comps as needed) and write `DESIGN.md`. Read `reference/craft-floor.md` before UI edits.
3. Build, then run the passes that match the request: `animate`, `adapt`, `onboard`, `clarify`, `harden`, `optimize`, `audit`, `polish`. Run the deterministic detector (`impeccable detect` via the launcher, or `npx impeccable detect` if the launcher lacks it) on the result and fix its findings. Look at the rendered UI (the skill's `shot` command or the browser tool on `http://127.0.0.1:4173`) at 1280x800, 1920x1080, 960x700 and 2560x1440 and fix what you see before looking again.
4. In your report, list the impeccable commands/playbooks you ran and the detector result.

### PRODUCT.md answers (from the user and lead)

- Product: ArcherPlan, a Windows desktop app (portable EXE) for De La Salle University students to plan next term's class schedule from the live Archers Hub catalog and auto-enlist the moment their enlistment window opens. Students share the EXE with friends; each signs in with their own Archers Hub account inside the app.
- Users: DLSU undergraduates, on laptops (1366x768 to 1920x1080 most common, some 1440p/4K), under time pressure during enlistment week, often anxious about slots filling. Many are first-time users who got the EXE from a friend.
- Jobs: (1) pick courses for next term and find a conflict-free schedule they like, fast; (2) set backups; (3) arm auto-enlist and trust it; (4) watch full courses for openings; (5) check graduation progress.
- Pain points with the old version (the user's words): slow, confusing, especially planning calendars and auto-enlisting for the next term; it confused the current term with the next term; indexing subjects was slow.
- Mode: Operate (tool/app). Precision, scanability, trust. Delight through smoothness and clarity, not decoration.
- Tone: confident, calm, student-friendly, plain words (no portal jargon like "academic session id"). Taglish is not needed; English.
- Brand: DLSU green heritage (the university's green and white) is welcome; it must not look like the Archers Hub portal or a generic admin template. The DLSU seal exists in `assets/`.
- Must-haves: always-visible target term; motion that feels smooth (the user's Windows has reduced motion ON and he still wants animation: give a Motion setting System/Full/Reduced; reduced = gentle crossfades); responsive 900 px to 4K; offline-safe (no CDN fonts or scripts at runtime: self-host OFL fonts as woff2 or use a system stack).

## Architecture

- No framework required; vanilla ES modules with a small reactive store (signals or a subscribe/emit store), render functions per view, event delegation, keyed list updates, virtualized long lists (> 200 rows). A framework is acceptable only if vendored locally with no build step required at runtime, and you justify it in the report.
- `src/bridge.mjs`: token from `<meta name="archerplan-token">`, `api.get/post` with timeout + AbortController, typed helpers for every BRIDGE_API endpoint, `events.on(type, fn)` over EventSource with auto-reconnect and backoff.
- `server.mjs` (dev only, Node): serves the new UI and implements the **whole** BRIDGE_API with realistic invented fixtures in `dev/fixtures/` (a fictional student; ~1,300 courses / ~15k sections, generate them with a script in `dev/`), SSE events, simulated catalog indexing progress (batches over ~3 s), a simulated enlistment window (opens N seconds after server start, `?opensIn=` / env `MOCK_OPENS_IN`), simulated auto-enlist phases and results, and a signed-out state toggle. Keep the real Discord proxy endpoints from the old `server.mjs` working. Token `dev`, injected into the served `index.html` the same way the desktop host does.

## Experience to build (wave 1 scope)

1. **First run / onboarding**: Welcome -> "Sign in with Archers Hub" (calls `/api/session/sign-in`; native window opens) -> **confirm target term** ("You're planning for Term 2, AY 2026–27. You're currently in Term 1." with a way to change) -> catalog indexing with live progress (usable before it finishes) -> planner. Returning users land straight in the planner with data from cache.
2. **App shell**: header with account switcher (multi-account), a **term pill that always shows the target term** (and a quieter "Now: Term 1"), connection/indexing status, and an enlistment countdown chip when a window is known; navigation: Plan, Enlist, Search, Watchlist, Progress, Settings. Search/Watchlist/Progress get designed empty shells for wave 2 (UI-B ports their features later); Settings in wave 1 covers account(s), target-term override, Motion, manual window fallback, clear cache.
3. **Planner** (the heart; make planning calendars easy):
   - Course basket for the target term: add courses via instant search (CORE `search.mjs`; curriculum-eligible courses suggested first; `/` and Ctrl+K focus a command palette).
   - Weekly calendar (Mon–Sat, Sun when needed; auto-fit hours), smooth placement animations, conflict highlighting with a one-line explanation, F2F vs online styling, units counter vs cap.
   - Section picker for the focused course: rows with section, professor, modality, meeting chips, slots bar, full/conflict badges; hover = ghost preview on the calendar; click/Enter = place; keyboard arrows.
   - Backups per course (ordered fallback sections used by auto-enlist; drag to reorder).
   - **Generate schedules** with a preference sheet (earliest/latest, days off, online/F2F, open only, avoid/prefer professors) using CORE's generator client; browse results as mini week previews with reasons; apply one.
   - Multiple plans per term (Plan A/B/C tabs; one starred as "the plan to enlist").
   - Undo/redo (Ctrl+Z / Ctrl+Y).
   - Classes already saved in Archers Hub for the target term (`/api/enlistment/saved`) show as locked; current-term classes never appear here.
4. **Enlist center** (one page that explains itself): checklist (Signed in / Plan ready: N classes, units, 0 conflicts / Window: e.g. opens Mon 5 Jan, 9:00 AM PHT, from portal or manual / Auto-enlist armed), the exact diff (keep / add, with backups), a large countdown, **Arm auto-enlist** and **Save now** (enabled when open) with a clear confirmation, live activity log from `auto-enlist`/`log` events, per-class results, "Open Archers Hub" button, and the plain statement that ArcherPlan stops at Save & Next and the student reviews/Final-Submits in Archers Hub.
5. Errors and edge states designed, not afterthoughts: signed out mid-session, catalog stale/partial, portal unreachable, window closed, section went full, term changed since the plan was made (offer copy-to-new-term).

## Quality bars

- 60 fps interactions (transform/opacity animation only), first paint < 300 ms from the local server, no layout thrash, search keystroke-to-render < 16 ms on the mock catalog.
- WCAG AA contrast, visible focus, ARIA roles for listbox/grid/dialog, live regions for enlistment results, full keyboard use.
- `tests/ui/*.test.mjs`: bridge client (token header, timeout, SSE reconnect logic with a fake EventSource), store logic, and an API-conformity test that starts `server.mjs` on a free port and checks every BRIDGE_API endpoint's response shape.

## Report

`docs/rework/reports/UI-A.md`: impeccable commands run + detector output, screenshots taken (paths under `tmp/` are gitignored; list them), what is done per section above, open issues, contract changes, and the wave-2 handoff notes (patterns/components UI-B must reuse).
