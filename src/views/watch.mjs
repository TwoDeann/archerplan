// Watchlist: watch a course, a list of courses or a whole search, and get
// told (here, in Windows and on Discord) when slots are added or a new
// section appears.
import { html, raw, icon, patch, delegate, $, toast, plural, openMenu, openDialog } from "../ui/dom.mjs";
import * as S from "../app/store.mjs";
import { search } from "../core/search.mjs";
import { describeChange, matchingOfferings, latestByWatch, isImportant } from "../core/watch.mjs";
import { relativeTime } from "../core/time.mjs";
import { openFinder } from "./finder.mjs";

const KIND_ICON = { course: "book", courses: "layers", search: "filter" };

export function mountWatch(root, head) {
  root.innerHTML = String(html`<div class="page narrow">
    <section class="group">
      <div class="group-head"><h2>Watching</h2><div class="watch-add search-input">${icon("plus")}<input class="input" id="watch-add" placeholder="Watch a course" autocomplete="off" spellcheck="false" list="watch-suggest" /><datalist id="watch-suggest"></datalist></div></div>
      <div id="watch-list"></div>
    </section>
    <section class="group"><div class="group-head"><h2>Updates</h2></div><div id="watch-changes"></div></section>
  </div>`);
  const input = $("#watch-add", root);
  input.addEventListener("input", () => {
    const s = S.getState();
    const list = search(s.catalog.index, input.value, { limit: 8, filters: { curriculum: S.remaining(s) } }).courses;
    patch($("#watch-suggest", root), html`${list.map((r) => html`<option value="${r.course.code}">${r.course.name}</option>`)}`);
  });
  input.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || !input.value.trim()) return;
    const s = S.getState();
    const course = S.findCourseByCode(input.value) || search(s.catalog.index, input.value, { limit: 1 }).courses[0]?.course;
    if (!course) { toast({ title: `${input.value.trim()} isn't offered this term`, tone: "warn" }); return; }
    watchCourse(course);
    input.value = "";
  });
  const handlers = {
    check: async (e, el) => { el.disabled = true; await S.checkWatches({ manual: true }); el.disabled = false; },
    toggle: () => S.updateSettings({ notifyWatches: !S.getState().settings.notifyWatches }),
    "new-menu": (e, el) => newMenu(el),
    "watch-plan": () => watchPlan(),
    "watch-search": () => openFinder(),
    "row-menu": (e, el) => rowMenu(el, el.dataset.id),
    "open-change": (e, el) => openChange(el.dataset.course, el.dataset.code),
    settings: (e) => { e.preventDefault(); S.navigate("settings"); }
  };
  const off = delegate(root, "click", handlers);
  const offHead = delegate(head, "click", handlers);

  function update(s) {
    const watches = s.termState?.watches || [];
    patch(head, html`<div class="tb-title"><h1>Watchlist</h1><span class="tb-sub">${s.watchState.checkedAt ? `Checked ${relativeTime(s.watchState.checkedAt)}` : `Every ${s.settings.watchEveryMin || 5} min`}</span></div><span class="spacer"></span>
      <label class="switch sm" title="Check every ${s.settings.watchEveryMin || 5} minutes"><input type="checkbox" data-action="toggle" ${s.settings.notifyWatches ? raw("checked") : ""} /> Auto</label>
      <button class="btn sm" data-action="check" ${watches.length && !s.watchState.checking ? "" : raw("disabled")}>${s.watchState.checking ? html`<span class="spinner"></span>` : icon("refresh", "sm")} Check now</button>
      <button class="btn sm" data-action="new-menu" aria-haspopup="menu">${icon("plus", "sm")} New</button>`);
    const latest = latestByWatch(s.watchState.recent || []);
    const resolve = S.filterResolver(s);
    patch($("#watch-list", root), watches.length ? html`<div class="rows">${watches.map((w) => {
      const offerings = matchingOfferings(w, s.catalog.index, resolve);
      const open = offerings.filter((o) => o.slots > 0).length;
      const last = latest.get(w.id);
      return html`<div class="row watch-row">
        <span class="watch-icon">${icon(KIND_ICON[w.kind] || "bell", "sm")}</span>
        <span class="what"><strong>${w.label || w.code}</strong><span>${subtitle(w, offerings, open)}</span></span>
        ${last ? html`<span class="watch-last" title="${describeChange(last)}"><span class="badge accent">${changeBadge(last)}</span><time>${relativeTime(last.at)}</time></span>` : ""}
        ${offerings.length ? html`<span class="badge ${open ? "" : "warn"}">${open ? `${open} open` : "Full"}</span>` : ""}
        <button class="btn ghost sm icon-only" data-action="row-menu" data-id="${w.id}" aria-label="Options for ${w.label}">${icon("more", "sm")}</button>
      </div>`;
    })}</div>${s.settings.discordWebhook ? "" : html`<p class="group-foot faint">Alerts show here and in Windows. <a href="#" data-action="settings">Add Discord</a></p>`}`
      : html`<div class="empty"><h3>Nothing watched</h3><div class="btn-group"><button class="btn sm" data-action="watch-plan" ${S.activePlan(s)?.items.length ? "" : raw("disabled")}>${icon("layers", "sm")} My plan's courses</button><button class="btn sm" data-action="watch-search">${icon("filter", "sm")} A search</button></div></div>`);
    const recent = s.watchState.recent || [];
    patch($("#watch-changes", root), recent.length ? html`<div class="log">${recent.map((c) => html`<button class="log-row ${isImportant(c) ? "success" : ""}" data-action="open-change" data-course="${c.courseCreationId || ""}" data-code="${c.code}"><time>${relativeTime(c.at)}</time><span>${describeChange(c)}</span><span class="faint ellipsis">${c.label || ""}</span></button>`)}</div>` : html`<div class="empty compact"><p>No updates yet</p></div>`);
  }
  return { update, unmount() { off(); offHead(); } };
}

function subtitle(w, offerings, open) {
  if (w.kind === "courses") return `${(w.courses || []).map((c) => c.code).slice(0, 6).join(", ")}${(w.courses || []).length > 6 ? "…" : ""}`;
  if (!offerings.length) return w.kind === "search" ? "Nothing matches yet" : "Not offered yet";
  return plural(offerings.length, "section");
}

function changeBadge(c) {
  if (c.kind === "slots-added") return `+${c.delta}`;
  if (c.kind === "slots-opened") return "Opened";
  return "New";
}

export function watchCourse(course) {
  const added = S.addWatch({ id: `course:${course.courseCreationId}`, kind: "course", code: course.code, courseCreationId: String(course.courseCreationId), label: course.code });
  toast({ title: added ? `Watching ${course.code}` : `Already watching ${course.code}`, tone: added ? "success" : "info", timeout: 2200 });
}

function watchPlan() {
  const plan = S.activePlan();
  if (!plan?.items.length) return;
  const courses = plan.items.map((i) => ({ courseCreationId: String(i.courseCreationId), code: i.code }));
  const added = S.addWatch({ id: `courses:${plan.id}:${courses.map((c) => c.courseCreationId).join(",")}`, kind: "courses", label: `${plan.name} courses`, courses });
  toast({ title: added ? `Watching ${plural(courses.length, "course")}` : "Already watching these", tone: added ? "success" : "info", timeout: 2200 });
}

function newMenu(anchor) {
  openMenu(anchor, [
    { label: "Course…", icon: "book", run: () => $("#watch-add")?.focus() },
    { label: "My plan's courses", icon: "layers", disabled: !S.activePlan()?.items.length, run: watchPlan },
    { label: "A search…", icon: "filter", run: () => openFinder() }
  ], { align: "end", width: 220 });
}

function rowMenu(anchor, id) {
  const w = S.getState().termState?.watches.find((x) => x.id === id);
  if (!w) return;
  openMenu(anchor, [
    { label: "Rename", icon: "pencil", run: () => renameDialog(w) },
    ...(w.kind === "search" ? [{ label: "Open search", icon: "filter", run: () => openFinder({ query: w.query || "", filters: w.filters || {} }) }] : []),
    "sep",
    { label: "Stop watching", icon: "trash", danger: true, run: () => S.removeWatch(id) }
  ], { align: "end" });
}

function renameDialog(w) {
  openDialog({
    title: "Rename watch",
    body: html`<label class="field"><span>Name</span><input class="input" id="watch-name" maxlength="60" value="${w.label || ""}" /></label>`,
    footer: html`<button class="btn" data-close>Cancel</button><button class="btn primary" data-ok>Save</button>`,
    initialFocus: "#watch-name",
    setup: (root, close) => {
      const field = root.querySelector("#watch-name");
      field.select();
      const save = () => { S.updateWatch(w.id, { label: field.value.trim().slice(0, 60) || w.label }); close(true); };
      root.querySelector("[data-ok]").onclick = save;
      field.addEventListener("keydown", (e) => { if (e.key === "Enter") save(); });
    }
  });
}

function openChange(courseId, code) {
  const s = S.getState();
  const inPlan = S.activePlan(s)?.items.some((i) => i.courseCreationId === String(courseId));
  if (inPlan) { S.setState({ selectedCourseId: String(courseId) }); S.navigate("plan"); return; }
  openFinder({ query: code || "", filters: { scope: "all" } });
}
