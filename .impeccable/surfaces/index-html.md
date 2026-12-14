---
version: 1
slug: "index-html"
primary_target: "index.html"
related_targets: ["src/main.mjs"]
---

# Surface brief: ArcherPlan app (index.html, all views)

Scope: the whole ArcherPlan desktop web UI (Plan, Enlist, Search, Watchlist, Progress, Settings, first run).
Mode: Operate. Audience: DLSU students planning next term, many first-time users sharing the EXE with friends.
Job: build a conflict-free next-term week fast, set backups, arm auto-enlist and trust it.
User answers (2026-12-15): opens to the weekly calendar with enlist status on top; must not feel childish or gamey; chose "the usual" look, sitting alongside Notion Calendar and Linear.

## Direction contract

THESIS: A calm, precise scheduling tool at the level of Notion Calendar and Linear, where the target term is never ambiguous and enlistment is one obvious, trustworthy step. It refuses the old ArcherPlan look (glowing dark-green panels, sparkles, eyebrows) and dashboard-card clutter.

OWN-WORLD: Neutral surfaces tinted faintly toward DLSU green, one green accent for actions and the current term, a muted 8-hue course palette for calendar blocks, red only for conflicts, amber only for full or at-risk. Inter throughout, tabular numerals for every time and count, 1px hairlines, 6-8px radii, soft offset shadows only on floating layers. Light by default, dark following the system.

STORY: The student sees which term they are planning for, the week as it stands, and whether enlistment is armed. They add courses, preview sections as ghost blocks, place them, mark backups, then arm auto-enlist from the status bar and trust the checklist.

FIRST VIEWPORT: Left rail (nav + account), top bar with the term pill ("Planning Term 2 · AY 2026-27", "Now: Term 1" muted) and enlist status chip (countdown or Armed). Plan view: course list left, Mon-Sat week calendar centre filling the height, section picker right. Primary action: "Set up auto-enlist" in the status strip above the calendar.

FORM: The category standard executed at full fidelity (user took the standing exit, references Notion Calendar and Linear). seed: none (pinned) "The usual: clean modern app, neutral panels with DLSU green, like Notion Calendar or Linear". Signature move: live ghost preview, hovering a section draws it on the calendar with conflicts lit, and placing it settles the block into place.

FINISH: "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"
