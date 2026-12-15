# ArcherPlan

ArcherPlan is a Windows app for DLSU students: plan next term's classes from your own live Archers Hub data, find a week with no conflicts, set backup sections, and let ArcherPlan press **Save & Next** the moment your enlistment window opens. You always review and press **Final Submit** in Archers Hub yourself.

## What it does

- **Always knows which term.** The top bar shows the term you're planning for ("Planning Term 2 · AY 2026–27") and the one you're taking now. Each term keeps its own plans, watchlist and auto-enlist, so current classes never leak into next term's plan. When a new enlistment period starts, ArcherPlan suggests the new term.
- **Planner.** Add courses, hover a section to preview it on your week (overlaps light up red), click to place it. Mark ordered backup sections. Several plans per term (Plan A/B/…), undo/redo, classes already saved in Archers Hub shown and kept as they are.
- **Auto-arrange.** Picks the best conflict-free mixes of sections for your courses: days you want free, start/end times, open sections only, professors you like.
- **Auto-enlist.** Arm it once. The native host waits (even with the window hidden in the tray), checks Archers Hub every third of a second from the opening time, then runs Archers Hub's own Save & Next with your sections, falling back to your backups if a section is full. Classes you already saved are kept. Final Submit is never sent.
- **Courses.** Instant search over every course and section of the term (`online`, `open`, `tth`, `after:9`, `before:3pm`, `prof:santos`, `ccprog1 s11`).
- **Watchlist.** Re-checks full courses every few minutes and alerts you (and your Discord) when a slot opens or a section is added.
- **Progress.** Curriculum standing, what you can take next term, a graduation check, and flowchart import.
- **Multiple accounts.** Friends can each sign in with their own Archers Hub account on the same PC; everything is kept per account.

## Run it

1. Download `ArcherPlan-<version>-win-x64.exe` from the GitHub release (one file, no installer).
2. Windows 10 1809+ with the Microsoft Edge WebView2 Runtime (already on Windows 11).
3. Double-click, sign in on the real Archers Hub page, confirm the term, start planning.

Closing the window keeps ArcherPlan in the tray so auto-enlist and watches keep running; quit from the tray icon.

## Development

```powershell
npm install
npm test          # core, UI and engine tests (node:test + jsdom)
npm start         # preview server with invented sample data: http://127.0.0.1:4173
```

Preview options: `http://127.0.0.1:4173/?seed=1` pre-fills a sample plan; `MOCK_SIGNED_IN=1` starts signed in; `MOCK_WINDOW=open` pretends enlistment is open. The preview never contacts Archers Hub.

Desktop host and release:

```powershell
dotnet build ArcherPlan.Desktop/ArcherPlan.Desktop.csproj -c Release
dotnet test tests/engine/ArcherPlan.Engine.Tests
npm run package   # self-contained single-file EXE + SHA-256 in release/
```

## Layout

- `src/core/` pure logic: terms, schedule, search index, generator (runs in a worker), plans, storage, watches.
- `src/app/store.mjs` app state and actions; `src/views/` the screens; `src/ui/dom.mjs` tiny rendering helpers; `src/styles/app.css` the design system.
- `ArcherPlan.Desktop/` WinForms + WebView2 host: loopback API (`Host/ApiServer.cs`, per-launch token), portal task runner (`PortalConnector.cs`, `PortalScripts/*.js` run inside the signed-in portal page), auto-enlist engine (`Enlistment/`), disk-cached catalog (`Host/CatalogService.cs`), term resolver (`Host/TermService.cs`).
- `docs/rework/BRIDGE_API.md` the UI ↔ host contract. `PRODUCT.md` and `DESIGN.md` (with `.impeccable/design.json`) the product and design references.

## Data and safety

- ArcherPlan never asks for or stores your password; you sign in on the Archers Hub page itself. Each account gets its own WebView2 profile.
- Plans and settings live on this PC (`%LOCALAPPDATA%\ArcherPlan`), scoped per account and per term. Classes are cached per term so they load instantly next time.
- The local API only answers this app (random per-launch token, loopback only).
- ArcherPlan only uses Save & Next. Any request containing Final Submit is refused.

Release notes: [CHANGELOG.md](CHANGELOG.md).
