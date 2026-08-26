# ArcherPlan

ArcherPlan is a Windows desktop companion for planning a DLSU incoming-term schedule. It combines a conflict-aware Monday–Sunday planner with live Archers Hub Course Finder data, Curriculum Progression context, professor review signals, course/class watches, Discord notifications, and user-confirmed enlistment submission.

## What is included

- Incoming-term Course Finder with instant code/name suggestions and a full-catalog empty state.
- Drag-and-drop weekly schedule with bundled multi-day meetings, per-day Online/Onsite labels, conflict detection, section and professor details, and removal by dragging back to the finder.
- Curriculum markers for completed and non-curriculum subjects instead of silently hiding sections.
- Advanced search across live sections, including GE, modality, professor, day, time, curriculum, and full-section filters.
- Course, exact-class, and saved-search watches with detailed Discord webhook alerts.
- ArcherEye aggregation using preserved Archers Hub professor names and best-match identity scoring.
- Calculator for prerequisite chains, remaining terms, 21-unit capacity, current-term units, and flowchart-derived requirements.
- Persistent per-account plans, watches, settings, curriculum context, and WebView2 sign-in profiles.
- Windows system-tray lifecycle: closing the window hides ArcherPlan; the tray menu restores or quits it.

## Requirements

- Windows 10 version 1809 or later.
- WebView2 Evergreen Runtime.
- The packaged release is a self-contained single-file Windows executable; Node.js is only needed for development.
- A signed-in Archers Hub account is required for live DLSU data.

## Run the packaged desktop app

1. Download `ArcherPlan-0.19.16-win-x64.exe` from the GitHub release.
2. Confirm WebView2 Evergreen Runtime is installed.
3. Double-click the EXE to launch ArcherPlan.
4. Use the tray icon to reopen or quit ArcherPlan.

The release EXE and SHA-256 checksum are produced by:

```powershell
npm run package
```

The package script publishes a deterministic single-file `win-x64` release into `release/` and does not commit generated binaries to Git.

## Development

```powershell
npm install
npm run check
npm start
```

Open `http://127.0.0.1:4173` for the local browser surface. The native desktop host serves the same static UI and local API in a packaged run. The direct Node server is intended for UI development and bridge testing.

Build the desktop host directly:

```powershell
dotnet build ArcherPlan.Desktop/ArcherPlan.Desktop.csproj --configuration Release
```

## Architecture

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for component boundaries, data flow, persistence, and external integration points. See [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) for the development workflow and [docs/RELEASE.md](docs/RELEASE.md) for packaging and release validation.

## Data and account handling

ArcherPlan uses the signed-in WebView2 session to read live Archers Hub data. Account-specific plans and preferences remain in the local browser storage namespace for that account, while WebView2 session data is stored under the Windows local application data directory. ArcherPlan does not ask for or store an Archers Hub password.

The app communicates with DLSU and ArcherEye only for the features the user activates. Enlistment submission remains behind the app's confirmation flow; the local plan is not submitted merely by adding a class to the calendar.

## Validation

```powershell
npm run check
dotnet build ArcherPlan.Desktop/ArcherPlan.Desktop.csproj --configuration Release --no-restore
npm run package
```

The current release notes are in [CHANGELOG.md](CHANGELOG.md).
