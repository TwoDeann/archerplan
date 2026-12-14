// ArcherPlan web UI entry: shell, routing, palette, keyboard, ticking clocks.
import { html, raw, icon, patch, delegate, $, $$, openMenu, confirmDialog, toast } from "./ui/dom.mjs";
import * as S from "./app/store.mjs";
import { api } from "./bridge.mjs";
import { termLabel, describeRelation, sortTerms } from "./core/terms.mjs";
import { search } from "./core/search.mjs";
import { countdownParts } from "./core/time.mjs";
import { mountPlan, addCourseToPlan } from "./views/plan.mjs";
import { mountEnlist } from "./views/enlist.mjs";
import { mountCourses } from "./views/courses.mjs";
import { mountWatch } from "./views/watch.mjs";
import { mountProgress } from "./views/progress.mjs";
import { mountSettings } from "./views/settings.mjs";
import { renderOnboarding } from "./views/onboarding.mjs";
import { openGenerator } from "./views/generator.mjs";
import { initials, countdownText } from "./views/format.mjs";

const VIEWS = {
  plan: { label: "Plan", icon: "calendar", mount: mountPlan },
  enlist: { label: "Enlist", icon: "zap", mount: mountEnlist },
  courses: { label: "Courses", icon: "book", mount: mountCourses },
  watch: { label: "Watchlist", icon: "bell", mount: mountWatch },
  progress: { label: "Progress", icon: "cap", mount: mountProgress },
  settings: { label: "Settings", icon: "sliders", mount: mountSettings }
};
const ORDER = ["plan", "enlist", "courses", "watch", "progress", "settings"];

const app = document.getElementById("app");
app.innerHTML = String(html`<div class="app" id="shell">
  <nav class="rail" aria-label="Main">
    <div class="brand"><img src="assets/dlsu-logo.png" alt="" /><strong>ArcherPlan</strong></div>
    <div id="nav" style="display:flex;flex-direction:column;gap:2px"></div>
    <div class="rail-spacer"></div>
    <div class="rail-footer" id="rail-footer"></div>
  </nav>
  <div class="main">
    <header class="topbar" id="topbar"></header>
    <main class="view" id="view" tabindex="-1"></main>
  </div>
</div>
<div id="overlay"></div>`);

let mounted = { name: "", instance: null };

function render(s) {
  renderOnboarding($("#overlay"), s);
  patch($("#nav"), navMarkup(s));
  patch($("#rail-footer"), footerMarkup(s));
  patch($("#topbar"), topbarMarkup(s));
  const view = $("#view");
  if (s.phase !== "ready" || !s.termState) {
    if (mounted.instance) { mounted.instance.unmount?.(); mounted = { name: "", instance: null }; }
    patch(view, s.phase === "loading" ? html`<div class="empty" style="height:100%"><span class="spinner"></span><p>Loading your plan…</p></div>` : "");
    return;
  }
  if (mounted.name !== s.view) {
    mounted.instance?.unmount?.();
    view.__html = null;
    view.classList.remove("view-enter");
    view.innerHTML = "";
    const instance = VIEWS[s.view].mount(view);
    void view.offsetWidth;
    view.classList.add("view-enter");
    mounted = { name: s.view, instance };
  }
  mounted.instance.update(s);
  tick();
}

function navMarkup(s) {
  const watches = s.termState?.watches?.length || 0;
  return html`${ORDER.map((name, i) => {
    const v = VIEWS[name];
    const extra = name === "enlist" && s.auto.armed ? html`<span class="live-dot pulse" style="margin-left:auto" title="Auto-enlist is on"></span>` : name === "watch" && watches ? html`<span class="count">${watches}</span>` : name === "plan" && s.termState ? html`<span class="count">${S.activePlan(s)?.items.length || ""}</span>` : "";
    return html`<button class="nav-item" data-nav="${name}" aria-current="${s.view === name ? "page" : "false"}" title="${v.label} (Alt+${i + 1})" ${s.phase === "ready" ? "" : raw("disabled")}>${icon(v.icon)}<span class="nav-label">${v.label}</span>${extra}</button>`;
  })}`;
}

function footerMarkup(s) {
  const account = s.session.account;
  if (!account) return "";
  return html`<button class="account-button" id="account-button" aria-haspopup="menu"><span class="avatar">${initials(account.name)}</span><span class="account-text"><strong>${account.name || account.id}</strong><span>${account.id || ""}</span></span></button>`;
}

function topbarMarkup(s) {
  if (s.phase !== "ready") return html`<span class="faint">${s.phase === "signin" ? "Not signed in" : ""}</span>`;
  const target = S.targetTerm(s);
  const current = S.currentTerm(s);
  const relation = describeRelation(current, target);
  const c = s.catalog;
  const opens = S.opensAt(s);
  const enlistChip = s.auto.job?.phase === "done" ? html`<button class="chip accent" data-go="enlist">${icon("check")} Saved</button>`
    : s.auto.armed ? html`<button class="chip accent" data-go="enlist"><span class="live-dot pulse"></span>${opens ? html`<span class="countdown" data-countdown="${opens}" data-offset="${s.window.serverOffsetMs || 0}"></span>` : "Armed"}</button>`
    : s.window.state === "open" ? html`<button class="chip warn" data-go="enlist">${icon("zap")} Enlistment open</button>`
    : opens ? html`<button class="chip" data-go="enlist" title="Enlistment opens">${icon("clock")}<span class="countdown" data-countdown="${opens}" data-offset="${s.window.serverOffsetMs || 0}"></span></button>` : "";
  return html`<button class="term-pill" id="term-pill" aria-haspopup="menu" title="The term you're planning and enlisting for"><span class="dot"></span><span class="label">Planning</span>${termLabel(target)}${icon("chevronDown", "sm")}</button>
    <span class="term-now">${relation === "same" ? html`<span style="color:var(--warn)">This is the term you're taking now</span>` : html`Now taking: ${termLabel(current)}`}</span>
    ${s.newerTerm ? html`<button class="chip accent" id="newer-term">${icon("info")} ${termLabel(s.newerTerm, { short: true })} enlistment is coming. Switch?</button>` : ""}
    <span class="topbar-spacer"></span>
    ${s.mode === "dev" ? html`<span class="badge warn" title="Running with invented sample data">Preview data</span>` : ""}
    ${s.connection === "reconnecting" ? html`<span class="chip warn">${icon("wifiOff")} Reconnecting</span>` : ""}
    ${c.progress?.running ? html`<span class="chip" title="Loading classes from Archers Hub"><span class="spinner"></span><span class="num">${c.progress.total ? `${Math.round((c.progress.done / c.progress.total) * 100)}%` : "Syncing"}</span></span>` : ""}
    ${enlistChip}
    <button class="command-button" id="command-button">${icon("search")}<span class="label">Search courses</span><kbd>Ctrl K</kbd></button>`;
}

// ------------------------------------------------------------ shell events
document.addEventListener("click", (event) => {
  const nav = event.target.closest("[data-nav]");
  if (nav) { S.navigate(nav.dataset.nav); return; }
  const go = event.target.closest("[data-go]");
  if (go) { S.navigate(go.dataset.go); return; }
  if (event.target.closest("#term-pill")) termMenu(event.target.closest("#term-pill"));
  else if (event.target.closest("#account-button")) accountMenu(event.target.closest("#account-button"));
  else if (event.target.closest("#command-button")) openPalette();
  else if (event.target.closest("#newer-term")) { const t = S.getState().newerTerm; if (t) S.switchTerm(String(t.id)); }
});

async function chooseTerm(term) {
  const s = S.getState();
  if (describeRelation(S.currentTerm(s), term) === "same" && !(await confirmDialog({ title: `Plan for ${termLabel(term)}?`, message: "That's the term you're taking right now. Enlistment is usually for the next term.", confirmLabel: "Plan for it anyway" }))) return;
  if (s.auto.armed && !(await confirmDialog({ title: "Auto-enlist stays on for the other term", message: `It keeps waiting for ${termLabel(S.targetTerm(s))} in the background while you look at ${termLabel(term)}.`, confirmLabel: "Switch term" }))) return;
  S.switchTerm(String(term.id));
}

function termMenu(anchor) {
  const s = S.getState();
  const current = S.currentTerm(s);
  const terms = sortTerms(s.terms?.available || []).filter((t) => describeRelation(current, t) !== "earlier");
  openMenu(anchor, [
    { heading: "Plan and enlist for" },
    ...terms.map((t) => ({ label: termLabel(t), current: String(t.id) === String(s.termId), meta: describeRelation(current, t) === "same" ? "Now" : s.terms?.target && String(s.terms.target.id) === String(t.id) ? "Next" : "", run: () => chooseTerm(t) })),
    "sep",
    { label: "Re-check terms", icon: "refresh", run: () => S.loadTerms(true) }
  ], { width: 280 });
}

function accountMenu(anchor) {
  const s = S.getState();
  const profiles = s.session.profiles || [];
  openMenu(anchor, [
    { heading: "Accounts on this PC" },
    ...profiles.map((p) => ({ label: p.name || p.id, current: p.profileKey === s.session.account?.profileKey, meta: p.id, run: () => p.profileKey !== s.session.account?.profileKey && S.selectAccount(p.profileKey) })),
    { label: "Add another account", icon: "userPlus", run: () => S.addAccount() },
    "sep",
    { label: "Open Archers Hub", icon: "external", run: () => api.openPortal("dashboard") },
    { label: "Sign out", icon: "logout", run: async () => { if (await confirmDialog({ title: "Sign out of Archers Hub?", message: "Your plans stay on this PC. Auto-enlist for this account stops until you sign in again.", confirmLabel: "Sign out" })) S.signOut(); } }
  ], { width: 260 });
}

// ------------------------------------------------------------- palette
let paletteOpen = false;
function openPalette() {
  const s = S.getState();
  if (paletteOpen || s.phase !== "ready") return;
  paletteOpen = true;
  const scrim = document.createElement("div");
  scrim.className = "scrim";
  scrim.style.background = "oklch(0.2 0.02 160 / 0.18)";
  scrim.innerHTML = String(html`<div class="palette" role="dialog" aria-modal="true" aria-label="Search"><div class="search-input">${icon("search")}<input class="input" id="palette-q" placeholder="Search courses or type a command" autocomplete="off" spellcheck="false" role="combobox" aria-controls="palette-list" aria-expanded="true" /></div><div class="palette-list" id="palette-list" role="listbox"></div><div class="palette-foot"><span><kbd>↑</kbd> <kbd>↓</kbd> move</span><span><kbd>Enter</kbd> add to plan</span><span><kbd>Esc</kbd> close</span></div></div>`);
  document.body.append(scrim);
  const input = $("#palette-q", scrim);
  const list = $("#palette-list", scrim);
  let rows = [];
  let active = 0;
  const commands = [
    { label: "Find schedules", hint: "Generator", run: () => { S.navigate("plan"); setTimeout(openGenerator, 50); } },
    { label: "Set up auto-enlist", hint: "Enlist", run: () => S.navigate("enlist") },
    { label: "Refresh classes from Archers Hub", hint: "Catalog", run: () => S.startIndex(S.getState().termId, { force: true }) },
    { label: "Open Archers Hub", hint: "Portal", run: () => api.openPortal("dashboard") },
    ...ORDER.map((name) => ({ label: `Go to ${VIEWS[name].label}`, hint: "Navigate", run: () => S.navigate(name) }))
  ];
  const draw = () => {
    const q = input.value.trim();
    const state = S.getState();
    const courseRows = q ? search(state.catalog.index, q, { limit: 8 }).courses.map((r) => ({ kind: "course", r })) : [];
    const cmdRows = commands.filter((c) => !q || c.label.toLowerCase().includes(q.toLowerCase())).slice(0, q ? 4 : 9).map((c) => ({ kind: "cmd", c }));
    rows = [...courseRows, ...cmdRows];
    active = Math.min(active, Math.max(0, rows.length - 1));
    const planned = new Set((S.activePlan(state)?.items || []).map((i) => i.courseCreationId));
    list.innerHTML = rows.length ? rows.map((row, i) => row.kind === "course"
      ? String(html`<button class="palette-row" role="option" aria-selected="${i === active}" data-i="${i}"><span class="code">${row.r.course.code}</span><span class="name">${row.r.course.name}</span><span class="faint">${planned.has(String(row.r.course.courseCreationId)) ? "In plan" : `${row.r.offerings.length} sections`}</span></button>`)
      : String(html`<button class="palette-row" role="option" aria-selected="${i === active}" data-i="${i}"><span class="faint">${row.c.hint}</span><span>${row.c.label}</span><span></span></button>`)).join("")
      : String(html`<div class="empty"><p>No course or command matches "${q}".</p></div>`);
    list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  };
  const close = () => { paletteOpen = false; scrim.remove(); };
  const run = (i) => {
    const row = rows[i];
    if (!row) return;
    close();
    if (row.kind === "course") { S.navigate("plan"); addCourseToPlan(row.r.course, { select: true }); }
    else row.c.run();
  };
  input.addEventListener("input", () => { active = 0; draw(); });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); active = Math.min(rows.length - 1, active + 1); draw(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); active = Math.max(0, active - 1); draw(); }
    else if (e.key === "Enter") { e.preventDefault(); run(active); }
    else if (e.key === "Escape") { e.preventDefault(); close(); }
  });
  list.addEventListener("click", (e) => { const b = e.target.closest("[data-i]"); if (b) run(Number(b.dataset.i)); });
  scrim.addEventListener("mousedown", (e) => { if (e.target === scrim) close(); });
  draw();
  input.focus();
}

// ------------------------------------------------------------- keyboard
document.addEventListener("keydown", (event) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || "") || document.activeElement?.isContentEditable;
  const s = S.getState();
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") { event.preventDefault(); openPalette(); return; }
  if (s.phase !== "ready") return;
  if (event.altKey && /^[1-6]$/.test(event.key)) { event.preventDefault(); S.navigate(ORDER[Number(event.key) - 1]); return; }
  if (typing || document.querySelector(".scrim")) return;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z" && !event.shiftKey) { event.preventDefault(); S.undo(); }
  else if ((event.ctrlKey || event.metaKey) && (event.key.toLowerCase() === "y" || (event.key.toLowerCase() === "z" && event.shiftKey))) { event.preventDefault(); S.redo(); }
  else if (event.key === "/" && s.view === "plan") { event.preventDefault(); mounted.instance?.focusAdd?.(); }
  else if (event.key === "/" && s.view === "courses") { event.preventDefault(); mounted.instance?.focusSearch?.(); }
});

// ------------------------------------------------------------ countdowns
function tick() {
  const now = Date.now();
  for (const el of $$("[data-countdown]")) {
    const target = Date.parse(el.dataset.countdown);
    if (!Number.isFinite(target)) continue;
    el.textContent = countdownText(target - (now + Number(el.dataset.offset || 0)));
  }
  for (const el of $$("[data-countdown-big]")) {
    const c = countdownParts(el.dataset.countdownBig, now + Number(el.dataset.offset || 0));
    const values = $$("b", el);
    const pad = (n) => String(n).padStart(2, "0");
    const parts = values.length === 4 ? [String(c.days), pad(c.hours), pad(c.minutes), pad(c.seconds)] : [pad(c.hours), pad(c.minutes), pad(c.seconds)];
    values.forEach((b, i) => { if (b.textContent !== parts[i]) b.textContent = parts[i]; });
  }
}
setInterval(tick, 1000);

S.subscribe(render);
render(S.getState());
S.start().catch((error) => { console.error(error); S.setState({ phase: "error", phaseError: String(error?.message || error) }); });
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") S.storage.flush(); });
