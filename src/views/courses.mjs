// Course catalog browser: instant search over every course and section of the
// target term, with filters and one-click add to plan.
import { html, raw, icon, patch, delegate, $, toast, plural, debounce } from "../ui/dom.mjs";
import * as S from "../app/store.mjs";
import { search, GROUP_LABELS } from "../core/search.mjs";
import { termLabel } from "../core/terms.mjs";
import { relativeTime } from "../core/time.mjs";
import { addCourseToPlan, lockBadge } from "./plan.mjs";
import { addItem } from "../core/plan.mjs";
import { fmtMeetings, profName, roomText, slotsState } from "./format.mjs";
import { ratingChip } from "./rating.mjs";

const local = { query: "", group: "", openOnly: false, curriculumOnly: false, expanded: new Set(), limit: 40 };

export function mountCourses(root, head) {
  root.innerHTML = String(html`<div class="page">
    <div style="display:flex;flex-direction:column;gap:10px">
      <div class="search-input large">${icon("search")}<input class="input" id="catalog-q" placeholder="Search" title="Try: online, open, tth, after:9, before:3pm, prof:santos, ccprog1 s11" autocomplete="off" spellcheck="false" value="${local.query}" /></div>
      <div class="filters-bar" id="catalog-filters"></div>
    </div>
    <div id="catalog-results"></div>
  </div>`);
  const input = $("#catalog-q", root);
  const rerender = debounce(() => update(S.getState()), 60);
  input.addEventListener("input", () => { local.query = input.value; local.limit = 40; rerender(); });
  input.addEventListener("keydown", (e) => { if (e.key === "Escape") { input.value = ""; local.query = ""; update(S.getState()); } });

  const handlers = {
    group: (e, el) => { local.group = el.dataset.value; local.limit = 40; update(S.getState()); },
    "open-only": () => { local.openOnly = !local.openOnly; update(S.getState()); },
    "curriculum-only": () => { local.curriculumOnly = !local.curriculumOnly; if (local.curriculumOnly) S.loadCurriculum(); update(S.getState()); },
    expand: (e, el) => { const id = el.dataset.id; local.expanded.has(id) ? local.expanded.delete(id) : local.expanded.add(id); update(S.getState()); },
    add: (e, el) => { e.stopPropagation(); const c = S.courseInfo(el.dataset.id); if (c) { addCourseToPlan(c, { select: true }); toast({ title: `Added ${c.code}`, action: { label: "Plan", run: () => S.navigate("plan") }, tone: "success", timeout: 3000 }); } },
    "add-section": (e, el) => {
      const s = S.getState();
      const o = s.catalog.byId.get(el.dataset.oid);
      if (!o) return;
      S.mutatePlan((p) => addItem(p, o));
      S.setState({ selectedCourseId: String(o.courseCreationId) });
      toast({ title: `Placed ${o.code} ${o.section}`, action: { label: "Plan", run: () => S.navigate("plan") }, tone: "success", timeout: 3000 });
    },
    watch: (e, el) => { const c = S.courseInfo(el.dataset.id); if (c) { S.addWatch({ id: `course:${c.courseCreationId}`, kind: "course", code: c.code, courseCreationId: String(c.courseCreationId), label: c.code }); toast({ title: `Watching ${c.code}`, tone: "success", timeout: 2000 }); } },
    more: () => { local.limit += 40; update(S.getState()); },
    refresh: () => S.startIndex(S.getState().termId, { force: true })
  };
  const off = delegate(root, "click", handlers);
  const offHead = delegate(head, "click", handlers);

  function update(s) {
    patch(head, headMarkup(s));
    patch($("#catalog-filters", root), filtersMarkup(s));
    patch($("#catalog-results", root), resultsMarkup(s));
  }
  return { update, unmount() { off(); offHead(); }, focusSearch: () => input.focus() };
}

function headMarkup(s) {
  const c = s.catalog;
  const status = c.progress?.running ? html`<span class="chip"><span class="spinner"></span> Loading ${c.progress.total ? html`<span class="num">${c.progress.done}/${c.progress.total}</span>` : "…"}</span>`
    : c.indexedAt ? html`<button class="btn ghost sm" data-action="refresh" title="Updated ${relativeTime(c.indexedAt)}">${icon("refresh", "sm")} Refresh</button>` : "";
  return html`<div class="tb-title"><h1>Courses</h1><span class="tb-sub">${termLabel(S.targetTerm(s))} · <span class="num">${c.courses.size.toLocaleString()}</span></span></div><span class="spacer"></span><div class="btn-group">${status}</div>`;
}

function filtersMarkup(s) {
  const groups = [["", "All"], ["ge", "GE"], ["lc", "Lasallian"], ["misc", "PE · NSTP"], ["other", "Major & others"]];
  return html`<div class="segmented" role="group" aria-label="Course group">${groups.map(([v, l]) => html`<button aria-pressed="${local.group === v}" data-action="group" data-value="${v}" title="${v ? GROUP_LABELS[v] : "All courses"}">${l}</button>`)}</div>
    <button class="chip ${local.openOnly ? "accent" : ""}" aria-pressed="${local.openOnly}" data-action="open-only">Open</button>
    <button class="chip ${local.curriculumOnly ? "accent" : ""}" aria-pressed="${local.curriculumOnly}" data-action="curriculum-only">Still to take</button>`;
}

function resultsMarkup(s) {
  const c = s.catalog;
  if (!c.byId.size && !c.courses.size) {
    if (c.progress?.running || !c.loaded) return html`<div class="table-wrap">${[0, 1, 2, 3, 4, 5].map(() => html`<div style="display:flex;gap:16px;padding:12px 14px;border-bottom:1px solid var(--line)"><span class="skeleton" style="width:90px;height:14px"></span><span class="skeleton" style="flex:1;height:14px"></span><span class="skeleton" style="width:60px;height:14px"></span></div>`)}</div>`;
    return html`<div class="empty">${icon("book")}<h3>No classes loaded</h3>${c.error ? html`<p>${c.error}</p>` : ""}<button class="btn" data-action="refresh">Load classes</button></div>`;
  }
  const remaining = S.remaining(s);
  const only = local.curriculumOnly && remaining.size > 0;
  const result = search(c.index, local.query, { limit: local.limit, filters: { group: local.group, openOnly: local.openOnly, curriculum: remaining, curriculumMode: only ? "only" : "" } });
  const planned = new Set((S.activePlan(s)?.items || []).map((i) => i.courseCreationId));
  if (!result.courses.length) return html`<div class="empty"><p>No matches</p></div>`;
  const rows = result.courses.map(({ course, offerings, status }) => {
    const id = String(course.courseCreationId);
    const open = offerings.filter((o) => o.slots > 0).length;
    const expanded = local.expanded.has(id) || (result.query.section && result.courses.length <= 3);
    const inPlan = planned.has(id);
    return html`<tr class="course-line" data-action="expand" data-id="${id}" style="cursor:pointer" aria-expanded="${expanded}">
      <td style="width:28px;padding-right:0">${icon(expanded ? "chevronDown" : "chevronRight", "sm")}</td>
      <td class="code">${course.code}${status === "failed" ? html` <span class="badge danger">Failed</span>` : status === "locked" ? html` ${lockBadge(course.code)}` : ""}</td>
      <td class="wrap">${course.name}</td>
      <td class="num">${offerings.length}</td>
      <td class="num" style="${open ? "" : "color:var(--danger)"}">${open ? `${open} open` : "All full"}</td>
      <td style="text-align:right">${inPlan ? html`<span class="badge accent">In plan</span>` : html`<button class="btn sm" data-action="add" data-id="${id}">Add</button>`} <button class="btn ghost sm icon-only" data-action="watch" data-id="${id}" aria-label="Watch ${course.code}" title="Alert me when slots open">${icon("bell", "sm")}</button></td>
    </tr>${expanded ? html`<tr><td></td><td colspan="5" style="padding:0 12px 12px;white-space:normal">${sectionTable(offerings)}</td></tr>` : ""}`;
  });
  return html`<div class="table-wrap"><table class="data"><thead><tr><th></th><th>Code</th><th>Course</th><th>Sections</th><th>Open</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
    <div style="display:flex;justify-content:space-between;align-items:center;padding-top:10px"><span class="faint" style="font-size:12px">${result.total > result.courses.length ? `Showing ${result.courses.length} of ${result.total.toLocaleString()}` : plural(result.total, "course")}</span>${result.total > result.courses.length ? html`<button class="btn sm" data-action="more">Show more</button>` : ""}</div>`;
}

function sectionTable(offerings) {
  return html`<table class="data" style="border:1px solid var(--line);border-radius:var(--r);overflow:hidden"><thead><tr><th>Section</th><th>Schedule</th><th>Room</th><th>Professor</th><th>Slots</th><th></th></tr></thead><tbody>${offerings.map((o) => {
    const slots = slotsState(o);
    return html`<tr><td class="code">${o.section}</td><td>${fmtMeetings(o)}</td><td>${roomText(o)}</td><td><span class="prof-cell">${profName(o.professor)}${ratingChip(o.professor, o.code)}</span></td><td><span class="slots ${slots.cls}"><span class="bar"><i style="width:${slots.pct}%"></i></span>${slots.text}</span></td><td style="text-align:right"><button class="btn sm" data-action="add-section" data-oid="${o.id}">Place</button></td></tr>`;
  })}</tbody></table>`;
}
