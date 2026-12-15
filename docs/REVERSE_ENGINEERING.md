# DLSU Enlistment Companion — live analysis

Analysis date: 2026-08-22, Philippines time.

## DLSU Archers Hub

The signed-in Chrome tab exposes `https://archershub.dlsu.edu.ph/Enlistment_V2/Index/2` as an ASP.NET/jQuery page. The current page rendered the message **“Enlistment Activity is currently not available !”**, so course offerings and student-specific dates were not available to read in this session.

The page is a three-step flow:

1. **Student Details** — campus, program modality, provisional semester, enrollment method, and section mode (block/open/fixed).
2. **Course Selection** — regular, elective, global elective, restudy/retake, exempted, minor/major, special, and not-enlisted course groups; section selection is loaded after the first step.
3. **Enlistment Status** — status, timetable, and report actions.

The loaded client script uses these read-oriented data routes:

| Purpose | Route | Observed request shape |
| --- | --- | --- |
| Student and activity configuration | `/Enlistment_V2/GetAllDropDown/` | POST, no body |
| Course offerings and section-ready rows | `/Enlistment_V2/GetAllCourseSectionData/` | POST: `academicSessionId`, `ruleAllocationId`, `enlistmentRuleId` |
| Sections for selected courses | `/Enlistment_V2/GetCourseWiseSectionData/` | POST: `CourseList`, `academicSessionId` |
| Current enlistment approval/status | `/Enlistment_V2/GetEnlistmentApprovalStatus/` | POST: `academicSessionId`, `enrollmentSemesterId`, `studyLevelId`, `campusNo` |
| Current weekly schedule | `/Enlistment/GetScheduleData/` | POST: date range plus selected course/section list |
| Timetable report | `/Enlistment/GetEnlistmentReportData/` | POST: `startdate`, `enddate`, `academicSessionId`, `logo` |
| Server-side clash check | `/Enlistment/GetCourseClashDetails/` | POST: `academicSessionId`, `CourseList` |

The schedule/report fields visible in the script include course creation ID, course name, course code, course type, room, timetable date, time-from, time-to, mode, section, day, and credits. The portal already loads FullCalendar 6.1.14, which is a good behavioral reference for the local planner.

The write route is `/Enlistment_V2/SaveEnlistmentData/`. Its JSON body includes `ACADEMIC_SESSION_ID`, `CAMPUSNO`, `CURRICULUM_CREATION_ID`, `ENROLLMENT_SEMESTER_ID`, `CourseSelectionList`, `IS_EXAM_REGISTRATION`, `IS_AUTO_ADVISING`, `ENLISTMENT_METHOD`, `SECTION_CREATION_ID`, `ENLISTMENT_RULE_ID`, `ENLISTMENT_RULE_ALLOCATION_ID`, restriction/down-payment flags, `IS_FINAL_CONFIRM`, and `EnlistmentAdditionalDetails`. ArcherPlan now uses a dedicated authenticated WebView2 session, selects exact live course and section identifiers in the official flow, and invokes the portal’s own validation and final-confirmation controls after the user confirms the plan in the app.

## Archers Hub Course Finder

The public Course Finder tab was observed at `https://archershub.dlsu.edu.ph/CourseFinder/index/53` with `AY 2026-2027 Term 1` selected. Its client script is `Scripts/CourseFinder.js` and exposes these read-oriented routes:

| Purpose | Route | Observed request shape |
| --- | --- | --- |
| Campus/session selectors | `/CourseFinder/GetAllDropDown/` | POST: campus/session selector payload |
| Course list | `/CourseFinder/GetCourseList/` | POST: `{Campusno, AcademicSession}` |
| Visible course sections | `/CourseFinder/GetCFData/` | POST: `{Campusno, AcademicSession, Courseid}` |
| Schedule details | `/CourseFinder/GetScheduleData/` | POST: `{STARTDATE, ENDDATE, ACADEMICSESSIONID, enlistmentSchedule}` |

Course Finder rows expose subject type, professor, credits, section, schedule, capacity, enlisted count, section remark, course/section/batch IDs, and dates. ArcherPlan queries these routes through its authenticated native WebView2 connector and does not populate the planner with mock catalog rows. The current/incoming term switch changes the active plan and refreshes the Course Finder query.

The signed-in scan resolved Manila as campus ID `7`, `AY 2026-2027 Term 1` as academic-session ID `155`, and the active `GEMATMW` course creation ID as `3475`. `GetCFData` returned 42 live sections for that course in the observed session, including section creation IDs, capacities, enrolled counts, teachers, rooms/online modality, and Tuesday/Friday meeting pairs. The desktop connector resolves these values dynamically from `GetAllDropDownList` and `GetCourseList` rather than hard-coding the sample IDs.

## Curriculum Progression eligibility

`/StdCurriculumProgression/GetExamModelData/` returns `CoreCourseData`, `Elective`, `GobaleElective`, `AdditionlaDetails`, `StudentSummary`, and `StudentCreadits`. The portal computes status from `IS_REGISTERED`, `IS_GRADE_PUBLISH`, `VALUE_ID`, credit/exemption flags, equivalence status, and withheld/not-applicable fields.

ArcherPlan normalizes the four curriculum groups to:

- `passed` — grade result passed, credited, exempted, or credited equivalence;
- `failed` — published result has failure value;
- `registered` — currently registered without a final passing/failing result;
- `not-taken` — curriculum requirement has no registration or completed result.

Only `failed` and `not-taken` items from core, elective, global-elective, and additional groups are eligible for incoming-term Course Finder cards. The signed-in page demonstrated the rule: `GEMATMW` was passed and is filtered out, while failed `CSMATH2`, `LCLSONE`, and `NSCOM02` remain eligible when matching incoming-term sections exist.

## ArcherEye

The signed-in Chrome tab rendered live professor/course review pages. Profile pages exposed:

- Would Take Again percentage and count
- 4.0 Attainable percentage and count
- Deadline Leniency percentage and count
- Workload distribution
- Total review count and last review date
- Course-specific review cards with course code, review signals, tags, and views

Course searches are addressable using the pattern:

`https://www.archer-eye.com/search?search={COURSE_CODE}&type=course`

Professor pages are addressable using the slug pattern:

`https://www.archer-eye.com/professor/{slug}`

Direct HTTP fetches returned the client-rendered shell in this session, while the Chrome tab exposed the hydrated data. The adapter in `server.mjs` therefore keeps the integration read-only and exposes a browser-bridge contract rather than storing Chrome credentials or scraping private session data. The UI uses the last available signal while the bridge is unavailable.

ArcherEye ratings (1.1+): the host mirrors ArcherEye's public reviews through its read-only `get_unified_reviews` RPC (paged 100 rows, `select=` trimmed to the rating columns, sorted ascending so paging is stable) and the UI matches Archers Hub teacher names locally. The old browser-bridge extension route was removed. No DLSU data is sent to ArcherEye.

## Enrollment window behavior

The DLSU client configuration includes an active-window rule, a slot-active flag, class commencement date, profile-complete status, student hold state, outstanding status, and eligibility checks. When the rule configuration is empty, the UI hides the main flow and renders the unavailable message. ArcherPlan maps that state to “Manual dates” and provides editable Philippines-time start/end fields.

## Product mapping

- Published Windows desktop EXE using WinForms + WebView2; the second WebView2 session provides authenticated Archers Hub API access and Node remains a development launcher.
- Current/incoming term switch, Manila time, draggable class cards, and red conflict blocks. Dropping a scheduled event back on the course list removes that course from the plan.
- Right-side Archers Hub Course Finder explorer with modality, hours, code, name, slots, full professor name, professor-name-only Facebook group search, and ArcherEye signals.
- Watchlist view with type-ahead recommendations such as `gem` → `GEMATMW`, plus Discord webhook alerts for newly observed offerings.
- Persistent ArcherEye and Archers Hub connection indicators, live bridge endpoints, and manual Philippines-time window controls.
- Manual enrollment window fallback.
- “Prepare Save & Next” shows exact sections, requires an in-app confirmation checkbox, drives the official portal’s selectors and validations, and stops at the review step. The Final Submit control is never clicked.
