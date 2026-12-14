# Product

<!-- impeccable:product-schema 1 -->

> Source note: written by the UI-A agent during `impeccable init` for the v1 rework. The user was not reachable from the agent session (no structured question tool, unattended subagent), so every fact below comes from the lead's written brief (`docs/rework/BRIEF_COMMON.md`, `docs/rework/BRIEF_UI_A.md`), which records the user's own words. Facts inferred by the agent rather than stated in the brief are marked *(inferred)*.

## Platform

web

(Shipped inside a Windows desktop host: a portable single-file EXE, WinForms + WebView2, serving this web UI from a loopback listener. WebView2 is Chromium, so modern CSS and ES modules are available. The dev mock server `npm start` serves the same UI in a normal browser.)

## Users

- DLSU (De La Salle University, Manila) undergraduates planning **next term's** class schedule.
- Mostly on laptops: 1366x768 to 1920x1080 is the common case; some 1440p and 4K screens. The app window can be as narrow as ~900 px.
- Used under time pressure during enlistment week, often anxious about slots filling up.
- Many are first-time users who received the EXE from a friend. Each person signs in with their own Archers Hub account inside the app; nothing is shared between PCs. Some students manage more than one account on one PC (multi-account switcher).

## Product Purpose

ArcherPlan lets a student pick courses for the next term from the live Archers Hub catalog, find a conflict-free weekly schedule they like, set backup sections, and auto-enlist the moment their enlistment window opens. Success means: the plan is built in minutes, the student trusts what will be submitted, and the saved plan reaches Archers Hub within about a second of the window opening.

Jobs, in order of importance:
1. Pick courses for next term and find a conflict-free schedule they like, fast.
2. Set backups (ordered fallback sections per course).
3. Arm auto-enlist and trust it.
4. Watch full courses for openings.
5. Check graduation progress.

## Positioning

The only tool that plans against the student's own live Archers Hub data (catalog, curriculum, classes already saved for the term) and then performs the Save & Next step itself, instantly, at window open, while never doing Final Submit. The student always reviews and Final-Submits inside Archers Hub.

## Operating Context

- Enlistment week rituals: checking the enlistment window date, comparing sections with friends, refreshing the portal as slots fill, keeping a list of backup sections.
- Archers Hub (archershub.dlsu.edu.ph) is the official portal; ArcherPlan shows it embedded for manual steps ("Open Archers Hub").
- The app may run hidden in the tray while auto-enlist waits for the window.
- Offline-safe: no CDN fonts or scripts at runtime.

## Capabilities and Constraints

- Every plan, saved-class list, catalog and auto-enlist job is keyed to an explicit **target term**. The UI always says which term the student is planning for, and keeps current-term (now taking) classes out of the next-term calendar.
- Nothing hard-codes a specific academic year, term or window date; a new enlistment period means a new target term with an empty plan (copy-from-previous offered).
- Auto-enlist stops at Save & Next. Final Submit is never sent by ArcherPlan (hard safety rule).
- Classes already saved in Archers Hub for the target term are kept; ArcherPlan never drops them automatically.
- Catalog index (~1,300 courses / ~15k sections per term) is cached on disk per account + term and searchable instantly; refreshed in the background.
- Multiple plans per term (Plan A/B/C), one marked as the plan to enlist. Undo/redo.
- Terminology: "target term" internally; in the UI say "planning for Term 2, AY 2026–27" and "Now: Term 1". Never surface portal jargon such as "academic session id".
- Desktop window range: ~900 px wide to 4K.
- Integrations kept from v0.19: Discord webhook alerts for watchlist changes, flowchart (curriculum) file parsing, ArcherEye professor ratings.

## Brand Commitments

- Name: ArcherPlan.
- DLSU green-and-white heritage is welcome; the DLSU seal exists at `assets/dlsu-logo.png`.
- Must not look like the Archers Hub portal or a generic admin template.
- The v0.19 look (dark green glow panels, DM Sans + Space Grotesk, sparkle glyphs) is the anti-reference for this redesign.
- Voice: confident, calm, student-friendly, plain English words.

## Evidence on Hand

- No real student data may be shown or committed. Fixtures and screenshots use an invented sample student and invented catalog data (generated in `dev/`).
- No testimonials, usage numbers or endorsements exist; none may be invented.
- DLSU seal: `assets/dlsu-logo.png`.

## Product Principles

1. **Always know which term.** The target term is visible everywhere a decision is made; current-term data never leaks into the next-term plan.
2. **Trust before speed, then speed.** Show exactly what will be sent (keep / add / backups) before arming; then make it instant.
3. **Usable immediately.** Cached data appears first; indexing and syncing happen in the background with visible progress, never blocking work.
4. **One obvious place per job.** Plan in the planner, enlist in the Enlist center, settings in Settings; first run is sign in, confirm term, done.
5. **Calm under pressure.** Plain words, one primary action at a time, errors that name the problem and the recovery.

## Accessibility & Inclusion

- WCAG 2.2 AA contrast, visible focus, full keyboard use, ARIA roles for listbox/grid/dialog, live regions for enlistment results.
- The user's Windows has prefers-reduced-motion ON and he still wants animation: a Motion setting (System / Full / Reduced); Reduced keeps gentle crossfades and opacity changes rather than removing motion.
