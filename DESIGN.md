---
name: ArcherPlan
description: Premium, near-native planner and auto-enlist companion for DLSU students.
colors:
  window: "oklch(0.995 0.001 160)"
  surface: "oklch(1 0 0)"
  chrome: "oklch(0.965 0.003 160)"
  grouped: "oklch(0.972 0.002 160)"
  fill: "oklch(0.25 0.01 160 / 0.055)"
  fill-strong: "oklch(0.25 0.01 160 / 0.095)"
  separator: "oklch(0.25 0.01 160 / 0.11)"
  separator-soft: "oklch(0.25 0.01 160 / 0.065)"
  label: "oklch(0.2 0.006 160)"
  label-secondary: "oklch(0.45 0.006 160)"
  label-tertiary: "oklch(0.53 0.006 160)"
  archer-green: "oklch(0.5 0.12 154)"
  archer-green-hover: "oklch(0.455 0.115 154)"
  archer-green-pressed: "oklch(0.41 0.105 154)"
  archer-green-tint: "oklch(0.5 0.12 154 / 0.12)"
  archer-green-text: "oklch(0.41 0.11 154)"
  on-green: "oklch(1 0 0)"
  clash-red: "oklch(0.56 0.2 25)"
  clash-red-tint: "oklch(0.56 0.2 25 / 0.1)"
  full-amber: "oklch(0.62 0.14 65)"
  full-amber-tint: "oklch(0.78 0.15 75 / 0.18)"
  full-amber-text: "oklch(0.48 0.11 60)"
  online-blue: "oklch(0.52 0.12 250)"
  material: "oklch(0.985 0.002 160 / 0.8)"
typography:
  welcome:
    fontFamily: "Inter, Segoe UI Variable Text, Segoe UI, system-ui, sans-serif"
    fontSize: "36px"
    fontWeight: 680
    lineHeight: 1.12
    letterSpacing: "-0.028em"
  countdown:
    fontFamily: "Inter, Segoe UI Variable Text, Segoe UI, system-ui, sans-serif"
    fontSize: "38px"
    fontWeight: 600
    lineHeight: 1
    letterSpacing: "-0.035em"
    fontFeature: "\"tnum\""
  title:
    fontFamily: "Inter, Segoe UI Variable Text, Segoe UI, system-ui, sans-serif"
    fontSize: "22px"
    fontWeight: 650
    lineHeight: 1.2
    letterSpacing: "-0.022em"
  inspector-title:
    fontFamily: "Inter, Segoe UI Variable Text, Segoe UI, system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 650
    lineHeight: 1.3
    letterSpacing: "-0.015em"
  headline:
    fontFamily: "Inter, Segoe UI Variable Text, Segoe UI, system-ui, sans-serif"
    fontSize: "13.5px"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "-0.012em"
  body:
    fontFamily: "Inter, Segoe UI Variable Text, Segoe UI, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.42
    letterSpacing: "-0.004em"
  caption:
    fontFamily: "Inter, Segoe UI Variable Text, Segoe UI, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 500
    lineHeight: 1.35
  micro:
    fontFamily: "Inter, Segoe UI Variable Text, Segoe UI, system-ui, sans-serif"
    fontSize: "10.5px"
    fontWeight: 500
    lineHeight: 1.3
rounded:
  xs: "4px"
  sm: "6px"
  md: "7px"
  lg: "8px"
  group: "10px"
  sheet: "13px"
  pill: "999px"
spacing:
  xxs: "2px"
  xs: "4px"
  sm: "6px"
  md: "8px"
  lg: "12px"
  xl: "16px"
  xxl: "24px"
components:
  push-button:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.label}"
    rounded: "{rounded.sm}"
    padding: "0 12px"
    height: "28px"
  push-button-default:
    backgroundColor: "{colors.archer-green}"
    textColor: "{colors.on-green}"
    rounded: "{rounded.sm}"
    padding: "0 12px"
    height: "28px"
  push-button-default-hover:
    backgroundColor: "{colors.archer-green-hover}"
  push-button-large:
    rounded: "{rounded.lg}"
    padding: "0 16px"
    height: "34px"
  text-field:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.label}"
    rounded: "{rounded.sm}"
    padding: "0 9px"
    height: "28px"
  search-field:
    backgroundColor: "{colors.fill}"
    textColor: "{colors.label}"
    rounded: "{rounded.md}"
    padding: "0 9px 0 30px"
    height: "28px"
  segmented-control:
    backgroundColor: "{colors.fill}"
    rounded: "{rounded.md}"
    padding: "2px"
  segmented-control-selected:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.label}"
    rounded: "{rounded.sm}"
  sidebar-nav-item-selected:
    backgroundColor: "{colors.fill-strong}"
    textColor: "{colors.label}"
    rounded: "{rounded.md}"
    height: "32px"
  enlist-card-armed:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.archer-green-text}"
    rounded: "{rounded.group}"
  rating-chip:
    backgroundColor: "{colors.fill}"
    textColor: "{colors.label-secondary}"
    rounded: "{rounded.pill}"
    height: "18px"
  menu-item-highlighted:
    backgroundColor: "{colors.archer-green}"
    textColor: "{colors.on-green}"
    rounded: "5px"
    height: "28px"
  group-box:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.group}"
  source-list-row-selected:
    backgroundColor: "{colors.fill-strong}"
    rounded: "{rounded.sm}"
    padding: "6px 8px"
---

# Design System: ArcherPlan

## Overview

**Creative North Star: "A Native Calendar for Enlistment Week"**

ArcherPlan should feel like a first-party desktop app, closer to macOS Calendar and Notion Calendar than to a website: one window with its own title bar, a source-list sidebar, an inspector on the right, grouped settings boxes, translucent menus, and a single green for everything that is "yours". Students open it under deadline pressure, so every screen answers one question at a glance in as few words as possible. The user's brief: premium, almost macOS-native, easy and nice to look at, never overwhelming with text, taglines or long descriptions.

The retired 0.19 look (glowing dark-green panels, sparkles, kickers, glyph icons) and web-dashboard habits (stat-card grids, explanatory paragraphs, hero copy) are the anti-references.

**Key Characteristics:**
- The window draws its own title bar: Windows keeps the frame (shadow, snapping, resize) but the caption strip belongs to the app. The sidebar runs to the top edge; the content column's top row is the title bar, holding the current view's title and actions, with Windows caption buttons on the right. Nothing spans the whole window, so there is never a "second bar".
- Sidebar (term switcher, search, navigation, auto-enlist card, account) on Sidebar grey; it folds to an icon rail at 1400px and below.
- White courses list, calendar and inspector separated by soft hairlines.
- Floating layers are translucent material with a soft blur; menu, typeahead and palette highlights use the accent like a native menu.
- Colour only carries state: red overlap, amber full, blue hybrid; course hues identify courses.
- Copy is labels and numbers. A sentence appears only when an action can't be understood without it.

## Colors

Restrained: green-tinted neutrals with alpha fills and separators (so they sit on any surface), one green accent, and three semantic hues. Light by default; a full dark set follows Windows or the Theme setting.

### Primary
- **Archer Green** (oklch(0.5 0.12 154)): default buttons, selected nav icon, the term pill dot, menu and palette highlights, progress, armed state. Hover **Archer Green Hover**, press **Archer Green Pressed**.
- **Green Tint** (oklch(0.5 0.12 154 / 0.12)) with **Green Text** (oklch(0.41 0.11 154)): the armed enlist card, the placed section row, good ArcherEye ratings, accent chips and badges.

### Neutral
- **Window** (oklch(0.995 0.001 160)): calendar and content.
- **Surface** (oklch(1 0 0)): inspector, group boxes, dialogs, buttons, fields.
- **Sidebar** (oklch(0.962 0.003 160); dark oklch(0.178 0.003 160)): the navigation sidebar only.
- **Chrome** (oklch(0.965 0.003 160)): first-run side panel.
- **Grouped** (oklch(0.972 0.002 160)): background behind group boxes on Enlist, Courses, Watchlist, Progress and Settings.
- **Fill** / **Fill Strong** (5.5% / 9.5% ink): hover, segmented tracks, search fields, selected source-list rows.
- **Separator** / **Separator Soft** (11% / 6.5% ink): sidebar edge / title bar, pane edges, row dividers and hour lines.
- **Label**, **Label Secondary**, **Label Tertiary**: text in three steps; tertiary holds 4.5:1 on white.

### Semantic
- **Clash Red** (oklch(0.56 0.2 25)): overlaps, failed auto-enlist, destructive buttons.
- **Full Amber** (oklch(0.62 0.14 65)) with **Amber Text** (oklch(0.48 0.11 60)): full or nearly full sections, missing backups, warnings.
- **Online Blue** (oklch(0.52 0.12 250)): the hybrid badge.

### Course hues
Eight hues (154 green, 250 blue, 300 violet, 345 rose, 85 sand, 200 teal, 275 indigo, 125 olive), each as fill (L 0.935), edge (L 0.6) and ink (L 0.36); dark mode flips to fill L 0.37 and ink L 0.94. The selected course's blocks fill solid with the edge colour and white text, like a selected event. Saved classes are neutral with a lock.

**The One Green Rule.** Green means "yours / do this" and marks the current choice. No second accent.

**The Colour Has A Job Rule.** Red, amber and blue appear only when their state is true.

## Typography

**UI Font:** Inter (self-hosted variable woff2, optical sizing on), falling back to Segoe UI Variable Text and Segoe UI. It is the closest freely shippable match to the macOS system face the user asked for and the workhorse of the referenced apps; never loaded from a CDN.

### Hierarchy
- **Welcome** (680, clamp 28-36px, 1.12, -0.028em): the first-run headline only.
- **Countdown** (600, 38px, tabular, -0.035em): the auto-enlist countdown.
- **Title** (650, 22px, -0.022em): page titles.
- **Inspector Title** (650, 16px): the course code atop the sections inspector.
- **Headline** (600, 13.5px): group box and dialog headings.
- **Body** (400, 13px, 1.42, -0.004em): everything else.
- **Caption** (500, 12px): secondary lines, source-list headers, chips.
- **Micro** (500, 10.5px): calendar hour labels, countdown units, kbd.

**The Tabular Rule.** Times, counts, units, slots and countdowns use tabular numerals.

**The Few Words Rule.** Headings are one to three words; rows are a label plus a value or a control; no page has an intro paragraph; empty states are a short line and at most one button.

## Layout

Sidebar (228px; a 60px icon rail at 1400px and below) beside the content column, whose 48px title bar row belongs to the current view. Plan is a three-pane split under it: courses list (272px; 296 at 1600+, 252 at 1440 and below), calendar (fluid), sections inspector (340px; 380 / 316). Below 1180px the inspector becomes a floating sheet, below 920px the courses list too. Pages use a centred column (1040px; Settings 720px) on the Grouped background with 18px between group boxes. The calendar fits its hour range to the visible height (36-64px per hour). Spacing steps: 2, 4, 6, 8, 12, 16, 24.

## Elevation & Depth

Flat surfaces separated by tone and hairlines; depth only for controls and floating layers.

**Shadow Vocabulary:**
- **Control** (`0 0 0 0.5px oklch(0 0 0 / 0.17), 0 1px 1.5px oklch(0 0 0 / 0.07)`): push buttons, fields, selected segments, the term pill, kbd.
- **Raise** (`0 0 0 0.5px oklch(0 0 0 / 0.08), 0 1px 2px oklch(0 0 0 / 0.05)`): group boxes, tables, generator cards, term options.
- **Float** (`0 0 0 0.5px oklch(0 0 0 / 0.12), 0 12px 36px -8px oklch(0 0 0 / 0.26), 0 3px 8px oklch(0 0 0 / 0.06)`): menus, dialogs, palette, toasts, sheets.
- **Material**: floating layers use `oklch(0.985 0.002 160 / 0.8)` with `backdrop-filter: blur(28px) saturate(1.8)`.
- **Focus ring**: `0 0 0 3px oklch(0.6 0.13 154 / 0.4)`, plus a 1px green line on fields.

**The Hairline Rule.** Borders are 0.5-1px and translucent; nothing has a heavy outline.

## Shapes

Small, consistent radii: 4px badges and kbd, 6px buttons, fields and calendar blocks, 7px search fields and segmented tracks, 8px large buttons and section rows, 10px group boxes and menus, 13px dialogs and sheets, 14px palette, full pills for chips and rating chips. Source-list swatches are 9px circles.

## Components

**Push buttons.** White with the Control shadow, 28px, 520 weight; Default is solid Archer Green. Ghost buttons have no chrome until hover. Large is 34px. Disabled at 45% opacity.

**Segmented controls.** A Fill track with 2px padding; the selected segment is a white raised capsule. Used for main navigation, plan tabs, filters and settings choices.

**Window chrome.** The title bar row is the view's toolbar on the Window colour with a soft hairline: Plan shows plan tabs, undo/redo, more and Auto-arrange; pages show a 15px title with a muted subtitle and their actions. Empty space drags the window; double-click maximizes. Caption buttons are 46px Segoe Fluent/MDL2 glyphs, Fill on hover, red for close; they dim when the window is inactive.

**Sidebar.** Term switcher (logo, term, AY, chevron) at the top, a filled Search row with Ctrl K, five nav rows (icon + label; selected is Fill Strong with a green icon; Watchlist shows an unread count, Enlist a pulse when armed), then at the bottom an auto-enlist card (status and countdown), catalog progress while loading, and the account row with Settings.

**Course search.** Defaults to the student's remaining curriculum (not taken or failed); failed courses come first with a red Failed badge; one segmented switch widens to All. A Filters button opens Find classes.

**Find classes.** A wide sheet: filters column (curriculum or all, class type, professor, section, only-on days, time window, slots, fits my plan) and live results grouped by course; clicking a section puts it in the plan; "Watch this search" turns the filters into a watch.

**Sharing.** A ghost Share button in the Plan title bar opens a menu: Copy share code, Copy as image, Save image, Import a plan. Pasting a code anywhere opens the import preview: a dialog titled with the plan ("Maria's Plan A"), term and counts, one row per course (code, section, meeting times, a status badge only when something didn't carry over) and Add as new plan. The image is the week on the Surface colour with the same block palette, plan name, term, units and days on campus.

**Updates.** When a newer version exists the sidebar foot shows a green-tint "Update to x.y.z" row (icon only on the rail), which becomes a progress bar while downloading; Settings ends with an ArcherPlan group showing the version and Check now / Update.

**ArcherEye rating chip.** "Would take again" percent and review count in an 18px capsule (green tint when 75%+, red text under 45%); click for a popover with bars for take-again, lenient and DL attainable, workload and a link to ArcherEye.

**Source list.** Course rows with a hue dot, bold code and one secondary line; selection is a neutral Fill Strong capsule under a caption header.

**Calendar block (signature).** Soft hue fill with ink text; hover adds a 1px edge ring; the selected course turns solid; overlaps get a red inset ring; online classes are a lighter fill with an edge outline; saved classes neutral with a lock; ghost previews float in with a 1.5px edge ring and turn red when they would overlap; placing a section settles the block in.

**Inspector rows.** Section and professor, meeting line, slots meter (green, amber at 5 or fewer, red when full) and a Backup toggle. The placed section sits on Green Tint.

**Group boxes.** White, 10px, Raise shadow; a heading row, then rows split by soft hairlines: label left, value or control right.

**Menus, typeahead, palette.** Translucent material; highlighted rows fill with Archer Green and white text.

**Motion.** Views fade up 3px; floating layers scale in from 98.5%; blocks settle; only live states pulse. Motion setting: Auto (follows Windows), Full, Reduced (gentle 140ms fades).

## Do's and Don'ts

### Do:
- **Do** keep the term pill visible on every screen and flag "Current term" when planning the term being taken now.
- **Do** write headings in one to three words and rows as label plus value.
- **Do** use the segmented control for any choice of two to five options.
- **Do** keep floating layers on the translucent material with the Float shadow.
- **Do** render every time, count and countdown with tabular numerals.
- **Do** draw icons from the shared 24px, 1.6px-stroke outline set in `src/ui/dom.mjs`.

### Don't:
- **Don't** add intro paragraphs, taglines, helper sentences under fields, or explanations a label can carry.
- **Don't** add kickers or eyebrows, glows, sparkles, gradient text or striped fills.
- **Don't** use red, amber or blue for decoration.
- **Don't** give panes or rows a shadow; only controls and floating layers get depth.
- **Don't** use emoji or Unicode glyphs as icons, or load fonts and scripts from a CDN.
- **Don't** imitate macOS window chrome (traffic lights, fake title bars); the native feel comes from proportions, materials and controls, not costume.
