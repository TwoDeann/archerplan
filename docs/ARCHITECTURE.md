# ArcherPlan architecture (1.2)

## Runtime boundary

ArcherPlan is a WinForms host around a local web UI. The host owns the process, the window frame, the WebView2 profiles, the signed-in Archers Hub page, auto-enlist, disk caches and a loopback API. The UI owns rendering, plans, search, watches and rating matching.

```text
┌──────────────────────────────────────────────────────────────────┐
│ ArcherPlan.Desktop (WinForms host)                               │
│  Form1: caption-less native frame, tray, Windows notifications   │
│  PortalConnector: signed-in Archers Hub page, in-page tasks      │
│  EnlistmentService: auto-enlist (Save & Next only)               │
│  Host/ApiServer: loopback API + SSE, per-launch token            │
│  Host/CatalogService · TermService · ArcherEyeService · EventHub │
└───────────────┬──────────────────────────────────────────────────┘
                │ HTTP + SSE (token) · postMessage (window controls)
┌───────────────▼──────────────────────────────────────────────────┐
│ Web UI (index.html, src/)                                        │
│  main.mjs shell · app/store.mjs state · views/* · core/* (pure)  │
└──────────────────────────────────────────────────────────────────┘
```

## Host

- `Form1.cs` keeps a real resizable frame (shadow, snapping, Win+arrows) and gives the caption strip to the page through `WM_NCCALCSIZE`. Dragging uses WebView2's `app-region` support (`IsNonClientRegionSupportEnabled`); caption buttons, top-edge resizing and the theme reach the form through `chrome.webview.postMessage` (`{ type: "window", action }`). Older runtimes fall back to postMessage dragging.
- `PortalConnector.cs` runs task scripts (`PortalScripts/*.js`) inside the signed-in Archers Hub page, so every request is same-origin with the student's own session.
- `CatalogService.cs` indexes Course Finder per account and term (parallel, streamed over SSE, cached on disk). `RefreshCoursesAsync` re-reads live slots for a batch of courses in one task.
- `ArcherEyeService.cs` mirrors ArcherEye's public reviews (read-only RPC, ~25 parallel pages, trimmed columns) to `%LOCALAPPDATA%\ArcherPlan\archereye.json` and refreshes it in the background after 12 hours.
- `EnlistmentService` arms, warms and polls the enlistment window, then drives the portal's own Save & Next. Final Submit is blocked at the API and in the page.
- `ArcherBotClient.cs` forwards ArcherBot questions to the `archerbot` Supabase Edge Function (`supabase/functions/archerbot`) with the project's publishable key and a random per-install id (`%LOCALAPPDATA%\ArcherPlan\install-id`).
- `UpdateService.cs` follows `github.com/TwoDeann/archerplan/releases/latest` (a redirect, so no API rate limit) at launch and every 6 h. Install downloads `ArcherPlan-<v>-win-x64.exe` + `.sha256`, verifies the hash, renames the running EXE to `.old` (allowed while running; deleting isn't), moves the new file into the same path (shortcuts keep working) and starts it with `--updated-from <old> --wait-pid <pid>`; the new process waits on the single-instance mutex, then deletes `.old`.

## Web UI

- `core/` is pure and tested in Node: time, terms, schedule, search index, generator (worker), plan ops, storage, watch diffing, ratings (aggregate + name matching).
- `app/store.mjs` is the single state store; `app/filters.mjs` turns stored search filters (scope, class type, professor, section, days, time, slots, fits) into search filters; `app/frame.mjs` talks to the window.
- `views/` render with tagged templates and `patch()`; each view also fills the title bar row (`mount(root, head)`).

## Data flow

1. The host binds 127.0.0.1:4173-4193, injects a per-launch token into `index.html` and serves the UI.
2. Terms come from the enlistment page; the target term is the one the student plans for and never mixes with the current term.
3. The catalog loads from disk instantly and re-indexes in the background when stale.
4. The planner's course search defaults to the remaining curriculum (not taken or failed); Find classes adds offering filters.
5. Watches (course, list of courses, saved search) are checked on a timer: the watched courses refresh in one batch, the catalog is snapshotted, and new sections, opened slots and added slots are reported in-app, as a Windows notification when the window isn't in front, and on Discord.
6. ArcherEye rows load once per launch; `core/ratings.mjs` aggregates per professor and matches Archers Hub names (comma or natural order, compound surnames, initials; ambiguous names stay unmatched).
7. Curriculum analysis (`core/progress.mjs`) types every requisite (H must pass, S must have taken, C same term or earlier; unknown = hard), marks remaining courses available or locked, pairs co-requisites, and estimates delay from units left, terms left and the longest prerequisite chain. Search, Progress and ArcherBot all use it.
8. ArcherBot (1.2.1 adds `prefer_modality`, `at_least`, `time_scope` and a `research` intent): the UI sends the conversation plus a data-only context (`buildContext`: courses still needed with kinds/units, locked courses, standing, the active plan) to `/api/archerbot`. The Edge Function wraps the context in `<student_data>` (delimiters scrubbed from input), asks a model for one JSON command (`build_schedule`, `find_sections`, `progress_report`, `answer`, `off_topic`) under a strict JSON schema, and returns it. The UI re-validates it (`sanitizeCommand`: enums, clamped units, real course codes only, forced includes only for codes the student typed, plain-text replies) and does the work locally: `draftSchedule` picks prerequisite-satisfied courses (named > failed retakes > longest chains > courses that unlock others, co-requisites together) and runs the generator; `findSections` searches the catalog. Drafts are added with `importSharedPlan` as a new plan.
9. Share codes (`core/share.mjs`) are `AP1-` + base64url(deflate-raw(JSON)) of a plan's course/section ids and labels for one term; pasting one anywhere opens an import preview. No server.

## ArcherBot server (Supabase)

- Project `archerplan` (`yaopqemgjttfznqqomij`). Function `archerbot` (no JWT check; validates input itself). Secrets: `OPENROUTER_API_KEY` (never in the app or repo), optional `ARCHERBOT_PAID_DAILY_CAP` (default 1500).
- Routing: free OpenRouter models first (`nvidia/nemotron-3.5-super-vl:free`, then `nvidia/nemotron-3.5-lightning:free`, 8 s timeout, 2 min cooldown after a 429); otherwise cheap paid models (`deepseek/deepseek-v4.1-flash`, `qwen/qwen4-35b-a3b`, price-capped at $0.50/$2 per million tokens, about $0.0001 a request) under a global daily cap. Reasoning is off and output is schema-constrained, so answers take 2–4 s.
- Limits (`archerbot_take`): 20 requests per 10 minutes and 150 a day per install, 400 a day per IP. `archerbot_calls` logs tier, model, latency, cost and errors (no message text). Both tables have RLS on with no policies; only the function's service role can touch them.
- Deploy: `supabase db query --remote=<ref> --file supabase/migrations/…sql --yes`, `supabase secrets set --env-file … --remote=<ref>`, `supabase functions deploy archerbot --remote=<ref> --use-api --no-verify-jwt --yes`.

### Research library

- Official DLSU pages live in `dlsu_sources` / `dlsu_chunks` (Postgres full-text search, `dlsu_search` RPC; any word matches, headings weigh more). The function's `search` mode returns passages (id, title, url, heading, snippet); `answer` mode takes up to 6 chunk ids (text is loaded server-side, never from the client), answers with `[n]` citations under a strict schema, and returns the sources. The UI only opens `https://*.dlsu.edu.ph/` links.
- dlsu.edu.ph sits behind a Cloudflare bot check, so neither the function nor a script can fetch it. Pages are collected with an agent's web-extract tool into `supabase/seed/dlsu-sources.json` ({ url, title, asOf, content }) and loaded with `node tools/dlsu-sources.mjs > x.sql` + `supabase db query --remote=<ref> --file x.sql --yes`. Refresh each AY (new academic calendar URL).

## State ownership

| State | Owner | Lifetime |
| --- | --- | --- |
| WebView2 cookies/session | Host profile per account | Per Windows user |
| Plans, watches, settings | UI storage, mirrored to `ui-state.json` | Per account and term |
| Course Finder catalog | Host disk cache | Per account and term |
| ArcherEye reviews | Host disk cache | Shared, refreshed every 12 h |
| Auto-enlist jobs | Host `jobs/` | Per account |

## Rules

- Never send `IS_FINAL_CONFIRM` 1 or click Final Submit.
- Keep calculations in `core/` so they stay testable without the DOM.
- The UI never sees passwords; all DLSU requests run inside the signed-in page.
- Generated output (`build/`, `release/`, `bin/`, `obj/`) is ignored by Git.
