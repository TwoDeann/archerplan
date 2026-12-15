# ArcherPlan bridge API v2 (native host <-> web UI)

The web UI talks to the native host only through this API. The desktop host (`ArcherPlan.Desktop`, HttpListener on 127.0.0.1:4173-4183) implements it for real; `server.mjs` implements the same API with mock data for UI development in a normal browser (`npm start`, http://127.0.0.1:4173).

## Transport

- Requests: JSON over HTTP on the same origin as the UI. `GET` for reads, `POST` with a JSON body for actions.
- Every `/api/*` request carries header `X-ArcherPlan-Token: <token>`. The host generates a random token per launch and serves it in `index.html` as `<meta name="archerplan-token" content="...">` (inject at serve time). Requests without the right token, or with a `Host` header other than `127.0.0.1:<port>`/`localhost:<port>`, get 403. This stops other local pages and processes from driving enlistment. The dev server uses the token `dev`.
- Push events: Server-Sent Events at `GET /api/events?token=<token>` (EventSource cannot set headers). Each event: `event: <type>` + `data: <json>`. The host sends `event: hello` on connect and a comment heartbeat every 15 s. The UI reconnects automatically.
- Errors: HTTP 200 with `{ "ok": false, "status": "<machine-code>", "message": "<human text>" }` for portal/business errors; HTTP 4xx/5xx only for transport/auth problems.
- All times are ISO-8601 with offset, Philippine time (`+08:00`). Durations in ms.

## Shared shapes

```ts
Term       = { id: string, name: string, ay?: string, termNumber?: 1|2|3, isCurrent?: boolean }
Account    = { id: string, name: string, profileKey: string }
Meeting    = { day: "Mon"|"Tue"|"Wed"|"Thu"|"Fri"|"Sat"|"Sun", start: "HH:MM", end: "HH:MM", room: string, online: boolean }
Offering   = { id: string /* `${courseCreationId}-${sectionCreationId}` */, termId: string,
               code: string, name: string, courseCreationId: string, sectionCreationId: string, batchCreationId?: string,
               section: string, professor: string, credits: number, subjectType?: string,
               meetings: Meeting[], modality: "F2F"|"Online"|"Hybrid",
               capacity: number, enlisted: number, slots: number, remark?: string, schedule?: string /* raw portal text */ }
Course     = { code: string, name: string, courseCreationId: string, termId: string, sectionCount?: number, indexedAt?: string }
PlanItem   = { courseCreationId: string, sectionCreationId: string, code: string, section: string,
               backups?: { sectionCreationId: string, section: string }[] }   // ordered fallbacks for auto-enlist
```

## Session and accounts

| Method | Path | Body / query | Response |
|---|---|---|---|
| GET | `/api/health` | | `{ ok, version, mode: "desktop"|"dev" }` |
| GET | `/api/session` | | `{ ok, connected, account?: Account, profiles: Account[] }` |
| POST | `/api/session/sign-in` | `{ profileKey? }` | `{ ok }` then event `session` when signed in (native shows the Archers Hub sign-in window) |
| POST | `/api/session/add-account` | | `{ ok }` then event `session` |
| POST | `/api/session/select` | `{ profileKey }` | `{ ok }` then event `session` |
| POST | `/api/session/sign-out` | | `{ ok }` then event `session` |
| POST | `/api/portal/open` | `{ page: "dashboard"|"coursefinder"|"curriculum"|"enlistment" }` | `{ ok }` (shows the embedded portal for manual use) |

## Terms (the anti-confusion core)

| Method | Path | Response |
|---|---|---|
| GET | `/api/terms` | `{ ok, campus: {id,name}, current: Term, target: Term & { source: "enlistment"|"next-after-current"|"latest" }, available: Term[] }` |

- `current` = the term the student is taking now (portal's `IS_CURRENT_SESSION`).
- `target` = the term being planned/enlisted for. Preferred source: the academic session of an active/announced Enlistment_V2 activity; otherwise the first session after `current`; otherwise the latest session.
- The UI may let the user override the target; every other endpoint takes `term=<id>` explicitly and never guesses.

## Curriculum

| GET | `/api/curriculum` | `{ ok, courses: [{ code, name, category, credits, status: "passed"|"failed"|"registered"|"not-taken", eligible, grade, trimester, prerequisites: string[], prerequisiteText }], summary: { required, earned, currentTermUnits, completedTerms } }` |

`registered` here means "taking it in the CURRENT term". It must never be shown as a next-term class.

## Catalog (Course Finder index)

| Method | Path | Body / query | Response |
|---|---|---|---|
| GET | `/api/catalog` | `term=<id>` | `{ ok, term: Term, courses: Course[], offerings: Offering[], indexedAt?: string, complete: boolean, stale: boolean }` (everything cached for that term; instant, from disk cache) |
| POST | `/api/catalog/index` | `{ term, courseIds?: string[], force?: boolean }` | `{ ok, jobId }`; progress events `catalog-progress` `{ term, jobId, done, total, failed }`, data events `catalog-batch` `{ term, offerings: Offering[], courses?: Course[] }`, finish event `catalog-done` `{ term, jobId, indexedAt, complete, failed }` |
| GET | `/api/catalog/course` | `term=<id>&course=<courseCreationId>&fresh=1?` | `{ ok, course: Course, offerings: Offering[], fetchedAt }` (one course, live when `fresh=1`) |
| POST | `/api/catalog/refresh` | `{ term, courseIds: string[] }` (max 80) | `{ ok, courseIds, failed, offerings: Offering[], fetchedAt }` (live slots for several courses in one portal task; used by watch checks) |

## Enlistment

| Method | Path | Body / query | Response |
|---|---|---|---|
| GET | `/api/enlistment/window` | `term=<id>` | `{ ok, state: "unknown"|"not-open"|"open"|"closed", termId, opensAt?, closesAt?, source: "portal"|"manual"|"none", serverOffsetMs, checkedAt }` |
| GET | `/api/enlistment/saved` | `term=<id>` | `{ ok, termId, authoritative: boolean, items: Offering[], checkedAt }` (classes already saved in Archers Hub for that term) |
| POST | `/api/enlistment/preview` | `{ term, items: PlanItem[] }` | `{ ok, termId, keep: Offering[], add: PlanItem[], warnings: string[], path: "direct"|"page", payloadPreview?: object }` (no portal write) |
| POST | `/api/enlistment/save` | `{ term, items: PlanItem[], confirm: true }` | `{ ok, status: "saved"|"portal-rejected"|"window-closed"|"selection-failed"|"request-failed"|..., message, results: [{ code, section, status }], path: "direct"|"page", elapsedMs }` |
| GET | `/api/enlistment/auto` | `term=<id>` | `{ ok, armed: boolean, job?: AutoJob }` |
| POST | `/api/enlistment/auto/arm` | `{ term, items: PlanItem[], opensAt?: string, closesAt?: string }` | `{ ok, job: AutoJob }` |
| POST | `/api/enlistment/auto/disarm` | `{ term }` | `{ ok }` |

```ts
AutoJob = { termId: string, items: PlanItem[], opensAt?: string, phase: "armed"|"warming"|"polling"|"submitting"|"retrying"|"done"|"failed"|"disarmed",
            message: string, attempts: number, startedAt?: string, finishedAt?: string, elapsedMs?: number,
            results?: { code: string, section: string, status: string }[] }
```

- The auto-enlist job runs in the native host (not in UI timers), survives the window being hidden to tray, and is persisted so it re-arms after an app restart until it finishes or the window closes.
- Events: `auto-enlist` (AutoJob on every phase change), `enlistment-saved` (after any successful save, with the fresh saved list), `window` (window state changes).
- Final Submit is not part of this API. Any request containing `finalize`/`IS_FINAL_CONFIRM` is rejected with `status: "final-submit-blocked"`.

## Other (kept from v0.19)

| POST | `/api/discord/notify` | `{ webhookUrl, content, embeds?, allowed_mentions? }` | `{ ok }` |
| POST | `/api/notify` | `{ title, message }` | `{ ok }` (Windows notification, shown only when the window isn't in front) |
| GET | `/api/update` | | `{ ok, update: { current, latest, available, phase: idle\|checking\|downloading\|installing\|error, progress, message, releaseUrl, checkedAt, canInstall } }`; changes also arrive as SSE `update` |
| POST | `/api/update/check` | `{}` | same (checks GitHub's `/releases/latest` redirect now) |
| POST | `/api/update/install` | `{}` | same; downloads, verifies SHA-256, swaps the EXE in place, restarts (refused while auto-enlist is about to run) |
| POST | `/api/discord/test` | `{ webhookUrl, content, allowed_mentions? }` | `{ ok }` |
| POST | `/api/flowchart/parse` | `{ fileName, contentType, data /* base64 */ }` | existing FlowchartParser result |
| POST | `/api/archerbot` | `{ messages: [{ role: user\|assistant, content }] (last 8), context: string (≤ 8000) }` | `{ ok, command: { intent, reply, schedule, search }, tier: free\|paid, model }` or `{ ok: false, status: rate-limited\|busy\|unavailable\|offline\|timeout, message }`. The host forwards to the `archerbot` Supabase Edge Function with the publishable key and a random install id; the UI validates the command again (`core/archerbot.mjs`) |
| GET | `/api/archereye` | `refresh=1?` | `{ ok, syncedAt, count, rows: Review[] }`: the host's mirror of ArcherEye's public reviews (disk cache, refreshed in the background after 12 h); the UI aggregates and matches names locally (`src/core/ratings.mjs`) |

## Events summary

`hello`, `session`, `terms`, `catalog-progress`, `catalog-batch`, `catalog-done`, `window`, `auto-enlist`, `enlistment-saved`, `log` (`{ level, message, at }` for a user-visible activity log).
