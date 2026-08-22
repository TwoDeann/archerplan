# Changelog

## 0.19.1 — compact schedule status

- Removed the large Live Sources block from the weekly schedule status strip.
- Kept connection diagnostics in Settings and made background status updates tolerant of the compact layout.
- Added a regression contract for the two-item status strip.

## 0.19.0 — project cleanup and release packaging

- Added a documented desktop architecture and repeatable development/release workflow.
- Added repository hygiene rules so build output, local sessions, temporary files, and verification snapshots stay out of source control.
- Added `npm run check` and `npm run package` scripts.
- Added deterministic Windows `win-x64` packaging with a ZIP archive and SHA-256 checksum.
- Added assembly metadata and release versioning for the desktop host.
- Kept the v0.18 feature set intact: exact-class watches, instant course search, direct ArcherEye aggregation, full-width watchlist layout, and system-tray behavior.
