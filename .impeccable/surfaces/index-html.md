---
version: 1
slug: "index-html"
primary_target: "index.html"
related_targets: ["src/main.mjs"]
---

# Surface brief: ArcherPlan app (index.html, all views)

Scope: the whole ArcherPlan desktop web UI (Plan, Enlist, Courses, Watchlist, Progress, Settings, first run).
Mode: Operate. Audience: DLSU students planning next term, many first-time users sharing the EXE with friends.
Job: build a conflict-free next-term week fast, set backups, arm auto-enlist and trust it.
User answers (2026-12-15): opens to the weekly calendar with enlist status on top; must not feel childish or gamey; chose "the usual" look (Notion Calendar / Linear). Follow-up (2026-12-15): "make sure the design feels premium almost macos native and feels very easy and nice to look at without overwhelming with text or random bullshit or unnecessary taglines or lengthy descriptions".

## Direction contract

THESIS: A premium, near-native desktop calendar for enlistment week: the target term is never ambiguous, enlistment is one obvious step, and every screen speaks in labels and numbers, not paragraphs. It refuses the old ArcherPlan look and web-dashboard copy.

OWN-WORLD: macOS Calendar / Notion Calendar proportions on Windows: chrome-grey unified toolbar and source list, white calendar and inspector, grouped boxes on a grouped background, translucent blurred menus with accent highlights, 0.5px hairlines, small radii, one DLSU green, red/amber/blue only for state, Inter with tabular numerals. Light by default, dark following the system.

STORY: The student sees which term they're planning, the week, and the enlist pill. They add courses in the source list, hover sections in the inspector to preview them on the week, place them, mark backups, then turn on auto-enlist from the Enlist page and watch the pill count down.

FIRST VIEWPORT: Unified toolbar (term pill, centred segmented nav, enlist status pill with countdown, search, settings, avatar). Plan view: courses source list left, Mon-Sat week centre filling the height, sections inspector right. Primary action: the enlist pill / Turn on.

FORM: The category standard executed at full fidelity, pushed toward native desktop (user pinned "the usual" and then "premium almost macOS native"). seed: none (pinned) "The usual: clean modern app, neutral panels with DLSU green, like Notion Calendar or Linear" + "premium almost macos native ... without overwhelming with text". Signature move: live ghost preview, hovering a section draws it on the calendar with conflicts lit, and placing it settles the block into place; the selected course's blocks turn solid like a selected event.

FINISH: "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"
