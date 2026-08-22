# Development workflow

## Prerequisites

- .NET SDK 8.0.
- Node.js 20 or later.
- WebView2 Evergreen Runtime for desktop smoke tests.
- Windows is required for the WinForms/WebView2 host; the Node server and pure domain tests can run elsewhere.

## Local loop

```powershell
npm install
npm run check
npm start
```

Use the browser surface for fast UI iteration. Use the desktop host for WebView2 session, tray, native connector, PDF parser, and packaged-release validation.

## Test layers

- `tests/test_domain.mjs`: pure schedule and time behavior.
- `tests/test_v04_contract.mjs` through `tests/test_v18_contract.mjs`: compatibility contracts for the incremental UI/native integration.
- `npm run check`: JavaScript syntax plus the full contract suite.
- `dotnet build ... --no-restore`: native compilation.
- `npm run package`: release publish, archive, checksum, and package manifest.

## Change boundaries

- Add schedule logic to `src/domain.mjs` first, then consume it from the UI.
- Add authenticated portal calls to `PortalConnector.cs`; do not put credentials or portal cookies in JavaScript.
- Update the matching contract test whenever a public bridge payload or UI state contract changes.
- Keep generated files out of commits. The repository intentionally ignores `artifacts-v*`, `tmp`, `dist`, `build`, `release`, `bin`, and `obj`.

## Manual smoke checklist

1. Launch the desktop executable.
2. Confirm the sign-in surface closes after Archers Hub authentication.
3. Confirm the incoming-term Course Finder loads with an empty search.
4. Add a class and verify every meeting appears on the weekly calendar.
5. Drag the class back to the finder and confirm it is removed.
6. Toggle an exact-class watch and verify it appears in Watchlist.
7. Check ArcherEye stats on a professor with known reviews.
8. Close the window, restore it from the tray, then select **Quit**.
