// Find classes: the planner's advanced search. Filter by class type, teacher,
// section, days, time window, open slots and "fits my plan", add straight to
// the plan, or turn the search into a watch.
import { html, raw, icon, openDialog, toast, plural, debounce } from "../ui/dom.mjs";
import * as S from "../app/store.mjs";
import { search } from "../core/search.mjs";
import { DAYS } from "../core/schedule.mjs";
import { EMPTY_FILTERS, activeCount, describeFilters } from "../app/filters.mjs";
import { fmtMeetings, fmtTime, profName, slotsState } from "./format.mjs";
import { ratingChip } from "./rating.mjs";
import { addCourseToPlan, placeOffering, lockBadge } from "./plan.mjs";

const TIMES = ["07:30", "08:00", "09:00", "09:15", "10:00", "11:00", "12:00", "12:45", "13:00", "14:00", "14:30", "15:00", "16:00", "16:15", "17:00", "18:00", "19:00", "20:00", "21:00"];
const SHOW = 50;
let last = { query: "", filters: { ...EMPTY_FILTERS }, sort: "match" };

export const finderState = () => last;

export function openFinder({ query = last.query, filters = last.filters } = {}) {
  const st = { query, filters: { ...EMPTY_FILTERS, ...filters, days: [...(filters.days || [])] }, sort: last.sort };
  if (!S.remaining().size) st.filters.scope = "all";
  return openDialog({
    title: "Find classes",
    wide: true,
    body: html`<div class="finder">
      <aside class="finder-filters" id="ff"></aside>
      <section class="finder-main">
        <div class="finder-bar"><div class="search-input grow">${icon("search")}<input class="input" id="fq" placeholder="Course code or name" autocomplete="off" spellcheck="false" /></div>
          <select class="select narrow-input" id="fsort" aria-label="Sort"><option value="match">Best match</option><option value="open">Most slots</option><option value="rating">Best rated</option></select></div>
        <div class="finder-count faint" id="fcount" aria-live="polite"></div>
        <div class="finder-results" id="fres"></div>
      </section>
    </div>`,
    footer: html`<button class="btn" id="fwatch">${icon("bell", "sm")} Watch this search</button><span class="spacer"></span><button class="btn primary" data-close>Done</button>`,
    initialFocus: "#fq",
    setup: (root) => {
      const $ = (sel) => root.querySelector(sel);
      $("#fq").value = st.query;
      $("#fsort").value = st.sort;
      const save = () => { last = { query: st.query, filters: { ...st.filters, days: [...st.filters.days] }, sort: st.sort }; };
      const drawFilters = () => { $("#ff").innerHTML = String(filtersMarkup(st.filters)); };
      const drawResults = () => {
        const { markup, count } = resultsMarkup(st);
        $("#fres").innerHTML = String(markup);
        $("#fcount").textContent = count;
        save();
      };
      const later = debounce(drawResults, 60);
      drawFilters();
      drawResults();
      $("#fq").addEventListener("input", (e) => { st.query = e.target.value; later(); });
      $("#fsort").addEventListener("change", (e) => { st.sort = e.target.value; drawResults(); });
      root.addEventListener("input", (e) => {
        const key = e.target.dataset.f;
        if (!key) return;
        st.filters[key] = e.target.type === "checkbox" ? e.target.checked : e.target.value;
        later();
      });
      root.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target.matches?.("[data-place]")) { e.preventDefault(); e.target.click(); } });
      root.addEventListener("change", (e) => { if (e.target.dataset.f && e.target.tagName === "SELECT") { st.filters[e.target.dataset.f] = e.target.value; drawResults(); } });
      root.addEventListener("click", (e) => {
        const seg = e.target.closest("[data-seg]");
        if (seg) { st.filters[seg.dataset.seg] = seg.dataset.value; drawFilters(); drawResults(); return; }
        const day = e.target.closest("[data-day]");
        if (day) { const d = day.dataset.day; st.filters.days = st.filters.days.includes(d) ? st.filters.days.filter((x) => x !== d) : [...st.filters.days, d]; drawFilters(); drawResults(); return; }
        if (e.target.closest("#freset")) { st.filters = { ...EMPTY_FILTERS, scope: st.filters.scope, days: [] }; drawFilters(); drawResults(); return; }
        const add = e.target.closest("[data-add-course]");
        if (add) { const course = S.courseInfo(add.dataset.addCourse); if (course) { addCourseToPlan(course, { select: true }); toast({ title: `Added ${course.code}`, tone: "success", timeout: 2200 }); drawResults(); } return; }
        const row = e.target.closest("[data-place]");
        if (row) { const o = S.getState().catalog.byId.get(row.dataset.place); if (o) { placeOffering(o); toast({ title: `${o.code} ${o.section} in your plan`, tone: "success", timeout: 2200 }); drawResults(); } return; }
        if (e.target.closest("#fwatch")) {
          const label = describeFilters(st.filters, st.query.trim());
          const id = `search:${st.query.trim().toLowerCase()}|${JSON.stringify(st.filters)}`;
          const added = S.addWatch({ id, kind: "search", label, query: st.query.trim(), filters: { ...st.filters, days: [...st.filters.days] } });
          toast({ title: added ? "Watching this search" : "Already watching this search", message: label, tone: added ? "success" : "info", timeout: 3000, action: { label: "Watchlist", run: () => S.navigate("watch") } });
        }
      });
    }
  });
}

function seg(key, value, options) {
  return html`<div class="segmented full" role="group">${options.map(([v, l]) => html`<button type="button" aria-pressed="${value === v}" data-seg="${key}" data-value="${v}">${l}</button>`)}</div>`;
}

function filtersMarkup(f) {
  const hasCurriculum = S.remaining().size > 0;
  const profs = profList();
  return html`
    ${hasCurriculum ? html`<div class="ff-group"><span class="ff-label">Courses</span>${seg("scope", f.scope, [["curriculum", "My curriculum"], ["all", "All"]])}</div>` : ""}
    <div class="ff-group"><span class="ff-label">Class type</span>${seg("modality", f.modality, [["", "Any"], ["f2f", "On-site"], ["online", "Online"], ["hybrid", "Hybrid"]])}</div>
    <label class="ff-group"><span class="ff-label">Professor</span><input class="input" data-f="professor" value="${f.professor}" placeholder="Any" list="ff-profs" autocomplete="off" spellcheck="false" /><datalist id="ff-profs">${profs.map((p) => html`<option value="${p}"></option>`)}</datalist></label>
    <label class="ff-group"><span class="ff-label">Section</span><input class="input" data-f="section" value="${f.section}" placeholder="Any, e.g. S11" autocomplete="off" spellcheck="false" /></label>
    <div class="ff-group"><span class="ff-label">Only on</span><div class="day-toggles">${DAYS.filter((d) => d !== "Sun").map((d) => html`<button type="button" data-day="${d}" aria-pressed="${f.days.includes(d)}">${d.slice(0, 2)}</button>`)}</div></div>
    <div class="ff-group"><span class="ff-label">Time</span><div class="ff-times">
      <select class="select" data-f="earliest" aria-label="Starts at or after"><option value="">From any</option>${TIMES.map((t) => html`<option value="${t}" ${f.earliest === t ? raw("selected") : ""}>From ${fmtTime(t)}</option>`)}</select>
      <select class="select" data-f="latest" aria-label="Ends by"><option value="">Until any</option>${TIMES.map((t) => html`<option value="${t}" ${f.latest === t ? raw("selected") : ""}>Until ${fmtTime(t)}</option>`)}</select></div></div>
    <div class="ff-group"><span class="ff-label">Slots</span>${seg("slots", f.slots, [["", "Any"], ["open", "Open"], ["full", "Full"]])}</div>
    <label class="switch ff-switch"><input type="checkbox" data-f="fits" ${f.fits ? raw("checked") : ""} /> Fits my plan</label>
    ${activeCount(f) ? html`<button class="btn ghost sm" id="freset">Reset filters</button>` : ""}`;
}

let profMemo = { version: -1, list: [] };
function profList() {
  const c = S.getState().catalog;
  if (profMemo.version === c.version) return profMemo.list;
  const set = new Set();
  for (const o of c.byId.values()) if (o.professor && !/^tba$/i.test(o.professor)) set.add(profName(o.professor));
  profMemo = { version: c.version, list: [...set].sort().slice(0, 3000) };
  return profMemo.list;
}

function resultsMarkup(st) {
  const s = S.getState();
  if (!s.catalog.byId.size) return { markup: html`<div class="empty">${s.catalog.progress?.running ? html`<span class="spinner"></span><p>Loading classes</p>` : html`<p>No classes loaded yet</p>`}</div>`, count: "" };
  const resolve = S.filterResolver(s);
  const res = search(s.catalog.index, st.query, { limit: 100000, filters: resolve(st.filters) });
  let list = res.courses;
  const bestRank = (r) => Math.max(0, ...r.offerings.map((o) => S.profInfo(o.professor)?.rank || 0));
  const openSlots = (r) => r.offerings.reduce((n, o) => n + Math.max(0, Number(o.slots) || 0), 0);
  if (st.sort === "open") list = [...list].sort((a, b) => openSlots(b) - openSlots(a));
  if (st.sort === "rating") list = [...list].sort((a, b) => bestRank(b) - bestRank(a));
  const sections = list.reduce((n, r) => n + r.offerings.length, 0);
  const count = list.length ? `${plural(list.length, "course")} · ${plural(sections, "section")}${list.length > SHOW ? ` · first ${SHOW}` : ""}` : "";
  if (!list.length) return { markup: html`<div class="empty">${icon("filter")}<p>No classes match</p>${st.filters.scope === "curriculum" ? html`<button class="btn sm" data-seg="scope" data-value="all">Search all courses</button>` : ""}</div>`, count };
  const pv = S.planView(s);
  const planned = new Map((pv?.plan.items || []).map((i) => [String(i.courseCreationId), i]));
  return {
    count,
    markup: html`${list.slice(0, SHOW).map((r) => {
      const cid = String(r.course.courseCreationId);
      const item = planned.get(cid);
      const offerings = st.sort === "rating" ? [...r.offerings].sort((a, b) => (S.profInfo(b.professor)?.rank || 0) - (S.profInfo(a.professor)?.rank || 0)) : r.offerings;
      return html`<div class="fr-course">
        <div class="fr-head"><strong>${r.course.code}</strong><span class="fr-name">${r.course.name}</span>${r.status === "failed" ? html`<span class="badge danger">Failed</span>` : r.status === "locked" ? lockBadge(r.course.code) : ""}${item ? html`<span class="badge accent">In plan</span>` : html`<button class="btn sm ghost" data-add-course="${cid}">${icon("plus", "sm")} Add</button>`}</div>
        <div class="fr-sections">${offerings.slice(0, 12).map((o) => {
          const slots = slotsState(o);
          const placed = item?.sectionCreationId === String(o.sectionCreationId);
          return html`<div class="fr-row ${placed ? "placed" : ""}" role="button" tabindex="0" data-place="${o.id}" title="${placed ? "In your plan" : "Put this section in your plan"}"><span class="sec">${o.section}</span><span class="when">${fmtMeetings(o)}${o.modality === "Online" ? html` <span class="badge online">Online</span>` : o.modality === "Hybrid" ? html` <span class="badge hybrid">Hybrid</span>` : ""}</span><span class="who"><span class="ellipsis">${profName(o.professor)}</span>${ratingChip(o.professor, o.code)}</span><span class="slots ${slots.cls}">${slots.text}</span>${placed ? icon("check", "sm") : html`<span class="fr-go">${icon("plus", "sm")}</span>`}</div>`;
        })}${offerings.length > 12 ? html`<div class="fr-more faint">${plural(offerings.length - 12, "more section")}</div>` : ""}</div>
      </div>`;
    })}`
  };
}
