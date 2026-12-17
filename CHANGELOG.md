## 1.2.2 — Enlisted tab, safe changes to enlisted classes, exact class-type filters

- **Enlisted tab.** Shows the classes Archers Hub actually has saved for the term, separate from your plans, with a week view, units and on-campus days. While enlistment is open it re-checks every minute and tells you (in-app and with a Windows notification) if something changed in Archers Hub, like a dissolved section. When enlistment is closed it shows the last list it saw.
- **Change enlisted classes safely.** Add a class, remove one, or change a section. Changes are staged first, and nothing is sent until you press **Review & confirm**: the dialog lists exactly what's added, changed and removed and what stays. Only those changes are sent. Classes that aren't part of the change are never touched.
- **Guards against losing classes.** ArcherPlan reads your enlisted classes from Archers Hub right before saving and refuses to save if they changed since you reviewed them, if it can't read them, or if the request would drop or move a class you didn't confirm. A swap is all-or-nothing: if the new section can't be selected, the old one isn't removed. Removing every class isn't possible from ArcherPlan. Afterwards it re-checks Archers Hub and warns you if anything is missing.
- **Auto-enlist only adds.** It can never remove or re-section an enlisted class.
- **Save to Archers Hub** in Enlist uses the same review, so you see what stays before anything is saved.
- **Class-type filters are exact.** Online shows only fully online sections; Hybrid sections now have their own filter and badge in the Plan sections list instead of showing under Online and On-site.

## 1.2.1 — ArcherBot understands you better, shows its work, and looks things up

- **Smarter requests.** "As much online as possible" is now a preference instead of a hard rule, "at least 2 majors" is honoured first, and time limits can apply to on-site classes only ("no classes before 9 or after 3 if it's on-site"). When something can't be met, ArcherBot says exactly why (e.g. "CSARCH2: no online section, and no on-site section 9am–3pm", "STDISCM: needs CSALGCM").
- **Shows its work.** Longer requests show live progress, then a "Worked for 2s" line you can open to see each step: what it checked, what it picked and what it left out.
- **Looks things up.** Questions about dates, deadlines, dropping, refunds, leave of absence, fees and procedures are answered from official DLSU pages, with numbered citations and the sources you can open. Older pages are marked.
- **Clearer drafts.** Every course shows its name, whether it's a Major, GE or Lasallian core, and whether it's Online, Hybrid or On-site; the week view has a legend. Follow-ups like "none of those are majors" now know what was drafted.
- Fixed the double focus outline on the message box. Course types are read from the portal when it sends them.

## 1.2.0 — ArcherBot, prerequisite-aware progress, share plans, in-app updates

- **ArcherBot.** A schedule assistant in the sidebar. Ask for a whole schedule ("full online", "21 units, mostly majors", "majors I haven't taken, Mon–Fri 9 to 4"), for sections ("any fully online GEs with slots?"), or "how delayed am I?". Drafts are built by ArcherPlan itself from your curriculum and the live catalog (prerequisites met, no clashes, your saved classes kept) and are added as a **new plan**; your existing plans are never changed. It only answers DLSU schedule and planning questions.
- **Prerequisites done properly.** Hard (must pass), soft (must have taken, even if failed) and co-requisites (same term) are read from your curriculum. Courses you can't take yet show a "Needs …" lock in search and Progress, and the graduation check now counts your longest prerequisite chain, not just units.
- **Share a plan.** Plan → Share → Copy share code gives one line to paste in Discord or Messenger. A friend pastes it anywhere in ArcherPlan to preview it and add it as a new plan (same term: sections and backups included; other term: just the courses). Only your first name goes into the code. Also works to move a plan to another PC.
- **Share as an image.** Copy or save your week as a clean PNG.
- **Updates.** ArcherPlan checks GitHub for a new version at launch and every 6 hours, shows "Update to x.y.z" in the sidebar (plus a Windows notification when it's in the background), and updates in one click: it downloads the new EXE, checks its SHA-256, swaps it in place and restarts. Plans, sign-ins and auto-enlist carry over. Updating is blocked while auto-enlist is about to run.

## 1.1.0 — own title bar, curriculum search, Find classes, smarter watchlist, ArcherEye ratings

- **Window.** The app now draws its own title bar on a real Windows frame: shadow, snapping, Win+arrow keys and resizing all work, and there is no second bar. Navigation moved into a sidebar (icon rail on smaller screens). Minimize goes to the taskbar; closing still keeps auto-enlist running from the tray.
- **Course search** in the planner shows your remaining curriculum by default (not taken yet or failed, failed first with a badge). Switch to All for everything offered.
- **Find classes** (filter button or Ctrl+K): class type (online/on-site/hybrid), professor, section, only-on days, time window, open or full, fits my plan. Click a section to put it in your plan.
- **Watchlist** can watch a course, all courses in a plan, or a whole search. It reports new sections, full classes that open, and added slots, in the app, as a Windows notification when ArcherPlan is in the background, and on Discord. Checks refresh the watched courses in one batch.
- **ArcherEye ratings are back.** ArcherPlan mirrors ArcherEye's public reviews once a day (about 2,400 reviews, a few seconds) and matches professors locally, so ratings are instant, work offline, and show on every section with a detail popover.

## 1.0.0 — complete redesign, instant auto-enlist, term-safe planning

- **New interface.** Near-native desktop feel: unified toolbar (term, segmented navigation, auto-enlist status with countdown, search), courses source list, week calendar that fits your screen, sections inspector with live preview (hover a section to see it on your week, overlaps in red), ordered backups, Plan A/B, undo/redo, command palette (Ctrl+K), translucent menus. Minimal copy throughout. Light and dark themes, Motion setting (Auto / Full / Reduced), offline fonts.
- **Term separation.** Everything is keyed to the term you're planning for; the term you're taking now is shown separately and never mixed in. Fixes the 0.19 bug where Course Finder searches could resolve to the current term. New enlistment periods are detected and offered.
- **Faster, sturdier auto-enlist.** Runs in the native host (survives the window being hidden and app restarts), wakes Archers Hub a minute early, checks every ~350 ms from the opening time, then drives Archers Hub's own Save & Next with backups for full sections. Saved classes are kept; Final Submit is blocked.
- **Instant catalog.** Courses are fetched in parallel inside the signed-in portal page and cached on disk per account and term, so search is instant on the next launch and refreshes in the background.
- **Auto-arrange** generator (worker thread) with days-off, time window, open-only and preferred professors.
- **Enlist** page with a checklist, exactly what will be saved, countdown, activity log and manual save.
- Watchlist with Discord alerts, Progress with a graduation check and flowchart import, multi-account settings, export/import of plans.
- Plans are mirrored to disk by the host so they survive a port change or WebView2 cache reset. v0.19 plans are imported once.

## 0.19.20 — additive Save & Next preservation and live-window recovery

- Instant auto-enlist now refreshes a stale closed enlistment page, waits for delayed Step 2 controls, and lets the live Archers Hub window override an expired manual end date.
- Save & Next selects only the requested not-yet-registered sections, preserves every already checked row, verifies the requested rows stayed checked, and never clicks Final Submit.
- Added a clone regression covering an existing checked selection plus a new class, delayed Step 2 rendering, Step 1 advancement, stale identifiers, and zero Final Submit requests.

## 0.19.19 — registered/pending planner split and staged Save & Next changes

- Separated synced Archers Hub registrations from editable, not-yet-registered incoming-term classes.
- Sync now keeps registered classes read-only in the planner and submits only pending additions without reconciliation removals.
- Prepare Save & Next now stages a compact diff containing only `+` additions and `−` removals; it never sends a portal action by itself.
- Preserved Course Finder meeting modality and schedules when Step 3 exposes only human-readable rows.
- Added schedule-sync and search loading indicators plus durable registered/baseline planner persistence.
- Advanced Search now marks registered sections as read-only instead of offering a second planner addition.

## 0.19.18 — parse live Step 3 registered-course rows
- Matches the live Archers Hub `#tblRegisteredCourses` structure observed in Chrome, including its visible column layout and rows with no hidden creation IDs.
- Extracts course code, name, credits, section, and the full two-day schedule from the rendered Step 3 table instead of treating the entire row as a course name.
- Accepts the portal's hyphen-delimited schedule format, ignores table headers, and keeps stable code/section fallbacks until Course Finder supplies creation IDs.
- Keeps planner reconciliation and the no-final-submit guard intact.

## 0.19.17 — recover saved-class sync
- Serializes Course Finder, enlistment-window polling, Save & Next, and saved-status operations that share the embedded Archers Hub WebView2 session.
- Makes Step 3 detection tolerant of lower-case, wrapped, and dynamically rendered portal markup while excluding Step 2 rows without relying on case-insensitive CSS selectors.
- Waits for the complete Step 3 row set, deduplicates by course and section, and returns diagnostics for the active panel and source counts.
- Extends transient request handling and surfaces the actual sync failure status instead of only showing “Sync unavailable”.
- Keeps the existing no-final-submit guard and preserves the six-class clone regression coverage.

# Changelog

## 0.19.11 — Ignore same-section meeting duplicates in conflict detection

- Prevents a section's own bundled or duplicate meeting occurrences from being flagged as schedule conflicts.
- Counts actual conflicting class pairs instead of estimating from marked event IDs.

## 0.19.10 — Step 1 to Step 2 advancement and dynamic Step 3 review sync

- Advances through the enrollment flow's non-final Step 1/Next transition when Step 2 rows are not immediately rendered.
- Re-queries the Step 3/review panel after tab activation and waits briefly for dynamically rendered saved classes.
- Retries read-only Step 3 status sync after a Step 2 transition/control timeout so saved classes can still reconcile.
- Keeps saved-status sync read-only and preserves the never-click-Final-Submit invariant.

## 0.19.9 — Step 3 saved-status reconciliation

- Reads the Step 3/review tab after Save & Next and combines its saved-class rows with the portal status response.
- Keeps the planner unchanged when the portal returns an empty, partial, or unavailable status result.

## 0.19.8 — resilient Step 2 detection and non-destructive saved-status sync

- Waits up to 30 seconds for asynchronously rendered Step 2 course rows and recognizes case-variant/data-attribute row markup.
- Keeps already checked portal rows when the planner has not completed an authoritative saved-status sync.
- Treats empty or partial saved-status responses as non-destructive; the planner is left intact and the UI reports the sync state.
- Adds a read-only status/configuration fallback through the portal's own endpoints and publishes the single-file Windows release as `ArcherPlan-0.19.8-win-x64.exe`.
- Reads the Step 3/review tab as an additional saved-class source without clicking any write or final-confirmation control.

## 0.19.7 — countdown-gated Save & Next automation and durable search state

- Keeps the Archers Hub enlistment view closed until the Philippine-time countdown reaches the configured start.
- Moves the portal to Step 2, maps each planned course and section, and uses Save & Next with an `X/X classes saved` result.
- Adds course-plus-section search such as `GEMATMW Y02` and makes section matching work in the Course Finder suggestions and cards.
- Hardens per-account persistence with safe storage reads/writes, saved window dates, occurrence restoration, and shutdown/visibility flushes.

## 0.19.6 — guarded Save & Next plan submission

- Mapped planned course/section pairs to Archers Hub's live row controls using course and section creation IDs.
- Removed the extra Final Submit click from the automatic plan path; the connector now dispatches Save & Next only and waits for the Step 3 review state.
- Added a read-only reverse-engineering note covering the page controls, JSON endpoint, validation stages, and no-final-submit boundary.

## 0.19.5 — bounded advanced GE search and native request backpressure

- Added a debounced, abortable Advanced Search lifecycle so typing a GE query does not queue one WebView2 request per keystroke.
- Added an explicit matching-details mode for Advanced Search, allowing `GE` plus Online/Full filters to load matching live sections without expanding every course in the 1,280-course directory.
- Limited one matching-details request to 180 course records and serialized desktop Course Finder requests to prevent native WebView2 overload.
- Kept the Course Finder responsive by coalescing rapid keystrokes while preserving instant local suggestions.

## 0.19.4 — stable single-instance startup and shutdown

- Added a per-user single-instance guard so launching ArcherPlan again restores the existing window instead of creating a blank second WebView2 host.
- Added a local-port fallback from 4173 through 4183 so another local process cannot leave the app on a blank page.
- Disabled .NET trimming for the WinForms host, removing the trimmed `Interop.UiaCore` teardown failure reported when closing the EXE.

## 0.19.3 — faster Course Finder and smaller release

- Added bounded Course Finder and Advanced Search rendering with progressive “Load more” controls, preventing a 1,280-section DOM burst when clearing search.
- Made suggestion selection close both suggestion panels immediately and cancel stale in-flight searches.
- Changed direct Course Finder requests to load the course directory first and fetch section details only for an exact course selection.
- Deduplicated startup refreshes, avoided repeated curriculum synchronization, and throttled ArcherEye lookups to four concurrent profiles with retry backoff.
- Enabled partial .NET trimming for the single-file EXE package.

## 0.19.2 — single-file Windows release

- Changed the release artifact from a ZIP archive to a self-contained single-file Windows EXE.
- Added publish-time validation that the release output contains only `ArcherPlan.Desktop.exe`.
- Updated GitHub Releases and the launcher to use the EXE artifact.

## 0.19.1 — compact schedule status

- Removed the large Live Sources block from the weekly schedule status strip.
- Kept connection diagnostics in Settings and made background status updates tolerant of the compact layout.
- Added a regression contract for the two-item status strip.

## 0.19.0 — project cleanup and release packaging

- Added a documented desktop architecture and repeatable development/release workflow.
- Added repository hygiene rules so build output, local sessions, temporary files, and verification snapshots stay out of source control.
- Added `npm run check` and `npm run package` scripts.
- Added deterministic Windows `win-x64` packaging with a ZIP archive and SHA-256 checksum.
- Added assembly metadata and release versioning for the desktop host.
- Kept the v0.18 feature set intact: exact-class watches, instant course search, direct ArcherEye aggregation, full-width watchlist layout, and system-tray behavior.
## 0.19.12 — resilient Save & Next class matching

- Matches planned classes to the live Step 2 row by exact course creation ID first, then by course code and section when a cached identifier is stale.
- Matches sections by exact creation ID first, then by a unique normalized section label such as `Y02`.
- Reconciles against the live row/section pair so adding one class does not uncheck already-saved classes because of stale local identifiers.
- Reports the specific unmatched course, section, and reason in the app instead of only showing a generic selection error.
- Refreshes the read-only saved-status view after selection failures or portal rejections while continuing to avoid Final Submit.
## 0.19.13 — deduplicated saved enlistment reconciliation

- Deduplicates saved status rows by normalized course code and section before they reach the planner.
- Deduplicates catalog records and persisted meeting occurrences, remapping older class IDs so duplicate rows cannot create self-conflicts.
- Keeps existing saved classes intact while adding the newly selected class after Save & Next.
- Adds a regression clone case with duplicate status rows and verifies the class count and no-self-conflict path.
## 0.19.21 — resilient auto-enlist requests and bounded Course Finder loading

- Raised the native WebView2 script budget for Save & Next and Step 3 status sync so slow Archers Hub responses no longer surface the generic 30-second timeout during a valid enlistment flow.
- Shortened the internal Step 2 and Save & Next waits to return a structured status before the native request budget expires.
- Added bounded eight-worker loading for matching Course Finder details, per-request cancellation, and a `detailErrors` count so broad GE searches remain responsive and return partial live data instead of hanging the app.
- Prevented overlapping enlistment-window status polls from queueing behind one another while auto-enlist is armed.
