// Planner: courses list, week calendar with live ghost preview, section picker.
import { html, raw, icon, patch, delegate, $, $$, openMenu, openDialog, confirmDialog, toast, plural } from "../ui/dom.mjs";
import * as S from "../app/store.mjs";
import { DAYS, layoutDay, calendarRange, conflictsWith, meetingsOf, totalUnits, campusDays } from "../core/schedule.mjs";
import { toMinutes, formatManila } from "../core/time.mjs";
import { search } from "../core/search.mjs";
import { activeCount } from "../app/filters.mjs";
import { openFinder, finderState } from "./finder.mjs";
import { ratingChip } from "./rating.mjs";
import { shareMenu } from "./share.mjs";
import { termLabel } from "../core/terms.mjs";
import { addCourse, addItem, removeItem, swapSection, unplace, toggleBackup, moveBackup } from "../core/plan.mjs";
import { fmtTime, fmtRange, fmtBlockRange, fmtMeetings, profName, roomText, slotsState, colorVars } from "./format.mjs";
import { openGenerator } from "./generator.mjs";

const BASE_HOUR = 52;
const local = { modality: "all", openOnly: false, fitsOnly: false, panel: "", scope: "curriculum" };

export function mountPlan(root, head) {
  root.innerHTML = String(html`<div class="plan">
    <div class="plan-body">
      <section class="pane courses-pane" id="courses-pane" aria-label="Courses in this plan">
        <div class="pane-head"><h2>Courses</h2><span class="faint num" id="course-count"></span></div>
        <div class="course-add">
          <div class="search-row"><div class="search-input grow">${icon("search")}<input class="input" id="course-add-input" placeholder="Add a course" autocomplete="off" spellcheck="false" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="course-add-list" /></div><button class="btn ghost sm icon-only filter-btn" data-action="find" id="find-btn" aria-label="Find classes" title="Find classes by type, professor, days, time…">${icon("sliders", "sm")}</button></div>
          <div id="catalog-status"></div>
        </div>
        <div class="pane-body" id="course-list" role="listbox" aria-label="Planned courses"></div>
        <div class="plan-summary" id="plan-summary"></div>
      </section>
      <section class="pane calendar" aria-label="Weekly calendar">
        <div class="cal-scroll" id="cal-scroll"></div>
      </section>
      <section class="pane sections-pane" id="sections-pane" aria-label="Sections"></section>
    </div>
  </div>`);

  const input = $("#course-add-input", root);
  const typeahead = createTypeahead(input);
  let hoverId = "";

  const handlers = {
    "select-course": (e, el) => { S.setState({ selectedCourseId: el.dataset.id }); local.panel = window.matchMedia("(max-width: 1180px)").matches ? "sections" : local.panel; },
    "remove-course": async (e, el) => {
      e.stopPropagation();
      const pv = S.planView();
      const item = pv.plan.items.find((i) => i.courseCreationId === el.dataset.id);
      S.mutatePlan((p) => removeItem(p, el.dataset.id));
      if (S.getState().selectedCourseId === el.dataset.id) S.setState({ selectedCourseId: pv.plan.items.find((i) => i.courseCreationId !== el.dataset.id)?.courseCreationId || "" });
      toast({ title: `Removed ${item?.code || "course"}`, action: { label: "Undo", run: S.undo } });
    },
    "add-code": (e, el) => addByCode(el.dataset.code),
    "copy-from": (e, el) => { const src = S.otherTermPlans().find((x) => String(x.termId) === el.dataset.term); if (src) { S.copyCoursesFrom(src.plan); toast({ title: `Copied ${plural(src.count, "course")}`, tone: "success" }); } },
    "select-plan": (e, el) => S.selectPlan(el.dataset.id),
    "add-plan": () => S.addPlan(),
    "plan-menu": (e, el) => planMenu(el),
    share: (e, el) => shareMenu(el),
    "undo": () => S.undo(),
    "redo": () => S.redo(),
    "generate": () => openGenerator(),
    "toggle-sections": () => { local.panel = local.panel === "sections" ? "" : "sections"; update(S.getState()); },
    "toggle-courses": () => { local.panel = local.panel === "courses" ? "" : "courses"; update(S.getState()); },
    "close-panel": () => { local.panel = ""; update(S.getState()); },
    "place": (e, el) => place(el.dataset.oid),
    "toggle-backup": (e, el) => { e.stopPropagation(); backup(el.dataset.oid); },
    "backup-up": (e, el) => { const s = S.getState(); S.mutatePlan((p) => moveBackup(p, s.selectedCourseId, Number(el.dataset.i), Number(el.dataset.i) - 1)); },
    "backup-down": (e, el) => { const s = S.getState(); S.mutatePlan((p) => moveBackup(p, s.selectedCourseId, Number(el.dataset.i), Number(el.dataset.i) + 1)); },
    "backup-remove": (e, el) => { const s = S.getState(); S.mutatePlan((p) => toggleBackup(p, s.selectedCourseId, { sectionCreationId: el.dataset.sid })); },
    "filter-modality": (e, el) => { local.modality = el.dataset.value; update(S.getState()); },
    "filter-open": () => { local.openOnly = !local.openOnly; update(S.getState()); },
    "filter-fits": () => { local.fitsOnly = !local.fitsOnly; update(S.getState()); },
    "refresh-course": async (e, el) => { el.disabled = true; el.innerHTML = '<span class="spinner"></span>'; const res = await S.refreshCourse(S.getState().selectedCourseId); if (res) toast({ title: "Slots updated", tone: "success", timeout: 2000 }); el.disabled = false; el.__html = null; update(S.getState()); },
    "watch-course": () => { const s = S.getState(); const info = S.courseInfo(s.selectedCourseId) || S.planView().plan.items.find((i) => i.courseCreationId === s.selectedCourseId); if (!info) return; S.addWatch({ id: `course:${info.courseCreationId}`, kind: "course", code: info.code, courseCreationId: String(info.courseCreationId), label: info.code }); toast({ title: `Watching ${info.code}`, tone: "success", timeout: 2500 }); },
    "course-menu": (e, el) => courseMenu(el),
    "go-enlist": () => S.navigate("enlist"),
    "open-portal": () => import("../bridge.mjs").then(({ api }) => api.openPortal("enlistment")),
    "retry-index": () => S.startIndex(S.getState().termId, { force: true }),
    "find": () => openFinder({ query: input.value.trim() || finderState().query })
  };
  const offClick = delegate(root, "click", handlers);
  const offHead = delegate(head, "click", handlers);

  // Ghost preview: hovering or focusing a section draws it on the calendar.
  const showGhost = (oid) => { if (oid === hoverId) return; hoverId = oid; renderGhost(root, oid); };
  const onOver = (event) => { const row = event.target.closest?.("[data-oid].section-row"); if (row) showGhost(row.dataset.oid); };
  const onLeave = () => showGhost("");
  const sectionsPane = $("#sections-pane", root);
  sectionsPane.addEventListener("mouseover", onOver);
  sectionsPane.addEventListener("focusin", onOver);
  sectionsPane.addEventListener("mouseleave", onLeave);
  sectionsPane.addEventListener("focusout", (event) => { if (!sectionsPane.contains(event.relatedTarget)) onLeave(); });
  sectionsPane.addEventListener("keydown", (event) => {
    const row = event.target.closest?.(".section-row");
    if (!row) return;
    if (event.key === "Enter" || event.key === " ") { event.preventDefault(); place(row.dataset.oid); }
    else if (event.key.toLowerCase() === "b") { event.preventDefault(); backup(row.dataset.oid); }
    else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const rows = $$(".section-row", sectionsPane);
      const next = rows[rows.indexOf(row) + (event.key === "ArrowDown" ? 1 : -1)];
      next?.focus();
    }
  });
  $("#course-list", root).addEventListener("keydown", (event) => {
    const row = event.target.closest?.(".course-row");
    if (!row) return;
    if (event.key === "Enter" || event.key === " ") { event.preventDefault(); S.setState({ selectedCourseId: row.dataset.id }); }
    if (event.key === "Delete") { event.preventDefault(); row.querySelector('[data-action="remove-course"]')?.click(); }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); const rows = $$(".course-row", root); rows[rows.indexOf(row) + (event.key === "ArrowDown" ? 1 : -1)]?.focus(); }
  });

  let scrolledFor = "";
  function update(s) {
    const pv = S.planView(s);
    if (!pv) return;
    patch($("#course-count", root), pv.plan.items.length ? String(pv.plan.items.length) : "");
    patch($("#catalog-status", root), renderCatalogStatus(s));
    patch($("#course-list", root), renderCourseList(s, pv));
    patch($("#plan-summary", root), renderSummary(s, pv));
    patch(head, renderToolbar(s, pv));
    const filters = activeCount(finderState().filters);
    $("#find-btn", root).classList.toggle("on", filters > 0);
    const scroll = $("#cal-scroll", root);
    if (patch(scroll, renderCalendar(s, pv, scroll.clientHeight))) { hoverId = ""; }
    patch(sectionsPane, renderSections(s, pv));
    sectionsPane.classList.toggle("open", local.panel === "sections");
    $("#courses-pane", root).classList.toggle("open", local.panel === "courses");
    // First render of a term: scroll the calendar to the first class.
    const key = `${s.termId}:${pv.plan.id}`;
    if (scrolledFor !== key && (pv.offerings.length || pv.saved.length)) {
      scrolledFor = key;
      const tops = $$(".block", scroll).map((b) => b.offsetTop);
      if (tops.length) scroll.scrollTop = Math.max(0, Math.min(...tops) - 48);
    }
  }

  const resize = new ResizeObserver(() => update(S.getState()));
  resize.observe($("#cal-scroll", root));
  return { update, unmount() { offClick(); offHead(); typeahead.destroy(); resize.disconnect(); }, focusAdd: () => input.focus(), openFinder: () => openFinder() };
}

// ---------------------------------------------------------------- actions
export function addByCode(code, { select = true } = {}) {
  const course = S.findCourseByCode(code);
  if (!course) { toast({ title: `${code} isn't offered this term`, tone: "warn" }); return; }
  addCourseToPlan(course, { select });
}

export function addCourseToPlan(course, { select = true } = {}) {
  const id = String(course.courseCreationId);
  const pv = S.planView();
  if (pv?.plan.items.some((i) => i.courseCreationId === id)) { if (select) S.setState({ selectedCourseId: id }); return; }
  const offerings = S.offeringsFor(id);
  S.mutatePlan((p) => (offerings.length === 1 ? addItem(addCourse(p, course), offerings[0]) : addCourse(p, course)));
  if (offerings.length === 1) S.setState({ settleId: offerings[0].id });
  if (select) S.setState({ selectedCourseId: id });
  setTimeout(() => S.setState({ settleId: "" }), 600);
}

/** Put a specific section in the plan (adds the course when needed). */
export function placeOffering(offering) {
  const pv = S.planView();
  if (!pv || pv.isSaved(offering)) return;
  const item = pv.plan.items.find((i) => i.courseCreationId === String(offering.courseCreationId));
  if (item?.sectionCreationId === String(offering.sectionCreationId)) return;
  S.mutatePlan((p) => (item ? swapSection(p, offering.courseCreationId, offering) : addItem(p, offering)));
  S.setState({ selectedCourseId: String(offering.courseCreationId), settleId: offering.id });
  setTimeout(() => { if (S.getState().settleId === offering.id) S.setState({ settleId: "" }); }, 600);
}

function place(oid) {
  const s = S.getState();
  const offering = s.catalog.byId.get(oid);
  if (!offering) return;
  const pv = S.planView(s);
  if (pv.isSaved(offering)) { toast({ title: `${offering.code} is already saved`, tone: "info" }); return; }
  const item = pv.plan.items.find((i) => i.courseCreationId === String(offering.courseCreationId));
  if (item && item.sectionCreationId === String(offering.sectionCreationId)) { S.mutatePlan((p) => unplace(p, offering.courseCreationId)); return; }
  S.mutatePlan((p) => (item ? swapSection(p, offering.courseCreationId, offering) : addItem(p, offering)));
  S.setState({ settleId: offering.id });
  setTimeout(() => { if (S.getState().settleId === offering.id) S.setState({ settleId: "" }); }, 600);
  const clash = conflictsWith(offering, [...pv.offerings, ...pv.saved]);
  if (clash.length) {
    const other = s.catalog.byId.get(clash[0].a === offering.id ? clash[0].b : clash[0].a) || pv.saved.find((o) => o.id === clash[0].a || o.id === clash[0].b);
    toast({ title: `Overlaps ${other ? `${other.code} ${other.section}` : "another class"}`, tone: "warn" });
  }
}

function backup(oid) {
  const s = S.getState();
  const offering = s.catalog.byId.get(oid);
  if (!offering) return;
  const item = S.planView(s).plan.items.find((i) => i.courseCreationId === String(offering.courseCreationId));
  if (!item?.sectionCreationId) { toast({ title: "Choose a main section first", tone: "info" }); return; }
  if (item.sectionCreationId === String(offering.sectionCreationId)) return;
  if (!(item.backups || []).some((b) => b.sectionCreationId === String(offering.sectionCreationId)) && (item.backups || []).length >= 5) { toast({ title: "Five backups is the limit", tone: "info" }); return; }
  S.mutatePlan((p) => toggleBackup(p, item.courseCreationId, offering));
}

function planMenu(anchor) {
  const s = S.getState();
  const ts = s.termState;
  const plan = S.activePlan(s);
  const others = S.otherTermPlans();
  const items = [
    { label: "Rename", icon: "pencil", run: () => renamePlanDialog(plan) },
    { label: "Duplicate", icon: "copy", run: () => S.addPlan(plan) },
    ts.enlistPlanId === plan.id ? { label: "Used for auto-enlist", icon: "star", disabled: true } : { label: "Use this plan for auto-enlist", icon: "star", run: () => { S.setEnlistPlan(plan.id); toast({ title: `${plan.name} will be enlisted`, tone: "success", timeout: 2500 }); } },
    ...(others.length ? ["sep", { heading: "Copy courses from" }, ...others.map((o) => ({ label: `${termLabel(o.term) !== "No term selected" && o.term ? termLabel(o.term) : `Term ${o.termId}`}`, meta: plural(o.count, "course"), run: () => { S.copyCoursesFrom(o.plan); toast({ title: `Copied ${plural(o.count, "course")}`, tone: "success" }); } }))] : []),
    "sep",
    { label: "Delete plan", icon: "trash", danger: true, run: async () => { if (await confirmDialog({ title: `Delete ${plan.name}?`, message: plan.items.length ? `It has ${plural(plan.items.length, "course")}. You can undo right after.` : "It's empty.", confirmLabel: "Delete", danger: true })) S.deletePlan(plan.id); } }
  ];
  openMenu(anchor, items, { align: "end" });
}

function renamePlanDialog(plan) {
  openDialog({
    title: "Rename plan",
    body: html`<label class="field"><span>Name</span><input class="input" id="plan-name" maxlength="40" value="${plan.name}" /></label>`,
    footer: html`<button class="btn" data-close>Cancel</button><button class="btn primary" data-ok>Save</button>`,
    initialFocus: "#plan-name",
    setup: (root, close) => {
      const field = root.querySelector("#plan-name");
      field.select();
      const save = () => { S.renamePlan(plan.id, field.value); close(true); };
      root.querySelector("[data-ok]").onclick = save;
      field.addEventListener("keydown", (e) => { if (e.key === "Enter") save(); });
    }
  });
}

function courseMenu(anchor) {
  const s = S.getState();
  const pv = S.planView(s);
  const item = pv.plan.items.find((i) => i.courseCreationId === s.selectedCourseId);
  if (!item) return;
  openMenu(anchor, [
    ...(item.sectionCreationId ? [{ label: "Clear chosen section", icon: "x", run: () => S.mutatePlan((p) => unplace(p, item.courseCreationId)) }] : []),
    { label: "Watch for open slots", icon: "bell", run: () => $('[data-action="watch-course"]')?.click() },
    "sep",
    { label: `Remove ${item.code} from plan`, icon: "trash", danger: true, run: () => { S.mutatePlan((p) => removeItem(p, item.courseCreationId)); S.setState({ selectedCourseId: "" }); toast({ title: `Removed ${item.code}`, action: { label: "Undo", run: S.undo } }); } }
  ], { align: "end" });
}

// --------------------------------------------------------------- renderers
function renderCatalogStatus(s) {
  const c = s.catalog;
  if (c.progress?.running) {
    const pct = c.progress.total ? Math.round((c.progress.done / c.progress.total) * 100) : 0;
    return html`<div style="display:flex;flex-direction:column;gap:6px;padding-top:10px"><div class="faint" style="display:flex;gap:8px;align-items:center;font-size:12px"><span class="spinner"></span><span>${c.byId.size ? "Updating classes" : "Loading next term's classes"}${c.progress.total ? html` · <span class="num">${c.progress.done.toLocaleString()} / ${c.progress.total.toLocaleString()}</span>` : "…"}</span></div><div class="progress"><i style="transform:scaleX(${pct / 100})"></i></div></div>`;
  }
  if (c.error && !c.byId.size) return html`<div class="notice warn" style="margin-top:10px">${icon("warn")}<div style="display:flex;flex-direction:column;gap:6px"><span>${c.error}</span><button class="btn sm" data-action="retry-index" style="align-self:flex-start">Try again</button></div></div>`;
  return "";
}

function renderCourseList(s, pv) {
  const items = pv.plan.items;
  const savedOnly = pv.saved.filter((o) => !items.some((i) => i.courseCreationId === String(o.courseCreationId) || String(i.code).toUpperCase() === String(o.code).toUpperCase()));
  const parts = [];
  if (!items.length && !savedOnly.length) parts.push(renderCoursesEmpty(s));
  const rows = items.map((item) => {
    const id = item.courseCreationId;
    const offering = pv.offeringByCourse.get(id);
    const saved = pv.isSaved(item);
    const count = S.offeringsFor(id, s).length;
    const color = pv.colors.get(id);
    let subtitle;
    if (saved) subtitle = "Saved in Archers Hub";
    else if (offering) subtitle = `${offering.section} · ${profName(offering.professor)}`;
    else if (item.sectionCreationId && s.catalog.complete) subtitle = `${item.section} no longer offered`;
    else if (count) subtitle = plural(count, "section");
    else if (s.catalog.complete || (s.catalog.loaded && !s.catalog.progress)) subtitle = "Not offered next term";
    else subtitle = "Loading…";
    const conflict = offering && pv.conflictIds.has(offering.id);
    const full = offering && Number(offering.capacity) > 0 && !(offering.slots > 0);
    const backups = item.backups?.length || 0;
    return html`<div class="course-row ${saved ? "saved" : ""}" role="option" tabindex="0" aria-selected="${s.selectedCourseId === id}" data-action="select-course" data-id="${id}" style="${raw(colorVars(color))}">
      <span class="swatch"></span>
      <span class="title"><strong>${item.code}</strong><span style="${!offering && !saved && count ? "color:var(--accent-text)" : ""}">${subtitle}</span></span>
      <span class="state">${conflict ? html`<span class="badge danger">Conflict</span>` : ""}${full && !conflict ? html`<span class="badge warn">Full</span>` : ""}${backups ? html`<span class="badge" title="${plural(backups, "backup section")}">${icon("layers", "sm")}${backups}</span>` : ""}<button class="btn ghost sm icon-only remove" data-action="remove-course" data-id="${id}" aria-label="Remove ${item.code}">${icon("x", "sm")}</button></span>
    </div>`;
  });
  parts.push(html`<div class="course-list">${rows}</div>`);
  if (savedOnly.length) {
    parts.push(html`<div class="section-group-label">Saved in Archers Hub</div><div class="course-list">${savedOnly.map((o) => html`<div class="course-row saved" role="option" tabindex="0" aria-selected="${s.selectedCourseId === String(o.courseCreationId)}" data-action="select-course" data-id="${o.courseCreationId}"><span class="swatch"></span><span class="title"><strong>${o.code}</strong><span>${o.section}</span></span><span class="state">${icon("lock", "sm")}</span></div>`)}</div>`);
  }
  return html`${parts}`;
}

function renderCoursesEmpty(s) {
  const suggestions = eligibleSuggestions(s);
  const others = S.otherTermPlans();
  return html`<div class="empty" style="padding:20px 16px 8px;align-items:flex-start;text-align:left">
    <h3>Add your courses</h3>
    ${suggestions.length ? html`<p class="faint">From your curriculum</p>` : ""}
    ${suggestions.length ? html`<div class="suggestions" style="padding:0">${suggestions.map((c) => html`<button class="chip" data-action="add-code" data-code="${c.code}">${icon("plus")}${c.code}</button>`)}</div>` : ""}
    ${others.length ? html`<div style="display:flex;flex-direction:column;gap:6px;width:100%">${others.slice(0, 2).map((o) => html`<button class="btn sm" data-action="copy-from" data-term="${o.termId}">${icon("copy", "sm")} Copy ${plural(o.count, "course")} from ${o.term ? termLabel(o.term, { short: true }) : "another term"}</button>`)}</div>` : ""}
  </div>`;
}

function eligibleSuggestions(s) {
  const data = s.curriculum.data;
  if (!data?.courses || !s.catalog.courses.size) return [];
  const planned = new Set((S.activePlan(s)?.items || []).map((i) => String(i.code).toUpperCase()));
  return data.courses.filter((c) => c.eligible && (c.status === "not-taken" || c.status === "failed") && !planned.has(String(c.code).toUpperCase()) && S.findCourseByCode(c.code, s)).slice(0, 8);
}

function renderSummary(s, pv) {
  const placed = [...pv.offerings, ...pv.saved];
  if (!pv.plan.items.length && !pv.saved.length) return "";
  const units = pv.validation.units;
  const days = campusDays(placed).length;
  const conflicts = pv.validation.conflicts.length;
  const max = Number(s.settings.maxUnits) || 0;
  return html`<span class="${pv.validation.overCap ? "bad" : ""}"><strong>${units}</strong>${max ? html`<span class="faint">/${max}</span>` : ""} units</span><span><strong>${days}</strong> on campus</span>${conflicts ? html`<span class="bad"><strong>${conflicts}</strong> ${conflicts === 1 ? "conflict" : "conflicts"}</span>` : ""}`;
}

function renderToolbar(s, pv) {
  const ts = s.termState;
  return html`<button class="btn ghost sm only-narrow courses-toggle" data-action="toggle-courses">${icon("book", "sm")} Courses</button>
    <div class="plan-tabs segmented" role="tablist" aria-label="Plans">${ts.plans.map((p) => html`<button class="plan-tab" role="tab" aria-pressed="${p.id === ts.activePlanId}" aria-selected="${p.id === ts.activePlanId}" data-action="select-plan" data-id="${p.id}" title="${p.id === ts.enlistPlanId ? "This plan is used for auto-enlist" : ""}">${p.id === ts.enlistPlanId ? icon("star", "star") : ""}${p.name}</button>`)}</div><button class="btn ghost sm icon-only" data-action="add-plan" aria-label="New plan" title="New plan">${icon("plus", "sm")}</button>
    <span class="spacer"></span>
    <button class="btn ghost sm icon-only" data-action="undo" aria-label="Undo" title="Undo (Ctrl+Z)" ${s.canUndo ? "" : raw("disabled")}>${icon("undo", "sm")}</button>
    <button class="btn ghost sm icon-only" data-action="redo" aria-label="Redo" title="Redo (Ctrl+Y)" ${s.canRedo ? "" : raw("disabled")}>${icon("redo", "sm")}</button>
    <button class="btn ghost sm icon-only" data-action="plan-menu" aria-label="Plan options" title="Plan options">${icon("more", "sm")}</button>
    <button class="btn ghost sm" data-action="share" aria-haspopup="menu" title="Share this plan">${icon("send", "sm")} Share</button>
    <button class="btn sm" data-action="generate" ${pv.plan.items.length ? "" : raw("disabled")} title="Find conflict-free combinations">${icon("shuffle", "sm")} Auto-arrange</button>
    <button class="btn ghost sm only-narrow sections-toggle" data-action="toggle-sections">${icon("panel", "sm")} Sections</button>`;
}

function calendarDays(offerings, s) {
  const hasSun = offerings.some((o) => meetingsOf(o).some((m) => m.day === "Sun"));
  return DAYS.filter((d) => d !== "Sun" || hasSun || !s.settings.hideSunday);
}

function renderCalendar(s, pv, available = 0) {
  const selected = S.offeringsFor(s.selectedCourseId, s);
  const placed = [...pv.saved.map((o) => ({ o, saved: true })), ...pv.offerings.map((o) => ({ o, saved: false }))];
  const all = placed.map((p) => p.o);
  const days = calendarDays([...all, ...selected], s);
  const range = calendarRange([...all, ...selected]);
  const hours = (range.endMinutes - range.startMinutes) / 60;
  // Fit the whole day range in the visible height when there's room; scroll otherwise.
  const HOUR = available > 200 ? Math.max(36, Math.min(64, Math.floor((available - 38) / hours))) : BASE_HOUR;
  const height = hours * HOUR;
  const top = (minutes) => ((minutes - range.startMinutes) / 60) * HOUR;
  const times = [];
  for (let m = range.startMinutes; m <= range.endMinutes; m += 60) times.push(html`<span class="cal-time" style="top:${top(m)}px">${m === range.startMinutes ? "" : fmtTime(m, true)}</span>`);
  const lines = [];
  for (let m = range.startMinutes + 60; m < range.endMinutes; m += 60) lines.push(html`<i class="hour-line" style="top:${top(m)}px"></i>`);
  const cols = days.map((day) => {
    const blocks = [];
    for (const { o, saved } of placed) for (const m of meetingsOf(o)) if (m.day === day) blocks.push({ id: `${o.id}|${m.start}`, o, m, saved, startMinutes: toMinutes(m.start), endMinutes: toMinutes(m.end) });
    const laid = layoutDay(blocks);
    const markup = laid.map((b) => {
      const color = b.saved ? null : pv.colors.get(String(b.o.courseCreationId));
      const h = ((b.endMinutes - b.startMinutes) / 60) * HOUR - 2;
      const cls = ["block", b.saved && "saved", b.m.online && "online", !b.saved && pv.conflictIds.has(b.o.id) && "conflict", String(b.o.courseCreationId) === s.selectedCourseId && "focused", s.settleId === b.o.id && "settle"].filter(Boolean).join(" ");
      return html`<button class="${cls}" style="${raw(colorVars(color))}--col:${b.column};--cols:${b.columns};--top:${top(b.startMinutes) + 1}px;--h:${h}px" data-action="select-course" data-id="${b.o.courseCreationId}" data-oid="${b.o.id}" title="${b.o.code} ${b.o.section} · ${fmtRange(b.m.start, b.m.end)} · ${b.m.online ? "Online" : b.m.room || ""} · ${profName(b.o.professor)}">
        <span class="b-code">${b.saved ? icon("lock", "b-lock") : ""}${b.o.code} <em>${b.o.section}</em></span>
        <span class="b-meta">${fmtBlockRange(b.m.start, b.m.end)}</span>
        ${h > 50 ? html`<span class="b-meta">${b.m.online ? "Online" : b.m.room || ""}</span>` : ""}
        ${h > 68 ? html`<span class="b-meta">${profName(b.o.professor)}</span>` : ""}
      </button>`;
    });
    return html`<div class="cal-day" data-day="${day}" style="height:${height}px">${lines}${markup}<div class="ghost-layer" data-day="${day}"></div></div>`;
  });
  const heads = days.map((day) => {
    return html`<div class="cal-dayhead">${day}</div>`;
  });
  const empty = !placed.length ? html`<div class="cal-empty"><div class="empty"><h3>Your week</h3><p>${pv.plan.items.length ? "Choose a course, then a section." : "Add a course to begin."}</p></div></div>` : "";
  return html`<div class="cal-grid" style="--days:${days.length};--hour:${HOUR}px" data-start="${range.startMinutes}" data-hour="${HOUR}">
    <div class="cal-dayhead corner"></div>${heads}
    <div class="cal-times" style="height:${height}px">${times}</div>${cols}
    ${empty}
  </div>`;
}

function renderGhost(root, oid) {
  $$(".ghost-layer", root).forEach((layer) => { layer.innerHTML = ""; });
  $$(".block.dim", root).forEach((b) => b.classList.remove("dim"));
  if (!oid) return;
  const s = S.getState();
  const offering = s.catalog.byId.get(oid);
  const grid = $(".cal-grid", root);
  if (!offering || !grid) return;
  const pv = S.planView(s);
  const start = Number(grid.dataset.start);
  const HOUR = Number(grid.dataset.hour) || BASE_HOUR;
  const others = [...pv.offerings, ...pv.saved].filter((o) => String(o.courseCreationId) !== String(offering.courseCreationId));
  const clash = conflictsWith(offering, others).length > 0;
  const color = pv.colors.get(String(offering.courseCreationId)) ?? 0;
  $$(`.block[data-id="${CSS.escape(String(offering.courseCreationId))}"]`, root).forEach((b) => { if (b.dataset.oid !== oid) b.classList.add("dim"); });
  for (const m of meetingsOf(offering)) {
    const layer = $(`.ghost-layer[data-day="${m.day}"]`, root);
    if (!layer) continue;
    const top = ((toMinutes(m.start) - start) / 60) * HOUR + 1;
    const h = ((toMinutes(m.end) - toMinutes(m.start)) / 60) * HOUR - 2;
    layer.insertAdjacentHTML("beforeend", String(html`<div class="block ghost ${clash ? "conflict" : ""} ${m.online ? "online" : ""}" style="${raw(colorVars(color))}--col:0;--cols:1;--top:${top}px;--h:${h}px"><span class="b-code">${offering.code} <em>${offering.section}</em></span><span class="b-meta">${clash ? "Overlaps a class" : fmtBlockRange(m.start, m.end)}</span></div>`));
  }
}

function renderSections(s, pv) {
  const cid = s.selectedCourseId;
  const closeBtn = html`<button class="btn ghost sm icon-only only-narrow sections-toggle" data-action="close-panel" aria-label="Close sections">${icon("x", "sm")}</button>`;
  if (!cid) return html`<div class="pane-head"><h2>Sections</h2>${closeBtn}</div><div class="empty" style="flex:1">${icon("calendar")}<h3>No course selected</h3></div>`;
  const item = pv.plan.items.find((i) => i.courseCreationId === cid);
  const savedOffering = pv.saved.find((o) => String(o.courseCreationId) === cid);
  const info = S.courseInfo(cid, s) || item || savedOffering || { code: "", name: "" };
  const all = S.offeringsFor(cid, s);
  const others = [...pv.offerings, ...pv.saved].filter((o) => String(o.courseCreationId) !== cid);
  let rows = all.map((o) => ({ o, clash: conflictsWith(o, others).length > 0, placed: item?.sectionCreationId === String(o.sectionCreationId) || savedOffering?.id === o.id, backup: (item?.backups || []).findIndex((b) => b.sectionCreationId === String(o.sectionCreationId)) }));
  const totalCount = rows.length;
  // Exact class types: Online = every meeting online, On-site = none online, Hybrid = both.
  if (local.modality === "f2f") rows = rows.filter((r) => r.o.modality === "F2F");
  if (local.modality === "online") rows = rows.filter((r) => r.o.modality === "Online");
  if (local.modality === "hybrid") rows = rows.filter((r) => r.o.modality === "Hybrid");
  if (local.openOnly) rows = rows.filter((r) => r.placed || !(Number(r.o.capacity) > 0) || r.o.slots > 0);
  if (local.fitsOnly) rows = rows.filter((r) => r.placed || !r.clash);
  rows.sort((a, b) => (b.placed - a.placed) || (a.clash - b.clash) || ((b.o.slots > 0) - (a.o.slots > 0)) || String(a.o.section).localeCompare(String(b.o.section), undefined, { numeric: true }));
  const credits = all[0]?.credits;
  const head = html`<div class="sections-head">
    <div class="title-row"><h2>${info.code}</h2>
      <button class="btn ghost sm icon-only" data-action="refresh-course" aria-label="Check live slots" title="Check live slots in Archers Hub">${icon("refresh", "sm")}</button>
      <button class="btn ghost sm icon-only" data-action="watch-course" aria-label="Watch for open slots" title="Alert me when a section opens">${icon("bell", "sm")}</button>
      ${item ? html`<button class="btn ghost sm icon-only" data-action="course-menu" aria-label="Course options">${icon("more", "sm")}</button>` : ""}${closeBtn}</div>
    <div class="subtitle">${[info.name, credits ? `${credits} units` : "", totalCount ? plural(totalCount, "section") : ""].filter(Boolean).join(" · ")}</div>
    <div class="sections-filters">
      <div class="segmented" role="group" aria-label="Class type">${[["all", "All"], ["f2f", "On-site"], ["online", "Online"], ["hybrid", "Hybrid"]].map(([v, l]) => html`<button aria-pressed="${local.modality === v}" data-action="filter-modality" data-value="${v}">${l}</button>`)}</div>
      <button class="chip ${local.openOnly ? "accent" : ""}" aria-pressed="${local.openOnly}" data-action="filter-open" title="Only sections with open slots">Open</button>
      <button class="chip ${local.fitsOnly ? "accent" : ""}" aria-pressed="${local.fitsOnly}" data-action="filter-fits" title="Only sections that fit your week">Fits</button>
    </div>
  </div>`;
  if (savedOffering) {
    return html`${head}<div class="pane-body"><div style="padding:12px 14px"><div class="notice">${icon("lock")}<span>Saved in Archers Hub as ${savedOffering.section}</span></div></div>${sectionRows(rows, item, true)}</div>`;
  }
  if (!all.length) {
    const loading = !s.catalog.complete && (s.catalog.progress?.running || !s.catalog.loaded);
    return html`${head}<div class="empty" style="flex:1">${loading ? html`<span class="spinner"></span><p>Loading sections</p>` : html`<h3>Not offered</h3><button class="btn sm" data-action="watch-course">${icon("bell", "sm")} Watch</button>`}</div>`;
  }
  return html`${head}<div class="pane-body">${rows.length ? sectionRows(rows, item, false) : html`<div class="empty">${icon("filter")}<p>No sections match</p></div>`}${item?.sectionCreationId ? renderBackups(s, item) : ""}</div>`;
}

function sectionRows(rows, item, readOnly) {
  return html`<div class="section-list" role="listbox" aria-label="Sections">${rows.map(({ o, clash, placed, backup }) => {
    const slots = slotsState(o);
    return html`<div class="section-row ${clash && !placed ? "conflict" : ""}" role="option" tabindex="0" aria-current="${placed}" aria-selected="${placed}" data-oid="${o.id}" ${readOnly ? "" : raw(`data-action="place"`)}>
      <div class="top"><span class="sec">${o.section}</span><span class="prof">${profName(o.professor)}</span>${ratingChip(o.professor, o.code)}</div>
      <div class="actions">${placed ? html`<span class="badge accent">${icon("check", "sm")} In plan</span>` : ""}${!readOnly && item?.sectionCreationId && !placed ? html`<button class="btn sm backup-toggle" aria-pressed="${backup >= 0}" data-action="toggle-backup" data-oid="${o.id}" title="Try this if your main section is full (B)">${backup >= 0 ? `Backup ${backup + 1}` : "Backup"}</button>` : ""}</div>
      <div class="when"><span>${fmtMeetings(o)}</span>${roomText(o) && o.modality !== "Online" ? html`<span class="faint">${roomText(o)}</span>` : ""}${o.modality === "Online" ? html`<span class="badge online">Online</span>` : o.modality === "Hybrid" ? html`<span class="badge hybrid">Hybrid</span>` : ""}${clash && !placed ? html`<span class="badge danger">Overlaps</span>` : ""}</div>
      <div class="slots-cell"><span class="slots ${slots.cls}"><span class="bar"><i style="width:${slots.pct}%"></i></span>${slots.text}</span></div>
    </div>`;
  })}</div>`;
}

function renderBackups(s, item) {
  const backups = item.backups || [];
  return html`<div class="backups">
    <h3>Backups <span class="faint" style="font-weight:450">if ${item.section} is full</span></h3>
    ${backups.length ? backups.map((b, i) => {
      const o = s.catalog.byId.get(`${item.courseCreationId}-${b.sectionCreationId}`);
      return html`<div class="backup-item"><span class="order">${i + 1}</span><span class="grow">${b.section}${o ? html` <span class="faint">· ${fmtMeetings(o)}</span>` : ""}</span>
        <button class="btn ghost sm icon-only" data-action="backup-up" data-i="${i}" aria-label="Move up" ${i === 0 ? raw("disabled") : ""}>${icon("arrowUp", "sm")}</button>
        <button class="btn ghost sm icon-only" data-action="backup-down" data-i="${i}" aria-label="Move down" ${i === backups.length - 1 ? raw("disabled") : ""}>${icon("arrowDown", "sm")}</button>
        <button class="btn ghost sm icon-only" data-action="backup-remove" data-sid="${b.sectionCreationId}" aria-label="Remove backup">${icon("x", "sm")}</button></div>`;
    }) : html`<p class="faint">None yet</p>`}
  </div>`;
}

/** "Needs CSARCH1" badge for a course whose prerequisites aren't met yet. */
export function lockBadge(code) {
  const c = S.progress()?.byCode.get(String(code).toUpperCase().replace(/[^A-Z0-9-]/g, ""));
  const needs = (c?.missing || []).map((m) => `${m.code}${m.type === "S" ? " (taken)" : m.type === "C" ? " (with)" : ""}`);
  return html`<span class="badge warn" title="Prerequisite not met: ${needs.join(", ") || "see Progress"}">${icon("lock", "sm")} ${needs.length ? `Needs ${needs[0].replace(/ \(.*\)$/, "")}${needs.length > 1 ? ` +${needs.length - 1}` : ""}` : "Locked"}</span>`;
}

// --------------------------------------------------------------- typeahead
// Defaults to the student's remaining curriculum (not taken yet or failed);
// one click widens it to every course offered.
function createTypeahead(input) {
  let pop = null;
  let results = [];
  let active = 0;
  const close = () => { pop?.remove(); pop = null; input.setAttribute("aria-expanded", "false"); input.removeAttribute("aria-activedescendant"); };
  const choose = (i) => {
    const r = results[i];
    if (!r) return;
    addCourseToPlan(r.course);
    input.value = "";
    render();
  };
  const render = () => {
    const s = S.getState();
    const text = input.value.trim();
    const curriculum = S.remaining(s);
    const scope = curriculum.size ? local.scope : "all";
    const filters = scope === "curriculum" ? { curriculum, curriculumMode: "only" } : { curriculum };
    const res = search(s.catalog.index, text, { limit: text ? 10 : 40, filters });
    results = res.courses;
    const rank = (r) => (r.status === "failed" ? 0 : r.status === "locked" ? 2 : 1);
    results = text ? [...results].sort((a, b) => (rank(a) === 2) - (rank(b) === 2)) : [...results].sort((a, b) => rank(a) - rank(b) || a.course.code.localeCompare(b.course.code)).slice(0, 12);
    if (!pop) {
      pop = document.createElement("div");
      pop.className = "popover typeahead";
      pop.id = "course-add-list";
      document.body.append(pop);
      pop.addEventListener("mousedown", (e) => {
        e.preventDefault();
        const scopeBtn = e.target.closest("[data-scope]");
        if (scopeBtn) { local.scope = scopeBtn.dataset.scope; active = 0; render(); return; }
        if (e.target.closest("[data-find]")) { const q = input.value.trim(); close(); openFinder({ query: q || finderState().query }); return; }
        const row = e.target.closest("[data-i]");
        if (row) choose(Number(row.dataset.i));
      });
    }
    const planned = new Set((S.activePlan(s)?.items || []).map((i) => i.courseCreationId));
    active = Math.min(active, Math.max(0, results.length - 1));
    const loading = !s.catalog.byId.size;
    const headRow = curriculum.size ? html`<div class="ta-head"><div class="segmented" role="group" aria-label="Search in"><button type="button" data-scope="curriculum" aria-pressed="${scope === "curriculum"}">My curriculum</button><button type="button" data-scope="all" aria-pressed="${scope === "all"}">All</button></div><button type="button" class="ta-find" data-find>${icon("sliders", "sm")} Filters</button></div>` : html`<div class="ta-head"><span class="menu-label">Courses</span><button type="button" class="ta-find" data-find>${icon("sliders", "sm")} Filters</button></div>`;
    const rows = results.map((r, i) => {
      const inPlan = planned.has(String(r.course.courseCreationId));
      return html`<div class="menu-item ta-row" role="option" data-i="${i}" aria-selected="${i === active}" id="ta-${i}"><strong class="ta-code">${r.course.code}</strong><span class="ta-name">${r.course.name}</span>${r.status === "failed" ? html`<span class="badge danger" title="You failed this before">Failed</span>` : r.status === "locked" ? lockBadge(r.course.code) : ""}<span class="meta">${inPlan ? "In plan" : plural(r.offerings.length, "section")}</span></div>`;
    });
    const empty = loading ? (s.catalog.progress?.running ? "Still loading the course list…" : "The course list isn't loaded yet.")
      : text ? (scope === "curriculum" ? `Nothing in your curriculum matches "${text}"` : `No course matches "${text}"`)
      : "Everything left in your curriculum is planned";
    pop.innerHTML = String(html`${headRow}<div role="listbox" aria-label="Courses">${rows.length ? rows : html`<div class="ta-empty">${empty}${text && scope === "curriculum" && !loading ? html` <button type="button" class="link" data-scope="all">Search all</button>` : ""}</div>`}</div>`);
    const rect = input.getBoundingClientRect();
    pop.style.left = `${rect.left}px`;
    pop.style.top = `${rect.bottom + 6}px`;
    pop.style.width = `${Math.max(rect.width + 40, 380)}px`;
    input.setAttribute("aria-expanded", "true");
    if (results.length) input.setAttribute("aria-activedescendant", `ta-${active}`); else input.removeAttribute("aria-activedescendant");
    pop.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  };
  const onInput = () => { active = 0; render(); };
  const onFocus = () => { active = 0; render(); };
  const onKey = (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); if (!pop) render(); else { active = Math.min(results.length - 1, active + 1); render(); } }
    else if (e.key === "ArrowUp") { e.preventDefault(); active = Math.max(0, active - 1); render(); }
    else if (e.key === "Enter") { e.preventDefault(); if (pop && results.length) choose(active); else render(); }
    else if (e.key === "Escape") { if (pop) { e.stopPropagation(); close(); } else input.blur(); }
  };
  const onBlur = () => setTimeout(() => { if (document.activeElement !== input) close(); }, 120);
  input.addEventListener("input", onInput);
  input.addEventListener("focus", onFocus);
  input.addEventListener("keydown", onKey);
  input.addEventListener("blur", onBlur);
  return { destroy() { close(); input.removeEventListener("input", onInput); input.removeEventListener("focus", onFocus); input.removeEventListener("keydown", onKey); input.removeEventListener("blur", onBlur); } };
}
