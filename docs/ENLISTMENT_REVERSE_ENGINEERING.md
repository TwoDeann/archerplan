# Archers Hub Enlistment V2: read-only integration notes

This document records the read-only inspection of the open `Enlistment_V2/Index/2` page. The inspection read the rendered DOM and the page's public `Enlistment_V2.js` client code only. No checkbox, section selector, Save & Next control, Final Submit control, or portal data was changed during the inspection.

## Selection model

Each selectable course row is represented by:

- a row checkbox whose name is `chkCourseOfferChlId` (or the corresponding restudy/elective prefix);
- a hidden `hdnCourseCreationId` or `hdnRestudyCourseCreationId` value identifying the course offering;
- a row `<select name="ddlSection">` with options whose values are `SECTION_CREATION_ID` values and whose labels include the section and available-slot count.

The selected section is the option value, not the display label. A course occurrence in ArcherPlan therefore maps to the portal using the pair:

```text
COURSE_CREATION_ID + SECTION_CREATION_ID
```

The portal's normal page behavior checks the course checkbox, chooses the row section, then validates the full set of selected rows. A multi-meeting class remains one course/section pair; its schedule is rendered as multiple meetings by the portal.

## Save & Next flow

The Step 2 button is:

```text
button#btnEnlistment  →  “Save & Next”
```

The page's `Enlistment_V2.js` handler collects checked rows into `CourseSelectionList`. Each selected item includes the course creation ID, section creation ID, enrollment semester, and curriculum/category metadata. Before saving, the page validates required sections, credit limits, prerequisites/co-requisites, equivalence rules, and schedule clashes.

The clash preflight uses:

```text
POST /Enlistment/GetCourseClashDetails/
```

The Save & Next request is sent by the page handler as JSON to:

```text
POST /Enlistment_V2/SaveEnlistmentData/
```

with the command `INSERT_UPDATE_STUDENT_ENLISTMENT` and `IS_FINAL_CONFIRM: 0`. A successful response moves the page to Step 3/review. The portal also exposes a separate `button#btnConfirmEnlistment` / “Final Submit” path that sends `IS_FINAL_CONFIRM: 1`; ArcherPlan's automatic plan path does not call that control.

## Countdown gate and Step 2 transition

The desktop status endpoint accepts two modes. The default `/api/dlsu/status` mode checks the signed-in session without navigating to Enlistment V2, so background refreshes cannot open the enlistment page early. The automatic watcher compares the configured start and end values as Philippine time and calls `/api/dlsu/status?open=1` only after the start countdown reaches zero. That explicit request opens `Enlistment_V2/Index/2` and waits for the page to expose its controls.

Before selecting a planned class, the connector detects the active Step 2 tab and clicks the `#STEP2` tab when the page has opened on another step. If the first step gates the tab, it uses the visible non-final `Next`/`Continue` transition, then waits up to 30 seconds for the Step 2 course rows. It maps all planned course/section pairs and then clicks only `#btnEnlistment`. The returned `totalCount` and `selectedCount` values drive ArcherPlan's `X/X classes saved through Archers Hub Save & Next` notification.

Course Finder searches accept an optional section token after the course query, for example `GEMATMW Y02`. The course token selects the matching Course Finder record and the section token filters its returned section rows against the portal's section label.

## ArcherPlan implementation

`ArcherPlan.Desktop/PortalConnector.cs` now:

1. verifies the incoming-term window and the plan is non-empty;
2. matches each planned course creation ID to its rendered portal row, then falls back to the exact course code when a cached identifier is stale;
3. matches the section creation ID to the row option, then falls back only to a unique normalized section label such as `Y02`;
4. rejects missing, disabled, or ambiguous course/section options before saving;
5. applies all checkbox/select changes without artificial per-course delays;
6. dispatches the portal's `Save & Next` control only after every planned item matches;
7. waits for Step 3/review or a visible portal rejection, returning a structured result with the unmatched code, section, and reason when selection fails.

The connector does not click `Final Submit`. The front end marks the plan complete only for the `saved`/`save-request-sent` results, so the automatic watcher does not repeat a plan after Save & Next has succeeded.

## Saved-status reconciliation

The desktop connector also provides a read-only `enlistment-sync` action. It reads the portal's `GetEnlistmentApprovalStatus` response and the rendered saved-class rows, normalizes the course/section identifiers and meetings, and sends the result back to the planner. Only an authoritative course-selection collection returned by the portal replaces the planner's saved incoming-term occurrences. An empty, partial, or unavailable response leaves the planner unchanged, so a transient sync problem cannot remove classes that were already saved with Save & Next.

The sync path also opens the existing Step 3/review tab when it is available, re-queries the panel after activation, and reads its rendered rows as a second status source. Step 3 rows are treated as already saved/reviewed; the connector never clicks a save or confirmation control while reading them. If Step 3 exposes only course/section labels, the planner resolves them against the existing live catalog before accepting the saved status. If Save & Next reports that Step 2 did not become available, ArcherPlan immediately attempts this same read-only Step 3 sync instead of leaving the status at `Sync unavailable`.

When a plan has been synchronized from the portal, a later Save & Next request is additive: newly added planner rows are selected, while every row already checked in Archers Hub is preserved. Planner removals are staged locally for review but are not sent as unchecks, so adding one class cannot discard existing selections. The connector verifies that the previously checked rows remain checked before dispatching Save & Next. Both paths stop at Save & Next and never invoke `btnConfirmEnlistment` / Final Submit.

## Read-only evidence captured

- Step 2 contained the selectable course tables, row checkboxes, row section selects, and the `Save & Next` button.
- The visible page had no HTML form action for the course-selection grid; the public page script binds button events and posts JSON with `$.ajax`.
- The open page's console included a Moment date-format deprecation warning during the page's own schedule initialization. That warning is unrelated to ArcherPlan's selection mapping and was not acted upon.
