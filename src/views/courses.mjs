// Course catalog browser: instant search over every course and section of the
// target term, with filters and one-click add to plan.
import { html, raw, icon, patch, delegate, $, toast, plural, debounce } from "../ui/dom.mjs";
import * as S from "../app/store.mjs";
import { search, GROUP_LABELS } from "../core/search.mjs";
import { termLabel } from "../core/terms.mjs";
import { relativeTime } from "../core/time.mjs";
import { addCourseToPlan } from "./plan.mjs";
import { addItem } from "../core/plan.mjs";
import { fmtMeetings, profName, roomText, slotsState } from "./format.mjs";

const local = { query: "", group: "", openOnly: false, curriculumOnly: false, expanded: new Set(), limit: 40 };

export function mountCourses(root) {
  root.innerHTML = String(html`<div class="page">
    <div class="page-head" id="courses-head"></div>
    <div style="display:flex;flex-direction:column;gap:10px">
      <div class="search-input">${icon("search")}<input class="input" id="catalog-q" style="height:38px;font-size:14px" placeholder="Search code, name, professor, section…" autocomplete="off" spellcheck="false" value="${local.query}" aria-describedby="catalog-hint" /></div>
      <div class="filters-bar" id="catalog-filters"></div>
      <p class="faint" id="catalog-hint" style="font-size:12px">Tips: <kbd>online</kbd> <kbd>open</kbd> <kbd>mon</kbd> <kbd>tth</kbd> <kbd>after:9</kbd> <kbd>before:3pm</kbd> <kbd>prof:santos</kbd>, or a section like <kbd>ccprog1 s11</kbd>.</p>
    </div>
    <div id="catalog-results"></div>
  </div>`);
  const input = $("#catalog-q", root);
  const rerender = debounce(() => update(S.getState()), 60);
  input.addEventListener("input", () => { local.query = input.value; local.limit = 40; rerender(); });
  input.addEventListener("keydown", (e) => { if (e.key === "Escape") { input.value = ""; local.query = ""; update(S.getState()); } });

  const off = delegate(root, "click", {
    group: (e, el) => { local.group = el.dataset.value; local.limit = 40; update(S.getState()); },
    "open-only": () => { local.openOnly = !local.openOnly; update(S.getState()); },
    "curriculum-only": () => { local.curriculumOnly = !local.curriculumOnly; if (local.curriculumOnly) S.loadCurriculum(); update(S.getState()); },
    expand: (e, el) => { const id = el.dataset.id; local.expanded.has(id) ? local.expanded.delete(id) : local.expanded.add(id); update(S.getState()); },
    add: (e, el) => { e.stopPropagation(); const c = S.courseInfo(el.dataset.id); if (c) { addCourseToPlan(c, { select: true }); toast({ title: `${c.code} added to ${S.activePlan().name}`, action: { label: "Open planner", run: () => S.navigate("plan") }, tone: "success", timeout: 3500 }); } },
    "add-section": (e, el) => {
      const s = S.getState();
      const o = s.catalog.byId.get(el.dataset.oid);
      if (!o) return;
      S.mutatePlan((p) => addItem(p, o));
      S.setState({ selectedCourseId: String(o.courseCreationId) });
      toast({ title: `${o.code} ${o.section} placed in ${S.activePlan().name}`, action: { label: "Open planner", run: () => S.navigate("plan") }, tone: "success", timeout: 3500 });
    },
    watch: (e, el) => { const c = S.courseInfo(el.dataset.id); if (c) { S.addWatch({ id: `course:${c.courseCreationId}`, kind: "course", code: c.code, courseCreationId: String(c.courseCreationId), label: c.code }); toast({ title: `Watching ${c.code}`, tone: "success", timeout: 2500 }); } },
    more: () => { local.limit += 40; update(S.getState()); },
    refresh: () => S.startIndex(S.getState().termId, { force: true })
  });

  function update(s) {
    patch($("#courses-head", root), headMarkup(s));
    patch($("#catalog-filters", root), filtersMarkup(s));
    patch($("#catalog-results", root), resultsMarkup(s));
  }
  return { update, unmount: off, focusSearch: () => input.focus() };
}

function headMarkup(s) {
  const c = s.catalog;
  const status = c.progress?.running ? html`<span class="chip"><span class="spinner"></span> Loading ${c.progress.total ? html`<span class="num">${c.progress.done}/${c.progress.total}</span>` : "…"}</span>`
    : c.indexedAt ? html`<span class="faint" style="font-size:12px">Updated ${relativeTime(c.indexedAt)}</span><button class="btn ghost sm" data-action="refresh">${icon("refresh", "sm")} Refresh</button>` : "";
  return html`<div><h1>Courses</h1><p>Every class offered in ${termLabel(S.targetTerm(s))}: <span class="num">${c.courses.size.toLocaleString()}</span> courses, <span class="num">${c.byId.size.toLocaleString()}</span> sections.</p></div><div class="btn-group">${status}</div>`;
}

function filtersMarkup(s) {
  const groups = [["", "All"], ["ge", "GE"], ["lc", "Lasallian"], ["misc", "PE · NSTP"], ["other", "Major & others"]];
  return html`<div class="segmented" role="group" aria-label="Course group">${groups.map(([v, l]) => html`<button aria-pressed="${local.group === v}" data-action="group" data-value="${v}" title="${v ? GROUP_LABELS[v] : "All courses"}">${l}</button>`)}</div>
    <button class="chip ${local.openOnly ? "accent" : ""}" aria-pressed="${local.openOnly}" data-action="open-only">Open slots only</button>
    <button class="chip ${local.curriculumOnly ? "accent" : ""}" aria-pressed="${local.curriculumOnly}" data-action="curriculum-only">In my curriculum</button>`;
}

function resultsMarkup(s) {
  const c = s.catalog;
  if (!c.byId.size && !c.courses.size) {
    if (c.progress?.running || !c.loaded) return html`<div class="table-wrap">${[0, 1, 2, 3, 4, 5].map(() => html`<div style="display:flex;gap:16px;padding:12px 14px;border-bottom:1px solid var(--line)"><span class="skeleton" style="width:90px;height:14px"></span><span class="skeleton" style="flex:1;height:14px"></span><span class="skeleton" style="width:60px;height:14px"></span></div>`)}</div>`;
    return html`<div class="empty">${icon("book")}<h3>No classes loaded yet</h3><p>${c.error || "ArcherPlan reads the course list from Archers Hub."}</p><button class="btn" data-action="refresh">${icon("refresh", "sm")} Load classes</button></div>`;
  }
  const curriculum = local.curriculumOnly && s.curriculum.data?.courses ? new Set(s.curriculum.data.courses.map((x) => String(x.code).toUpperCase())) : null;
  const result = search(c.index, local.query, { limit: local.limit, filters: { group: local.group, openOnly: local.openOnly, curriculum, curriculumMode: curriculum ? "only" : "" } });
  const planned = new Set((S.activePlan(s)?.items || []).map((i) => i.courseCreationId));
  if (!result.courses.length) return html`<div class="empty">${icon("search")}<h3>Nothing matches</h3><p>${local.query ? `No course or section matches "${local.query}" with these filters.` : "No courses match these filters."}</p></div>`;
  const rows = result.courses.map(({ course, offerings }) => {
    const id = String(course.courseCreationId);
    const open = offerings.filter((o) => o.slots > 0).length;
    const expanded = local.expanded.has(id) || (result.query.section && result.courses.length <= 3);
    const inPlan = planned.has(id);
    return html`<tr class="course-line" data-action="expand" data-id="${id}" style="cursor:pointer" aria-expanded="${expanded}">
      <td style="width:28px;padding-right:0">${icon(expanded ? "chevronDown" : "chevronRight", "sm")}</td>
      <td class="code">${course.code}</td>
      <td class="wrap">${course.name}</td>
      <td class="num">${offerings.length}</td>
      <td class="num" style="${open ? "" : "color:var(--danger)"}">${open ? `${open} open` : "All full"}</td>
      <td style="text-align:right">${inPlan ? html`<span class="badge accent">In plan</span>` : html`<button class="btn sm" data-action="add" data-id="${id}">${icon("plus", "sm")} Add</button>`} <button class="btn ghost sm icon-only" data-action="watch" data-id="${id}" aria-label="Watch ${course.code}" title="Alert me when slots open">${icon("bell", "sm")}</button></td>
    </tr>${expanded ? html`<tr><td></td><td colspan="5" style="padding:0 12px 12px;white-space:normal">${sectionTable(offerings)}</td></tr>` : ""}`;
  });
  return html`<div class="table-wrap"><table class="data"><thead><tr><th></th><th>Code</th><th>Course</th><th>Sections</th><th>Open</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
    <div style="display:flex;justify-content:space-between;align-items:center;padding-top:10px"><span class="faint" style="font-size:12px">${result.total > result.courses.length ? `Showing ${result.courses.length} of ${result.total.toLocaleString()}` : plural(result.total, "course")}</span>${result.total > result.courses.length ? html`<button class="btn sm" data-action="more">Show more</button>` : ""}</div>`;
}

function sectionTable(offerings) {
  return html`<table class="data" style="border:1px solid var(--line);border-radius:var(--r);overflow:hidden"><thead><tr><th>Section</th><th>Schedule</th><th>Room</th><th>Professor</th><th>Slots</th><th></th></tr></thead><tbody>${offerings.map((o) => {
    const slots = slotsState(o);
    return html`<tr><td class="code">${o.section}</td><td>${fmtMeetings(o)}</td><td>${roomText(o)}</td><td>${profName(o.professor)}</td><td><span class="slots ${slots.cls}"><span class="bar"><i style="width:${slots.pct}%"></i></span>${slots.text}</span></td><td style="text-align:right"><button class="btn sm" data-action="add-section" data-oid="${o.id}">Place</button></td></tr>`;
  })}</tbody></table>`;
}
