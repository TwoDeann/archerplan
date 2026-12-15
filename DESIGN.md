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
  toolbar-pill:
    backgroundColor: "{colors.fill}"
    textColor: "{colors.label-secondary}"
    rounded: "{rounded.pill}"
    padding: "0 11px"
    height: "28px"
  toolbar-pill-armed:
    backgroundColor: "{colors.archer-green-tint}"
    textColor: "{colors.archer-green-text}"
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

ArcherPlan should feel like a first-party desktop app, closer to macOS Calendar and Notion Calendar than to a website: quiet window chrome, a unified toolbar, a source-list sidebar, an inspector on the right, grouped settings boxes, translucent menus, and a single green for everything that is "yours". Students open it under deadline pressure, so every screen answers one question at a glance in as few words as possible. The user's brief: premium, almost macOS-native, easy and nice to look at, never overwhelming with text, taglines or long descriptions.

The retired 0.19 look (glowing dark-green panels, sparkles, kickers, glyph icons) and web-dashboard habits (stat-card grids, explanatory paragraphs, hero copy) are the anti-references.

**Key Characteristics:**
- Unified toolbar: term pill left, segmented navigation centred, enlist status pill, search, settings and avatar right. Nothing else sits above the content.
- Source list (courses) on chrome grey, white calendar, white inspector (sections).
- Floating layers are translucent material with a soft blur; menu, typeahead and palette highlights use the accent like a native menu.
- Colour only carries state: red overlap, amber full, blue hybrid; course hues identify courses.
- Copy is labels and numbers. A sentence appears only when an action can't be understood without it.

## Colors

Restrained: green-tinted neutrals with alpha fills and separators (so they sit on any surface), one green accent, and three semantic hues. Light by default; a full dark set follows Windows or the Theme setting.

### Primary
- **Archer Green** (oklch(0.5 0.12 154)): default buttons, selected nav icon, the term pill dot, menu and palette highlights, progress, armed state. Hover **Archer Green Hover**, press **Archer Green Pressed**.
- **Green Tint** (oklch(0.5 0.12 154 / 0.12)) with **Green Text** (oklch(0.41 0.11 154)): the armed toolbar pill, the placed section row, accent chips and badges.

### Neutral
- **Window** (oklch(0.995 0.001 160)): calendar and content.
- **Surface** (oklch(1 0 0)): inspector, group boxes, dialogs, buttons, fields.
- **Chrome** (oklch(0.965 0.003 160)): toolbar and courses sidebar.
- **Grouped** (oklch(0.972 0.002 160)): background behind group boxes on Enlist, Courses, Watchlist, Progress and Settings.
- **Fill** / **Fill Strong** (5.5% / 9.5% ink): hover, segmented tracks, search fields, selected source-list rows.
- **Separator** / **Separator Soft** (11% / 6.5% ink): toolbar and pane edges / row dividers and hour lines.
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

A 52px unified toolbar over the view. Plan is a three-pane split: courses source list (268px; 290 at 1600+, 240 at 1360 and below), calendar (fluid), sections inspector (330px; 370 / 300). Below 1180px the inspector becomes a floating sheet, below 920px the source list too. Nav labels hide below 1240px and the search field collapses to an icon below 1360px. Pages use a centred column (1040px; Settings 720px) on the Grouped background with 18px between group boxes. The calendar fits its hour range to the visible height (36-64px per hour). Spacing steps: 2, 4, 6, 8, 12, 16, 24.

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

Small, consistent radii: 4px badges and kbd, 6px buttons, fields and calendar blocks, 7px search fields and segmented tracks, 8px large buttons and section rows, 10px group boxes and menus, 13px dialogs and sheets, 14px palette, full pills for the term pill, toolbar status and chips. Source-list swatches are 9px circles.

## Components

**Push buttons.** White with the Control shadow, 28px, 520 weight; Default is solid Archer Green. Ghost buttons have no chrome until hover. Large is 34px. Disabled at 45% opacity.

**Segmented controls.** A Fill track with 2px padding; the selected segment is a white raised capsule. Used for main navigation, plan tabs, filters and settings choices.

**Toolbar.** Chrome background with a hairline bottom edge. Term pill (green dot, term, chevron), centred navigation, a status pill that turns green with a pulse and shows the countdown when auto-enlist is armed, a filled search field with Ctrl K, settings icon, avatar.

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
