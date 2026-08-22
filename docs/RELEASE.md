# Release and packaging

## Release artifact

The supported Windows distribution is a self-contained `win-x64` ZIP produced by `packaging/Package.ps1`:

```powershell
npm run package
```

The script:

1. Runs a Release `dotnet publish` for `ArcherPlan.Desktop`.
2. Includes the .NET runtime and application content in a versioned staging folder.
3. Writes `ArcherPlan-0.19.0-win-x64.zip` under `release/`.
4. Writes a matching `.sha256` checksum file.
5. Writes a small `release-manifest.json` with version, runtime, and package metadata.

WebView2 Evergreen Runtime remains a machine prerequisite because the application uses the WebView2 browser engine for the authenticated Archers Hub session.

## Release validation

```powershell
npm run check
dotnet build ArcherPlan.Desktop/ArcherPlan.Desktop.csproj --configuration Release --no-restore
npm run package
```

Start the packaged `ArcherPlan.Desktop.exe`, verify the manual smoke checklist, and verify the archive checksum before publishing the archive as a GitHub Release asset. Do not commit the archive into the source repository.

## Versioning

Use semantic versions for the desktop host and package name. Update `package.json`, `ArcherPlan.Desktop.csproj`, `CHANGELOG.md`, and the package script default together.
