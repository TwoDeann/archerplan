// Enlisted: the classes Archers Hub has saved for the target term, kept
// separate from plans. Changes (add a class, remove one, change a section) are
// staged here and only reach Archers Hub after the student confirms them;
// classes that aren't part of a change are never touched.
import { html, icon, patch, delegate, $, openDialog, toast, plural } from "../ui/dom.mjs";
import * as S from "../app/store.mjs";
import { api } from "../bridge.mjs";
import { termLabel } from "../core/terms.mjs";
import { search } from "../core/search.mjs";
import { relativeTime } from "../core/time.mjs";
import { conflictsWith } from "../core/schedule.mjs";
import { courseKind, KIND_LABEL } from "../core/progress.mjs";
import { buildChangeSet, describeResult } from "../core/enlisted.mjs";
import { fmtMeetings, profName, slotsState, colorVars } from "./format.mjs";
import { ratingChip } from "./rating.mjs";
import { weekGrid, daysSummary } from "./week.mjs";

const local = { result: null };

export function mountEnlisted(root, head) {
  root.innerHTML = String(html`<div class="page en-page">
    <div id="en-status"></div>
    <section class="group" id="en-week"></section>
    <section class="group" id="en-list"></section>
    <section class="group" id="en-add"></section>
  </div>
  <div class="en-bar" id="en-bar" hidden></div>`);

  const handlers = {
    refresh: async (e, el) => { el.disabled = true; await S.loadSaved(); el.disabled = false; },
    portal: () => api.openPortal("enlistment"),
    remove: (e, el) => S.stageRemove(el.dataset.id),
    "undo-remove": (e, el) => S.unstageRemove(el.dataset.id),
    "undo-add": (e, el) => S.unstageAdd(el.dataset.id),
    "change-section": (e, el) => { const reg = S.enlistedView().items.find((r) => String(r.courseCreationId) === el.dataset.id); if (reg) sectionPicker({ courseCreationId: reg.courseCreationId, code: reg.code, name: reg.name, current: reg }); },
    "add-class": () => addDialog(),
    "add-planned": (e, el) => { const o = S.getState().catalog.byId.get(el.dataset.oid); const item = S.activePlan()?.items.find((i) => String(i.courseCreationId) === String(o?.courseCreationId)); if (o) S.stageAdd(o, { backups: item?.backups || [] }); },
    "add-all-planned": () => { for (const { offering, item } of plannedNotEnlisted(S.getState())) S.stageAdd(offering, { backups: item.backups || [] }); },
    discard: () => { S.clearChanges(); local.result = null; S.setState({}); },
    review: () => reviewAndApply(),
    "dismiss-result": () => { local.result = null; S.setState({}); }
  };
  const off = delegate(root, "click", handlers);
  const offHead = delegate(head, "click", handlers);

  function update(s) {
    const view = S.enlistedView(s);
    const set = S.changeSet(s);
    patch(head, headMarkup(s, view));
    patch($("#en-status", root), statusMarkup(s, view));
    patch($("#en-week", root), weekMarkup(s, view, set));
    patch($("#en-list", root), listMarkup(s, view, set));
    patch($("#en-add", root), addMarkup(s, view));
    const bar = $("#en-bar", root);
    bar.hidden = !set.count;
    patch(bar, set.count ? barMarkup(s, view, set) : "");
  }
  return { update, unmount() { off(); offHead(); } };
}

// ------------------------------------------------------------------ markup
function headMarkup(s, view) {
  const sync = view.loading ? html`<span class="en-sync"><span class="spinner"></span>Checking</span>`
    : view.live ? html`<span class="en-sync live" title="Read from Archers Hub ${relativeTime(view.checkedAt)}"><span class="live-dot"></span>Synced ${relativeTime(view.checkedAt)}</span>`
    : view.cached ? html`<span class="en-sync" title="Enlistment isn't open, so this is the last list ArcherPlan saw">As of ${relativeTime(view.checkedAt)}</span>` : "";
  return html`<div class="tb-title"><h1>Enlisted</h1><span class="tb-sub">${termLabel(S.targetTerm(s), { short: true })}</span></div>${sync}<span class="spacer"></span>
    <button class="btn ghost sm icon-only" data-action="refresh" aria-label="Check Archers Hub now" title="Check Archers Hub now" ${s.session.connected ? "" : "disabled"}>${icon("refresh", "sm")}</button>
    <button class="btn ghost sm" data-action="portal">${icon("external", "sm")} Archers Hub</button>`;
}

function statusMarkup(s, view) {
  const r = local.result;
  const result = r ? resultMarkup(r) : "";
  if (!s.session.connected) return html`${result}<div class="notice warn">${icon("warn")}<span>Sign in to Archers Hub to see your enlisted classes.</span></div>`;
  if (view.live) return result;
  if (view.cached) return html`${result}<div class="notice">${icon("info")}<span>Enlistment isn't open, so this is what Archers Hub had ${relativeTime(view.checkedAt)}. You can line up changes now and confirm them once it opens.</span></div>`;
  return result;
}

function resultMarkup(r) {
  const sum = r.summary || describeResult(r);
  const done = [...sum.added.map((x) => `added ${x.code} ${x.section}`), ...sum.changed.map((x) => `moved ${x.code} to ${x.section}`), ...sum.removed.map((x) => `removed ${x.code}`)];
  const tone = !r.ok ? "danger" : sum.lost.length ? "danger" : sum.failed.length ? "warn" : "accent";
  const title = !r.ok ? "Nothing was saved" : r.status === "nothing-to-change" ? "Already enlisted" : sum.lost.length ? "Saved, but check Archers Hub" : "Saved to Archers Hub";
  const lines = [
    r.ok && done.length ? `${done.join(" · ").replace(/^./, (c) => c.toUpperCase())}.` : "",
    !r.ok ? r.message : "",
    ...sum.failed.map((x) => `${x.code}: ${x.notes?.[0] || x.status.replace(/-/g, " ")}`),
    sum.lost.length ? `${sum.lost.join(", ")} ${sum.lost.length === 1 ? "isn't" : "aren't"} enlisted anymore.` : "",
    r.ok && sum.verify?.ok ? "Checked against Archers Hub afterwards." : "",
    sum.forced.length ? `Archers Hub also kept ${sum.forced.join(", ")} (required).` : "",
    r.ok ? "Final Submit is still yours to do in Archers Hub." : ""
  ].filter(Boolean);
  return html`<div class="notice ${tone} en-result">${icon(tone === "accent" ? "check" : "alert")}<div><strong>${title}</strong>${lines.map((l) => html`<p>${l}</p>`)}</div><button class="btn ghost sm icon-only" data-action="dismiss-result" aria-label="Dismiss">${icon("x", "sm")}</button></div>`;
}

function weekMarkup(s, view, set) {
  if (!view.items.length && !set.count) return "";
  const units = set.count ? html`<span class="num">${set.unitsBefore}</span> → <strong class="num">${set.unitsAfter}</strong> units` : html`<strong class="num">${set.unitsBefore}</strong> units`;
  const days = daysSummary(set.after);
  return html`<div class="group-head"><h2>${plural(set.after.length, "class", "classes")}</h2><span class="en-meta">${units}${days ? html` · ${days}` : ""}</span></div>
    <div class="group-body">${weekGrid([
      { offerings: set.keep, tone: "color" },
      { offerings: [...set.change.map((x) => x.offering).filter(Boolean), ...set.add.map((x) => x.offering).filter(Boolean)], tone: "add" },
      { offerings: [...set.remove, ...set.change.map((x) => x.from)], tone: "remove" }
    ], { height: 150 })}</div>`;
}

const kindOf = (s, code) => S.progress(s)?.byCode.get(String(code).toUpperCase().replace(/[^A-Z0-9-]/g, ""))?.kind || courseKind({ code });
function tags(s, o) {
  const kind = kindOf(s, o.code);
  const meetings = o.meetings || [];
  const online = meetings.length && meetings.every((m) => m.online);
  const hybrid = !online && meetings.some((m) => m.online);
  return html`<span class="badge ${kind === "major" ? "accent" : ""}">${KIND_LABEL[kind] || kind}</span>${online ? html`<span class="badge online">${icon("monitor")}Online</span>` : hybrid ? html`<span class="badge hybrid">Hybrid</span>` : meetings.length ? html`<span class="badge">On-site</span>` : ""}<span class="en-units num">${Number(o.credits) || 0}u</span>`;
}

function rowMarkup(s, o, i, { state = "", action = "", note = "" } = {}) {
  return html`<div class="en-row ${state}" style="${colorVars(i % 8)}">
    <span class="dot"></span>
    <div class="r-main">
      <div class="r-top"><span class="code">${o.code}</span><span class="name ellipsis">${o.name || ""}</span>${note}</div>
      <div class="r-sub"><span class="sec">${o.section}</span><span>${fmtMeetings(o)}</span><span class="who ellipsis">${profName(o.professor)}</span></div>
    </div>
    <div class="r-tags">${tags(s, o)}</div>
    <div class="en-act">${action}</div>
  </div>`;
}

function listMarkup(s, view, set) {
  if (!view.items.length && !set.add.length) {
    return html`<div class="empty compact en-empty">${icon("calendar")}<p>${!s.session.connected ? "Not signed in" : view.loading ? "Checking Archers Hub" : s.window.state === "open" ? "Nothing enlisted yet" : "Archers Hub shows your enlisted classes once your enlistment opens"}</p></div>`;
  }
  const removing = new Set(set.remove.map((r) => String(r.courseCreationId)));
  const changing = new Map(set.change.map((x) => [String(x.item.courseCreationId), x]));
  const conflictIds = new Set(set.conflicts.flatMap((c) => [c.a, c.b]));
  let i = 0;
  const enlistedRows = view.items.map((reg) => {
    const id = String(reg.courseCreationId);
    if (removing.has(id)) return rowMarkup(s, reg, i++, { state: "removing", note: html`<span class="badge danger">Removing</span>`, action: html`<button class="btn ghost sm" data-action="undo-remove" data-id="${id}">${icon("undo", "sm")}Undo</button>` });
    const ch = changing.get(id);
    if (ch) return rowMarkup(s, ch.offering || ch.item, i++, { state: "changing", note: html`<span class="badge accent">${reg.section} → ${ch.item.section}</span>`, action: html`<button class="btn ghost sm" data-action="undo-add" data-id="${id}">${icon("undo", "sm")}Undo</button>` });
    return rowMarkup(s, reg, i++, { action: html`<button class="btn ghost sm icon-only" data-action="change-section" data-id="${id}" aria-label="Change ${reg.code} section" title="Change section">${icon("shuffle", "sm")}</button><button class="btn ghost sm icon-only en-remove" data-action="remove" data-id="${id}" aria-label="Remove ${reg.code}" title="Remove">${icon("minus", "sm")}</button>` });
  });
  const addRows = set.add.map(({ item, offering }) => {
    const o = offering || item;
    return rowMarkup(s, o, i++, { state: "adding", note: html`<span class="badge accent">New</span>${offering && conflictIds.has(offering.id) ? html`<span class="badge danger">Overlaps</span>` : ""}${!offering ? html`<span class="badge warn">Not listed now</span>` : ""}`, action: html`<button class="btn ghost sm icon-only" data-action="undo-add" data-id="${item.courseCreationId}" aria-label="Don't add ${item.code}" title="Don't add">${icon("x", "sm")}</button>` });
  });
  return html`<div class="en-rows">${addRows}${enlistedRows}</div>`;
}

function plannedNotEnlisted(s) {
  const view = S.enlistedView(s);
  const have = new Set([...view.items.map((r) => String(r.courseCreationId)), ...S.pendingChanges(s).add.map((i) => String(i.courseCreationId))]);
  const haveCodes = new Set(view.items.map((r) => String(r.code).toUpperCase()));
  const plan = S.activePlan(s);
  return (plan?.items || []).filter((i) => i.sectionCreationId && !have.has(String(i.courseCreationId)) && !haveCodes.has(String(i.code).toUpperCase()))
    .map((item) => ({ item, offering: S.offeringFor(item, s) })).filter((x) => x.offering);
}

function addMarkup(s, view) {
  const planned = plannedNotEnlisted(s);
  return html`<div class="en-add">
    <button class="btn" data-action="add-class">${icon("plus", "sm")} Add a class</button>
    ${planned.length ? html`<div class="en-planned"><span class="faint">From ${S.activePlan(s)?.name || "your plan"}</span>${planned.slice(0, 10).map(({ offering }) => html`<button class="chip" data-action="add-planned" data-oid="${offering.id}" title="Add ${offering.code} ${offering.section} · ${fmtMeetings(offering)}">${icon("plus", "sm")}${offering.code} <span class="faint">${offering.section}</span></button>`)}${planned.length > 1 ? html`<button class="btn ghost sm" data-action="add-all-planned">Add all</button>` : ""}</div>` : ""}
  </div>`;
}

function barMarkup(s, view, set) {
  const open = s.window.state === "open" && view.live;
  const busy = s.enlistBusy;
  const parts = [set.add.length ? html`<span class="en-pill add">+${set.add.length}</span>` : "", set.change.length ? html`<span class="en-pill change">${icon("shuffle", "sm")}${set.change.length}</span>` : "", set.remove.length ? html`<span class="en-pill remove">−${set.remove.length}</span>` : ""];
  const why = !s.session.connected ? "Sign in first" : !open ? "Confirm once enlistment opens" : set.conflicts.length ? `${plural(set.conflicts.length, "time conflict")}` : "";
  return html`<div class="en-bar-inner">
    <div class="en-bar-sum">${parts}<span class="en-bar-units"><span class="num">${set.unitsBefore}</span> → <strong class="num">${set.unitsAfter}</strong> units</span>${why ? html`<span class="en-bar-why ${set.conflicts.length && open ? "warn" : ""}">${why}</span>` : ""}</div>
    <button class="btn ghost" data-action="discard" ${busy ? "disabled" : ""}>Discard</button>
    <button class="btn primary" data-action="review" ${open && s.session.connected && !busy ? "" : "disabled"}>${busy ? html`<span class="spinner on-accent"></span> Saving…` : "Review & confirm"}</button>
  </div>`;
}

// ----------------------------------------------------------------- confirm
/** Shows exactly what will change and what stays; resolves true only on Confirm. */
export async function confirmChanges(set) {
  const line = (sign, o, extra = "") => html`<div class="cf-row ${sign}"><span class="cf-sign">${sign === "add" ? "+" : sign === "remove" ? "−" : "↔"}</span><span class="code">${o.code}</span><span class="sec">${o.section}</span><span class="ellipsis faint">${extra || fmtMeetings(o)}</span></div>`;
  const body = html`<div class="cf">
    ${set.add.length ? html`<div class="cf-group"><h3>Add</h3>${set.add.map((x) => line("add", x.offering || x.item))}</div>` : ""}
    ${set.change.length ? html`<div class="cf-group"><h3>Change section</h3>${set.change.map((x) => line("change", x.offering || x.item, `${x.from.section} → ${x.item.section} · ${fmtMeetings(x.offering || x.item)}`))}</div>` : ""}
    ${set.remove.length ? html`<div class="cf-group danger"><h3>Remove</h3>${set.remove.map((r) => line("remove", r, "Its slot goes back to other students"))}</div>` : ""}
    ${set.keep.length ? html`<div class="cf-group"><h3>Stays as is</h3><div class="cf-keep">${set.keep.map((r) => html`<span class="chip">${r.code} <span class="faint">${r.section}</span></span>`)}</div></div>` : ""}
    <div class="cf-foot"><span><span class="num">${set.unitsBefore}</span> → <strong class="num">${set.unitsAfter}</strong> units</span>${set.conflicts.length ? html`<span class="badge danger">${plural(set.conflicts.length, "time conflict")}</span>` : ""}</div>
    <p class="faint cf-note">${icon("lock", "sm")} Only these changes are sent. If your enlisted classes changed in Archers Hub since this list, nothing is saved. You still Final Submit yourself.</p>
  </div>`;
  const danger = set.remove.length > 0 || set.change.length > 0;
  const label = [set.add.length ? `Add ${set.add.length}` : "", set.change.length ? `Change ${set.change.length}` : "", set.remove.length ? `Remove ${set.remove.length}` : ""].filter(Boolean).join(" · ");
  return openDialog({
    title: "Confirm changes",
    body,
    footer: html`<button class="btn" data-close>Cancel</button><button class="btn ${danger ? "danger-solid" : "primary"}" data-ok>${label}</button>`,
    initialFocus: "[data-close]",
    setup: (root, close) => { root.querySelector("[data-ok]").onclick = () => close(true); }
  }).then((v) => v === true);
}

async function reviewAndApply() {
  let s = S.getState();
  // Re-read Archers Hub first so the review shows the real current list.
  await S.loadSaved();
  s = S.getState();
  const set = S.changeSet(s);
  if (!set.count) { toast({ title: "Nothing to change", message: "Archers Hub already matches.", tone: "info" }); return; }
  if (set.leavesNothing) { toast({ title: "That would remove every class", message: "Drop all your classes in Archers Hub itself if you really mean to.", tone: "warn", timeout: 8000 }); return; }
  if (!(await confirmChanges(set))) return;
  const res = await S.applyChanges(set);
  local.result = res;
  S.setState({});
  if (!res.ok && res.status === "enlisted-changed") toast({ title: "Your enlisted classes changed", message: "ArcherPlan reloaded them. Review again.", tone: "warn", timeout: 9000 });
  else if (!res.ok) toast({ title: "Nothing was saved", message: res.message || "Try again.", tone: "error", timeout: 0 });
}

/** Enlist tab "Save to Archers Hub": add the plan's classes through the same review. */
export async function savePlanAdds(items, { onStart = () => {} } = {}) {
  const s = S.getState();
  const view = S.enlistedView(s);
  if (!view.live) { toast({ title: "Enlistment isn't open", tone: "warn" }); return null; }
  const set = buildChangeSet(view.items, { add: items, remove: [] }, (item) => S.offeringFor(item, s));
  if (!set.count) { toast({ title: "Already enlisted", tone: "info" }); return null; }
  if (!(await confirmChanges(set))) return null;
  onStart();
  const res = await S.applyChanges(set, { fromStaged: false });
  local.result = res;
  S.setState({});
  return res;
}

// ------------------------------------------------------------ add / change
function sectionRows(s, offerings, { currentId = "", courseId = "" } = {}) {
  const set = S.changeSet(s);
  const others = set.after.filter((o) => String(o.courseCreationId) !== String(courseId) && Array.isArray(o.meetings));
  return html`${offerings.map((o) => {
    const clash = conflictsWith(o, others).length > 0;
    const slots = slotsState(o);
    const current = String(o.sectionCreationId) === String(currentId);
    return html`<div class="fr-row ${current ? "placed" : ""}" role="button" tabindex="0" data-pick="${o.id}" title="${current ? "Current section" : `Use ${o.section}`}">
      <span class="sec">${o.section}</span>
      <span class="when">${fmtMeetings(o)}${(o.meetings || []).length && o.meetings.every((m) => m.online) ? html` <span class="badge online">Online</span>` : o.modality === "Hybrid" ? html` <span class="badge hybrid">Hybrid</span>` : ""}${clash ? html` <span class="badge danger">Overlaps</span>` : ""}</span>
      <span class="who"><span class="ellipsis">${profName(o.professor)}</span>${ratingChip(o.professor, o.code)}</span>
      <span class="slots ${slots.cls}">${slots.text}</span>
      ${current ? icon("check", "sm") : html`<span class="fr-go">${icon("plus", "sm")}</span>`}
    </div>`;
  })}`;
}

function wirePick(root, close, onPick) {
  const pick = (el) => { const o = S.getState().catalog.byId.get(el.dataset.pick); if (o) { onPick(o); close(true); } };
  root.addEventListener("click", (e) => { const el = e.target.closest("[data-pick]"); if (el) pick(el); });
  root.addEventListener("keydown", (e) => { const el = e.target.closest?.("[data-pick]"); if (el && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); pick(el); } });
}

function sectionPicker({ courseCreationId, code, name, current }) {
  const s = S.getState();
  const offerings = [...S.offeringsFor(courseCreationId, s)].sort((a, b) => (b.slots > 0) - (a.slots > 0));
  if (!offerings.length) { toast({ title: `${code} has no sections listed`, message: "Refresh classes in Courses and try again.", tone: "warn" }); return; }
  openDialog({
    title: current ? `Change ${code} section` : `Add ${code}`,
    description: name || "",
    wide: true,
    body: html`<div class="fr-sections en-pick">${sectionRows(s, offerings, { currentId: current?.sectionCreationId || "", courseId: courseCreationId })}</div>`,
    setup: (root, close) => wirePick(root, close, (o) => {
      if (current && String(o.sectionCreationId) === String(current.sectionCreationId)) { S.unstageAdd(courseCreationId); return; }
      S.stageAdd(o, { change: !!current });
    })
  });
}

function addDialog() {
  const s = S.getState();
  openDialog({
    title: "Add a class",
    wide: true,
    body: html`<div class="search-input">${icon("search")}<input class="input" id="en-q" placeholder="Course code or name" autocomplete="off" spellcheck="false" /></div><div id="en-results" class="en-results"></div>`,
    initialFocus: "#en-q",
    setup: (root, close) => {
      const input = root.querySelector("#en-q");
      const out = root.querySelector("#en-results");
      let course = null;
      const render = () => {
        const st = S.getState();
        if (course) {
          const offerings = [...S.offeringsFor(course.courseCreationId, st)].sort((a, b) => (b.slots > 0) - (a.slots > 0));
          out.innerHTML = String(html`<button class="btn ghost sm" data-back>${icon("chevronRight", "sm")} ${course.code}</button><div class="fr-sections">${sectionRows(st, offerings, { courseId: course.courseCreationId })}</div>`);
          out.querySelector("[data-back]").onclick = () => { course = null; render(); input.focus(); };
          return;
        }
        const enlistedIds = new Set(S.enlistedView(st).items.map((r) => String(r.courseCreationId)));
        const res = search(st.catalog.index, input.value, { limit: 30, filters: { curriculum: S.remaining(st) } }).courses.filter((r) => !enlistedIds.has(String(r.course.courseCreationId)));
        out.innerHTML = String(res.length ? html`${res.slice(0, 30).map((r) => html`<div class="en-course" role="button" tabindex="0" data-course="${r.course.courseCreationId}"><span class="code">${r.course.code}</span><span class="name ellipsis">${r.course.name}</span>${r.status === "failed" ? html`<span class="badge danger">Failed</span>` : r.status === "locked" ? html`<span class="badge warn">${icon("lock", "sm")}Locked</span>` : r.status ? html`<span class="badge">Still to take</span>` : ""}<span class="faint num">${plural(r.offerings.length, "section")}</span></div>`)}` : html`<div class="empty compact"><p>${st.catalog.courses.size ? "No matches" : "Classes are still loading"}</p></div>`);
      };
      const openCourse = (el) => { course = S.getState().catalog.courses.get(el.dataset.course) || null; render(); };
      out.addEventListener("click", (e) => { const el = e.target.closest("[data-course]"); if (el) openCourse(el); });
      out.addEventListener("keydown", (e) => { const el = e.target.closest?.("[data-course]"); if (el && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); openCourse(el); } });
      input.addEventListener("input", () => { course = null; render(); });
      wirePick(out, close, (o) => S.stageAdd(o));
      render();
    }
  });
}
