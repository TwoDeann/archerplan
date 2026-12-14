# ArcherPlan v1 rework program (lead's queue)

User request: see BRIEF_COMMON.md. Branch `rework/v1`.

## Wave 1 (parallel, dispatched 2026-12-15)

| Role | Brief | Owns |
|---|---|---|
| ENLIST | BRIEF_ENLIST.md | PortalConnector.cs, Enlistment/**, csproj, protocol docs, enlist sim/tests |
| HOST | BRIEF_HOST.md | Form1.cs, Program.cs, Host/**, C# test project, catalog sim routes |
| CORE | BRIEF_CORE.md | src/core/**, src/domain.mjs, tests/core/** |
| UI-A | BRIEF_UI_A.md | index.html, src/main.mjs, src/ui/**, src/styles/**, src/bridge.mjs, server.mjs, dev/**, PRODUCT.md, DESIGN.md |

## Wave 2 (queued; briefs written after wave-1 reports)

1. UI-B: Search (advanced), Watchlist (course/class/saved-search watches + Discord), Progress (calculator + flowchart upload), full Settings (Discord, ArcherEye), ArcherEye professor signals in section rows; reuse UI-A's design system; impeccable passes on these views.
2. INTEGRATION: desktop host serves the new UI end to end; delete src/app.mjs + src/styles.css + legacy tests; README (friends' quick start), CHANGELOG, version 1.0.0 in csproj/package.json/Package.ps1; CI workflow (node tests + dotnet build/test); `npm run package` -> release EXE; final impeccable audit + polish across all views.

## Lead checks after each child

git log/show per commit, run `node tests/run.mjs`, `dotnet build`, look at UI screenshots myself, verify impeccable artifacts (PRODUCT.md, DESIGN.md, detector output).
