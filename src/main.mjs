// ArcherPlan web UI entry: window shell (sidebar + title bar), routing,
// command palette, keyboard, ticking clocks.
import { html, icon, patch, $, $$, openMenu, confirmDialog, toast } from "./ui/dom.mjs";
import * as S from "./app/store.mjs";
import { api } from "./bridge.mjs";
import { inDesktopFrame, postWindow, onWindowState } from "./app/frame.mjs";
import { termLabel, describeRelation, sortTerms } from "./core/terms.mjs";
import { search } from "./core/search.mjs";
import { countdownParts, formatManila } from "./core/time.mjs";
import { mountPlan, addCourseToPlan } from "./views/plan.mjs";
import { mountEnlist } from "./views/enlist.mjs";
import { mountCourses } from "./views/courses.mjs";
import { mountWatch } from "./views/watch.mjs";
import { mountProgress } from "./views/progress.mjs";
import { mountSettings } from "./views/settings.mjs";
import { mountBot } from "./views/bot.mjs";
import { mountEnlisted } from "./views/enlisted.mjs";
import { renderOnboarding } from "./views/onboarding.mjs";
import { openGenerator } from "./views/generator.mjs";
import { openImport } from "./views/share.mjs";
import { initials, countdownText } from "./views/format.mjs";

const VIEWS = {
  plan: { label: "Plan", icon: "calendar", mount: mountPlan },
  enlisted: { label: "Enlisted", icon: "listCheck", mount: mountEnlisted },
  enlist: { label: "Enlist", icon: "zap", mount: mountEnlist },
  courses: { label: "Courses", icon: "book", mount: mountCourses },
  watch: { label: "Watchlist", icon: "bell", mount: mountWatch },
  progress: { label: "Progress", icon: "cap", mount: mountProgress },
  bot: { label: "ArcherBot", icon: "sparkle", mount: mountBot },
  settings: { label: "Settings", icon: "sliders", mount: mountSettings }
};
const ORDER = ["plan", "enlisted", "enlist", "bot", "courses", "watch", "progress", "settings"];
const NAV = ["plan", "enlisted", "enlist", "bot", "courses", "watch", "progress"];

// Windows caption glyphs (Segoe Fluent Icons on 11, MDL2 Assets on 10).
const CAPTION = html`<div class="caption" id="caption" role="group" aria-label="Window">
  <button class="cap-btn" data-window="minimize" aria-label="Minimize" tabindex="-1">&#xE921;</button>
  <button class="cap-btn" data-window="maximize" aria-label="Maximize" tabindex="-1" id="cap-max">&#xE922;</button>
  <button class="cap-btn close" data-window="close" aria-label="Close" tabindex="-1">&#xE8BB;</button>
</div>`;

const app = document.getElementById("app");
document.documentElement.dataset.frame = inDesktopFrame ? "custom" : "browser";
app.innerHTML = String(html`<div class="app" id="shell">
  <aside class="sidebar" id="sidebar" aria-label="Navigation"></aside>
  <div class="main">
    <header class="titlebar" id="titlebar" data-drag>
      <div class="tb-head" id="view-head"></div>
      <div class="tb-status" id="tb-status"></div>
    </header>
    <main class="view" id="view" tabindex="-1"></main>
  </div>
</div>
${inDesktopFrame ? html`${CAPTION}<div class="resize-edge" data-edge="top"></div><div class="resize-edge corner" data-edge="top-left"></div><div class="resize-edge corner end" data-edge="top-right"></div>` : ""}
<div id="overlay"></div>`);

let mounted = { name: "", instance: null };

function render(s) {
  renderOnboarding($("#overlay"), s);
  patch($("#sidebar"), sidebarMarkup(s));
  patch($("#tb-status"), statusMarkup(s));
  const view = $("#view");
  const head = $("#view-head");
  if (s.phase !== "ready" || !s.termState) {
    if (mounted.instance) { mounted.instance.unmount?.(); mounted = { name: "", instance: null }; }
    patch(view, s.phase === "loading" ? html`<div class="empty" style="height:100%"><span class="spinner"></span></div>` : "");
    patch(head, "");
    return;
  }
  if (mounted.name !== s.view) {
    mounted.instance?.unmount?.();
    for (const el of [view, head]) { el.__html = null; el.innerHTML = ""; }
    view.classList.remove("view-enter");
    const instance = VIEWS[s.view].mount(view, head);
    void view.offsetWidth;
    view.classList.add("view-enter");
    mounted = { name: s.view, instance };
    document.documentElement.dataset.view = s.view;
  }
  mounted.instance.update(s);
  tick();
}

// ---------------------------------------------------------------- sidebar
function termParts(term) {
  const label = termLabel(term);
  const [first, ...rest] = label.split(" · ");
  return { first, rest: rest.join(" · ") };
}

function sidebarMarkup(s) {
  const ready = s.phase === "ready" && s.termState;
  const logo = html`<img class="sb-logo" src="assets/dlsu-logo.png" alt="" />`;
  if (!ready) return html`<div class="sb-top" data-drag>${logo}<span class="sb-app">ArcherPlan</span></div>`;
  const target = S.targetTerm(s);
  const same = describeRelation(S.currentTerm(s), target) === "same";
  const { first, rest } = termParts(target);
  const unseen = S.unseenWatchChanges(s);
  const nav = NAV.map((name) => {
    const v = VIEWS[name];
    let trail = "";
    if (name === "enlist" && s.auto.armed) trail = html`<span class="live-dot pulse" title="Auto-enlist is on"></span>`;
    if (name === "watch" && unseen) trail = html`<span class="count">${unseen}</span>`;
    if (name === "enlisted") { const n = S.changeSet(s).count; if (n) trail = html`<span class="count" title="${n} change${n === 1 ? "" : "s"} waiting for you to confirm">${n}</span>`; }
    return html`<button class="nav-item" data-nav="${name}" aria-current="${s.view === name ? "page" : "false"}" title="${v.label} · Alt+${ORDER.indexOf(name) + 1}">${icon(v.icon)}<span class="nav-label">${v.label}</span>${trail}</button>`;
  });
  const account = s.session.account;
  return html`<div class="sb-top" data-drag>
      <button class="sb-term" id="term-pill" aria-haspopup="menu" title="Term you're planning for">${logo}<span class="sb-term-text"><strong>${first}</strong>${rest ? html`<span>${rest}</span>` : ""}</span>${icon("chevronDown", "sm")}</button>
    </div>
    ${same ? html`<button class="sb-note warn" id="term-note" title="You're taking this term now">${icon("warn", "sm")}<span class="nav-label">Current term</span></button>` : ""}
    ${s.newerTerm ? html`<button class="sb-note accent" id="newer-term">${icon("arrowUp", "sm")}<span class="nav-label">${termLabel(s.newerTerm, { short: true })} is open</span></button>` : ""}
    <button class="sb-search" id="command-button" title="Search · Ctrl K">${icon("search")}<span class="nav-label">Search</span><kbd>Ctrl K</kbd></button>
    <nav class="sb-nav" aria-label="Main">${nav}</nav>
    <div class="sb-fill"></div>
    <div class="sb-foot">
      ${updateRow(s)}
      ${catalogStatus(s)}
      ${enlistCard(s)}
      <div class="sb-account-row">
        ${account ? html`<button class="sb-account" id="account-button" aria-haspopup="menu" title="${account.name || account.id}"><span class="avatar">${initials(account.name)}</span><span class="nav-label ellipsis">${account.name || account.id}</span></button>` : html`<span class="grow"></span>`}
        <button class="sb-icon" data-nav="settings" aria-current="${s.view === "settings" ? "page" : "false"}" aria-label="Settings" title="Settings · Alt+${ORDER.indexOf("settings") + 1}">${icon("sliders")}</button>
      </div>
    </div>`;
}

function catalogStatus(s) {
  const c = s.catalog;
  if (!c.progress?.running) return s.mode === "dev" ? html`<div class="sb-meta" title="Invented sample data">Sample data</div>` : "";
  const pct = c.progress.total ? Math.round((c.progress.done / c.progress.total) * 100) : 0;
  return html`<div class="sb-progress" title="Loading classes from Archers Hub"><div class="sb-progress-text"><span class="nav-label">Loading classes</span><span class="num">${c.progress.total ? `${pct}%` : ""}</span></div><div class="progress"><i style="transform:scaleX(${pct / 100})"></i></div></div>`;
}

function updateRow(s) {
  const u = s.update;
  if (!u.available && u.phase !== "downloading" && u.phase !== "installing") return "";
  if (u.phase === "downloading" || u.phase === "installing") {
    const pct = u.phase === "installing" ? 100 : u.progress || 0;
    return html`<div class="sb-progress" title="Updating to ${u.latest}"><div class="sb-progress-text"><span class="nav-label">${u.phase === "installing" ? "Restarting" : `Updating to ${u.latest}`}</span><span class="num">${u.phase === "installing" ? "" : `${pct}%`}</span></div><div class="progress"><i style="transform:scaleX(${pct / 100})"></i></div></div>`;
  }
  return html`<button class="sb-update" data-update title="ArcherPlan ${u.latest} is available">${icon("download", "sm")}<span class="nav-label">Update to ${u.latest}</span></button>`;
}

function enlistCard(s) {
  const job = s.auto.job;
  const opens = S.opensAt(s);
  const future = opens && Date.parse(opens) > Date.now() + (s.window.serverOffsetMs || 0);
  const cd = future ? html`<span class="countdown num" data-countdown="${opens}" data-offset="${s.window.serverOffsetMs || 0}"></span>` : "";
  let tone = "", glyph = icon("zap", "sm"), title = "Auto-enlist", detail = cd || html`<span>Set up</span>`;
  if (job?.phase === "done") { tone = "accent"; glyph = icon("check", "sm"); title = "Saved"; detail = html`<span>Final Submit in Archers Hub</span>`; }
  else if (job?.phase === "failed") { tone = "danger"; glyph = icon("alert", "sm"); title = "Auto-enlist stopped"; detail = html`<span>Open to see why</span>`; }
  else if (s.auto.armed) { tone = "accent"; glyph = html`<span class="live-dot pulse"></span>`; title = "Auto-enlist on"; detail = cd || html`<span>Watching</span>`; }
  else if (s.window.state === "open") { tone = "warn"; title = "Enlistment is open"; detail = html`<span>Enlist now</span>`; }
  const tip = future ? `Enlistment opens ${formatManila(opens)}` : title;
  return html`<button class="sb-card ${tone}" data-go="enlist" title="${tip}"><span class="sb-card-icon">${glyph}</span><span class="sb-card-text nav-label"><strong>${title}</strong>${detail}</span></button>`;
}

function statusMarkup(s) {
  return s.connection === "reconnecting" ? html`<span class="chip warn" title="Reconnecting to ArcherPlan's helper">${icon("wifiOff", "sm")} Reconnecting</span>` : "";
}

// ------------------------------------------------------------ shell events
document.addEventListener("click", (event) => {
  if (event.target.closest("[data-update]")) { S.installUpdate(); return; }
  const cap = event.target.closest("[data-window]");
  if (cap) { postWindow(cap.dataset.window); return; }
  const nav = event.target.closest("[data-nav]");
  if (nav) { S.navigate(nav.dataset.nav); return; }
  const go = event.target.closest("[data-go]");
  if (go) { S.navigate(go.dataset.go); return; }
  if (event.target.closest("#term-pill")) termMenu(event.target.closest("#term-pill"));
  else if (event.target.closest("#term-note")) termMenu($("#term-pill"));
  else if (event.target.closest("#account-button")) accountMenu(event.target.closest("#account-button"));
  else if (event.target.closest("#command-button")) openPalette();
  else if (event.target.closest("#newer-term")) { const t = S.getState().newerTerm; if (t) S.switchTerm(String(t.id)); }
});

// --------------------------------------------------------- window frame
const INTERACTIVE = "button, a, input, select, textarea, label, [role=tab], [role=button], [contenteditable], .no-drag";
let nativeDrag = true;
onWindowState((w) => {
  nativeDrag = w.nativeDrag !== false;
  const root = document.documentElement;
  root.toggleAttribute("data-maximized", !!w.maximized);
  root.toggleAttribute("data-inactive", w.active === false);
  const max = $("#cap-max");
  if (max) { max.innerHTML = w.maximized ? "&#xE923;" : "&#xE922;"; max.setAttribute("aria-label", w.maximized ? "Restore" : "Maximize"); }
});
if (inDesktopFrame) {
  document.addEventListener("mousedown", (event) => {
    if (event.button !== 0) return;
    const edge = event.target.closest(".resize-edge");
    if (edge) { event.preventDefault(); postWindow("resize", { edge: edge.dataset.edge }); return; }
    // Older WebView2 runtimes ignore app-region; drag through the host instead.
    if (!nativeDrag && event.target.closest("[data-drag]") && !event.target.closest(INTERACTIVE)) {
      event.preventDefault();
      if (event.detail === 2) postWindow("maximize"); else postWindow("drag");
    }
  });
  document.addEventListener("contextmenu", (event) => {
    if (!nativeDrag && event.target.closest("[data-drag]") && !event.target.closest(INTERACTIVE)) { event.preventDefault(); postWindow("menu"); }
  });
  postWindow("hello");
}

// --------------------------------------------------------------- menus
async function chooseTerm(term) {
  const s = S.getState();
  if (describeRelation(S.currentTerm(s), term) === "same" && !(await confirmDialog({ title: `Plan for ${termLabel(term)}?`, message: "You're taking this term now.", confirmLabel: "Plan anyway" }))) return;
  if (s.auto.armed && !(await confirmDialog({ title: "Switch term?", message: `Auto-enlist keeps running for ${termLabel(S.targetTerm(s))}.`, confirmLabel: "Switch" }))) return;
  S.switchTerm(String(term.id));
}

function termMenu(anchor) {
  if (!anchor) return;
  const s = S.getState();
  const current = S.currentTerm(s);
  const terms = sortTerms(s.terms?.available || []).filter((t) => describeRelation(current, t) !== "earlier");
  openMenu(anchor, [
    { heading: "Planning for" },
    ...terms.map((t) => ({ label: termLabel(t), current: String(t.id) === String(s.termId), meta: describeRelation(current, t) === "same" ? "Now" : s.terms?.target && String(s.terms.target.id) === String(t.id) ? "Next" : "", run: () => chooseTerm(t) })),
    "sep",
    { label: "Re-check terms", icon: "refresh", run: () => S.loadTerms(true) }
  ], { width: 260 });
}

function accountMenu(anchor) {
  const s = S.getState();
  const profiles = s.session.profiles || [];
  openMenu(anchor, [
    { heading: "Accounts on this PC" },
    ...profiles.map((p) => ({ label: p.name || p.id, current: p.profileKey === s.session.account?.profileKey, meta: p.id, run: () => p.profileKey !== s.session.account?.profileKey && S.selectAccount(p.profileKey) })),
    { label: "Add account", icon: "userPlus", run: () => S.addAccount() },
    "sep",
    { label: "Open Archers Hub", icon: "external", run: () => api.openPortal("dashboard") },
    { label: "Sign out", icon: "logout", run: async () => { if (await confirmDialog({ title: "Sign out of Archers Hub?", message: "Your plans stay on this PC. Auto-enlist for this account stops until you sign in again.", confirmLabel: "Sign out" })) S.signOut(); } }
  ], { width: 250 });
}

// ------------------------------------------------------------- palette
let paletteOpen = false;
function openPalette() {
  const s = S.getState();
  if (paletteOpen || s.phase !== "ready") return;
  paletteOpen = true;
  const scrim = document.createElement("div");
  scrim.className = "scrim palette-scrim";
  scrim.innerHTML = String(html`<div class="palette" role="dialog" aria-modal="true" aria-label="Search"><div class="search-input">${icon("search")}<input class="input" id="palette-q" placeholder="Search courses and commands" autocomplete="off" spellcheck="false" role="combobox" aria-controls="palette-list" aria-expanded="true" /></div><div class="palette-list" id="palette-list" role="listbox"></div></div>`);
  document.body.append(scrim);
  const input = $("#palette-q", scrim);
  const list = $("#palette-list", scrim);
  let rows = [];
  let active = 0;
  const commands = [
    { label: "Find classes", hint: "Plan", run: () => { S.navigate("plan"); setTimeout(() => mounted.instance?.openFinder?.(), 50); } },
    { label: "Auto-arrange", hint: "Plan", run: () => { S.navigate("plan"); setTimeout(openGenerator, 50); } },
    { label: "Auto-enlist", hint: "Enlist", run: () => S.navigate("enlist") },
    { label: "Ask ArcherBot", hint: "Assistant", run: () => S.navigate("bot") },
    { label: "Import a plan", hint: "Plan", run: () => { S.navigate("plan"); setTimeout(() => openImport(), 50); } },
    { label: "Check for updates", hint: "App", run: async () => { const u = await S.checkForUpdate(); if (u && !u.available) toast({ title: "ArcherPlan is up to date", tone: "success", timeout: 2500 }); } },
    { label: "Refresh classes", hint: "Courses", run: () => S.startIndex(S.getState().termId, { force: true }) },
    { label: "Open Archers Hub", hint: "Web", run: () => api.openPortal("dashboard") },
    ...ORDER.map((name) => ({ label: VIEWS[name].label, hint: "Go to", run: () => S.navigate(name) }))
  ];
  const draw = () => {
    const q = input.value.trim();
    const state = S.getState();
    const courseRows = q ? search(state.catalog.index, q, { limit: 8, filters: { curriculum: S.remaining(state) } }).courses.map((r) => ({ kind: "course", r })) : [];
    const cmdRows = commands.filter((c) => !q || c.label.toLowerCase().includes(q.toLowerCase())).slice(0, q ? 4 : 10).map((c) => ({ kind: "cmd", c }));
    rows = [...courseRows, ...cmdRows];
    active = Math.min(active, Math.max(0, rows.length - 1));
    const planned = new Set((S.activePlan(state)?.items || []).map((i) => i.courseCreationId));
    list.innerHTML = rows.length ? rows.map((row, i) => row.kind === "course"
      ? String(html`<button class="palette-row" role="option" aria-selected="${i === active}" data-i="${i}"><span class="code">${row.r.course.code}</span><span class="name">${row.r.course.name}</span><span class="faint num">${planned.has(String(row.r.course.courseCreationId)) ? "In plan" : row.r.offerings.length}</span></button>`)
      : String(html`<button class="palette-row" role="option" aria-selected="${i === active}" data-i="${i}"><span class="faint">${row.c.hint}</span><span>${row.c.label}</span><span></span></button>`)).join("")
      : String(html`<div class="empty compact"><p>No matches</p></div>`);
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
  if (event.altKey && /^[1-8]$/.test(event.key)) { event.preventDefault(); S.navigate(ORDER[Number(event.key) - 1]); return; }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f" && s.view === "plan") { event.preventDefault(); mounted.instance?.focusAdd?.(); return; }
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
    const dayLabel = el.querySelector(".unit small");
    if (values.length === 4 && dayLabel) dayLabel.textContent = c.days === 1 ? "day" : "days";
    values.forEach((b, i) => { if (b.textContent !== parts[i]) b.textContent = parts[i]; });
  }
}
setInterval(tick, 1000);

matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", () => S.applyAppearance(S.getState().settings));
S.subscribe(render);
render(S.getState());
S.start().catch((error) => { console.error(error); S.setState({ phase: "error", phaseError: String(error?.message || error) }); });
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") S.storage.flush(); });
