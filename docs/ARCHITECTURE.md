# ArcherPlan architecture

## Runtime boundary

ArcherPlan is a native WinForms shell around a local web UI. The shell owns the process lifetime, WebView2 profile, loopback HTTP listener, native portal connector, system tray, and Windows icon. The UI owns rendering, interaction state, local persistence, schedule calculations, filtering, watches, calculator state, and notifications.

```text
┌─────────────────────────────────────────────────────────────┐
│ ArcherPlan.Desktop (WinForms host)                          │
│  Form1 · tray · WebView2 · loopback static/API listener     │
│  PortalConnector · FlowchartParser                          │
└───────────────┬─────────────────────────────────────────────┘
                │ WebView2 postMessage / session profile
┌───────────────▼─────────────────────────────────────────────┐
│ Static UI                                                     │
│  index.html · src/app.mjs · src/domain.mjs · src/styles.css  │
└───────┬──────────────────┬──────────────────┬────────────────┘
        │                  │                  │
   localStorage       Archers Hub         ArcherEye / Discord
   account state      Course Finder       read/notify endpoints
                      Curriculum
```

## Components

### ArcherPlan.Desktop

- `Form1.cs` is the application host. It starts the loopback listener, loads the static UI, owns the tray menu, and routes WebView2 messages.
- `PortalConnector.cs` is the authenticated Archers Hub adapter. It executes same-origin requests in the signed-in WebView2 page and normalizes Course Finder, Curriculum Progression, and enlistment responses.
- `FlowchartParser.cs` extracts selectable PDF/image flowchart data into editable prerequisite records.
- `Program.cs` is the minimal WinForms entry point.

### src

- `domain.mjs` contains pure schedule primitives: meeting normalization, time conversion, occurrence expansion, and conflict detection.
- `app.mjs` is the UI coordinator. It renders views, manages account-scoped state, sends native messages, filters live offerings, and drives watches/calculator state.
- `styles.css` contains the DLSU palette, responsive layout, calendar geometry, cards, and native-control alignment.

### server.mjs

The Node server is a development host that mirrors the desktop loopback API. It serves the same static files, accepts optional browser-bridge posts, exposes health/status routes, and forwards Discord webhook requests. The packaged desktop host does not require Node.js.

### browser-bridge

The optional Chrome bridge reads visible ArcherEye profile pages and posts normalized review records to the local API. It is a supplementary cache path; the UI also has the direct ArcherEye public review aggregation fallback.

## Data flow

1. `Form1` creates a persistent WebView2 profile under `%LOCALAPPDATA%\ArcherPlan\WebView2`.
2. `PortalConnector` opens Archers Hub and probes the signed-in state.
3. `app.mjs` requests curriculum data, then requests the incoming-term Course Finder catalog.
4. The connector caches the course directory and per-course section responses in the page context. Blank searches return the directory without opening every section detail, exact course selections load only the selected course's live sections, and Advanced Search requests matching details only for a bounded query such as `GE`.
5. Advanced Search debounces and aborts superseded queries; the desktop host serializes Course Finder WebView2 requests and caps matching-detail expansion at 180 course records.
6. The UI caps rendered section cards and progressively loads more, so a large incoming catalog does not create a 1,280-card DOM burst.
7. The UI merges curriculum markers into every returned section, renders cards, and expands each section's complete meeting bundle onto the weekly calendar. The planner keeps authoritative Step 3 classes in `registeredClasses` and editable incoming-term additions in `planOccurrences`; registered classes render read-only and are never included in the pending submission list.
8. ArcherEye hydration tries the local browser-bridge cache, then the public review RPC, preserving and scoring the full professor identity with bounded concurrency and retry backoff.
9. Watch snapshots compare section keys, slot counts, and saved-search matches. Discord alerts are generated only for observed transitions.
10. Prepare Save & Next snapshots the pending plan against `pendingBaselineClasses` and displays only `+` additions and `−` removals. Instant auto-enlist is the only automatic trigger; it submits only pending classes with `reconcile:false`, so existing saved portal selections remain untouched. The native connector requires `finalize:false`, and the app never clicks Final Submit.

## State ownership

| State | Owner | Lifetime |
| --- | --- | --- |
| WebView2 cookies/session | Native host profile | Per Windows account/profile |
| Plan, watches, filters, webhook | UI `localStorage` | Per Archers Hub account key |
| Live Course Finder directory | WebView2 page cache + UI memory | Current app session / incoming term |
| ArcherEye review cache | UI local cache and optional Node bridge | Local machine |
| Flowchart interpretation | UI account storage | Per Archers Hub account |

## Design rules

- Keep schedule calculations in `domain.mjs` so they remain testable without the DOM.
- Keep authentication and same-origin DLSU calls in the native connector; the UI never handles passwords.
- Keep incoming-term data as the single active catalog.
- Preserve source professor names for display and search; use identity scoring only for matching.
- Treat generated output as release input, not source: `build/`, `dist/`, `release/`, `bin/`, `obj/`, and verification snapshots are ignored by Git.
