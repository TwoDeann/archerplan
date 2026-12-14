# ArcherPlan v1 rework: common brief (read first)

## The user's request (verbatim)

> lets do a COMPLETE ui / ux rehaul
> use the impeccible or ui-ux-pro-max-skill whichever u think is better for this app to make the ux smooth, animated, responsive, optimized, high functioning, nice to look at and interact with
> make sure everything is optimized working and scalable for future enlistments not just hte current enlistment period
> IMPROVE FUNCTIONALITY
> Improve the functionality on the code to make the auto enlistment faster
> make everything easier to do and set up and less conusing especially planning calendars, auto enlisting for the next term
> make sure it doesnt conffuse the current term to the next term that the planner is made to plan for / enlist for
> make sure the auto enlistment works
> i have the tab open right now https://archershub.dlsu.edu.ph/StudentDashboard try reverse engineering it to fully see how it works and how u can make auto enlistment instant because before its relatively slow and also indexing the subjects and stuff was slow
> JUST IMPROVE THE OVERALL UX COMPLETELY REWORK THE UI
> final product should be a webapp i can open an exe file that i can just give to my friedns for them to sign in their own credentials and plan for the next term and auto enlsit aswell.

Lead decisions:
- Design skill: **impeccable** (installed at `C:/Users/deanr/AppData/Local/hermes/skills/creative/impeccable`, load with `skill_view(name='impeccable')`). It covers this job end to end: redesign of an existing product UI (Operate mode) plus `animate`, `adapt`, `optimize`, `harden`, `clarify`, `onboard`, `polish`, and the `impeccable detect` anti-pattern CLI. ui-ux-pro-max is a style/palette lookup database and is not used.
- Shipping form stays: **one portable Windows EXE** (WinForms + WebView2 host, self-contained single file) that serves the web UI from a loopback listener. Each friend signs in with their own Archers Hub account inside the app; nothing is shared between PCs. Node is dev-only.
- Live portal access: agents could NOT attach to the user's signed-in Chrome tab (the Hermes browser is blocked for public sites in this setup). Reverse engineering uses the portal's **own public client scripts**, which define every request the portal pages make:
  `research/portal-scripts/Enlistment_V2.js` (the live enlistment page, 11k lines), `Enlistment.js` (older shared routes), `CourseFinder.js`. They are fetched from `https://archershub.dlsu.edu.ph/Scripts/<name>.js` (public, no login) and are gitignored: **never commit them** (the repo is public). Re-fetch with curl if missing.
- Earlier live findings from the v0.19 work are in `docs/REVERSE_ENGINEERING.md` and `docs/ENLISTMENT_REVERSE_ENGINEERING.md` (route list, response field names, campus 7 = Manila, AY 2026-2027 Term 1 = academic session 155, 1,280-course incoming catalog).

## Product goals (acceptance level)

1. **Instant auto-enlist**: when the window opens, the saved plan is submitted through Save & Next (IS_FINAL_CONFIRM 0) within about a second, not tens of seconds. Works while the window is hidden to tray. Never Final Submit.
2. **Fast indexing**: the incoming-term catalog (courses + all sections) is searchable instantly after the first index, cached on disk per account + term, refreshed incrementally in the background.
3. **No term confusion**: every plan, saved-class list, catalog and auto-enlist job is keyed to an explicit **target term** (academic session id). The UI always says which term you are planning for, and keeps current-term (now taking) classes out of the next-term calendar.
4. **Scales to future terms**: nothing hard-codes AY 2026-2027, session 155, Term 1, or the August 2026 window. A new enlistment period means a new target term with an empty plan (copy-from-previous offered).
5. **Easy for friends**: first run = sign in, confirm the target term, done. Planning, backups and auto-enlist set up from one obvious place.
6. Complete UI/UX rework: smooth, animated, responsive (from ~900 px wide window up to 4K), fast, accessible.

## Safety rules (hard)

- Never click, call, or send anything with `IS_FINAL_CONFIRM: 1` / `#btnConfirmEnlistment` / Final Submit. Code paths must make that impossible (guard + test).
- Agents never send requests to the live Archers Hub. No credentials anywhere in code, logs, fixtures or commits.
- A direct Save & Next request must keep every class the student already has saved for that term (the request may replace the whole selection set). Prove from the portal JS how the page builds the selection list, and include existing saved selections.
- Fixtures and screenshots use invented sample students and data, never the user's name or ID.

## User preferences that apply here

- The user tests the app himself. Do not play-test flows against the live portal. Unit tests, build checks, and screenshots of the UI running on the dev mock server (`npm start`) for visual review are fine and expected.
- Honest reporting: say what was verified (tests, build, screenshots) and what only the user can verify (live portal behaviour).
- The user's Windows has prefers-reduced-motion ON, and he wants the app animated: honour reduced motion with gentle variants (crossfades, opacity) rather than killing motion, and offer a Motion setting (System / Full / Reduced).

## Repo, branch, ownership

- Repo: `C:/Users/deanr/archerplan`, branch **`rework/v1`** (main stays as the v0.19.21 release). Several agents share this one working copy.
- Ownership (edit only your files; anything else = ask the lead in your report):
  - ENGINE: `ArcherPlan.Desktop/**`, `docs/ENLISTMENT_REVERSE_ENGINEERING.md`, `docs/REVERSE_ENGINEERING.md`, `docs/rework/PORTAL_PROTOCOL.md` (new), `tests/engine/**`, `tests/clone_enlistment_test.mjs`.
  - CORE: `src/core/**`, `src/domain.mjs`, `tests/core/**`.
  - UI-A: `index.html`, `src/main.mjs` (new entry), `src/ui/**`, `src/styles/**`, `src/bridge.mjs`, `assets/**` (except the DLSU logo files, which stay), `server.mjs`, `dev/**` (mock fixtures), `tests/ui/**`, `PRODUCT.md`, `DESIGN.md`.
  - Lead: `package.json`, `tests/run.mjs`, `README.md`, `CHANGELOG.md`, `docs/rework/*.md` briefs, `docs/rework/BRIDGE_API.md`, `.gitignore`, `packaging/**`, `.github/**`.
- `src/app.mjs` and `src/styles.css` are the OLD v0.19 UI. Treat them as reference for features and old storage keys (`git show main:src/app.mjs`). Do not edit them; the new UI replaces them and the lead deletes them at integration.
- The bridge contract between the native host and the UI is `docs/rework/BRIDGE_API.md`. ENGINE implements it natively, UI-A implements the client and the dev mock. If you need a change, implement the backwards-compatible version, note it in your report under "Contract changes", and the lead relays it.

## Git rules (shared working copy)

- `git add <explicit paths>` only. Never `git add -A`, `git add .`, reset, checkout, stash, rebase, or push.
- Commit after each phase with a clear message prefixed by your role, e.g. `engine: native HttpClient portal channel`.
- Check `git diff --cached --stat` before each commit to make sure only your files are staged.

## Checks

- `node tests/run.mjs` (runs `tests/{core,ui,engine}/**/*.test.mjs` with node:test). Add your tests there.
- `dotnet build ArcherPlan.Desktop/ArcherPlan.Desktop.csproj --configuration Release` (ENGINE must keep this green; .NET 8 SDK is installed).
- Node 24 is installed. No new npm runtime dependencies in the shipped UI; dev-only tools are OK if justified.

## Economy and reporting

- Write your report to `docs/rework/reports/<ROLE>.md` as you go (what is done, commits, what is verified, open issues, contract changes, next steps). Commit it with your last phase.
- If steps run low: commit what works, and leave a precise next-steps list in the report.
- Shell on this machine is git-bash on Windows; native tools need `C:/...` style paths.
