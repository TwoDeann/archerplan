// Watchlist: get told when a full course opens up or a new section appears.
import { html, icon, patch, delegate, $, toast, plural } from "../ui/dom.mjs";
import * as S from "../app/store.mjs";
import { suggest } from "../core/search.mjs";
import { describeChange } from "../core/watch.mjs";
import { relativeTime } from "../core/time.mjs";
import { termLabel } from "../core/terms.mjs";

export function mountWatch(root) {
  root.innerHTML = String(html`<div class="page">
    <div class="page-head"><div><h1>Watchlist</h1><p id="watch-sub"></p></div><div class="btn-group" id="watch-actions"></div></div>
    <div class="grid-2" style="align-items:start">
      <div class="card"><div class="card-head"><h2>Watching</h2></div>
        <div class="card-body" style="padding-bottom:10px"><div class="search-input">${icon("plus")}<input class="input" id="watch-add" placeholder="Watch a course, e.g. NSTP1" autocomplete="off" spellcheck="false" list="watch-suggest" /><datalist id="watch-suggest"></datalist></div></div>
        <div id="watch-list"></div></div>
      <div class="card"><div class="card-head"><h2>Recent changes</h2></div><div id="watch-changes"></div></div>
    </div>
  </div>`);
  const input = $("#watch-add", root);
  input.addEventListener("input", () => {
    const list = suggest(S.getState().catalog.index, input.value, 8);
    patch($("#watch-suggest", root), html`${list.map((r) => html`<option value="${r.code}">${r.name}</option>`)}`);
  });
  input.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    const course = S.findCourseByCode(input.value) || (suggest(S.getState().catalog.index, input.value, 1)[0]);
    if (!course) { toast({ title: `No course called ${input.value}`, message: `It isn't offered in ${termLabel(S.targetTerm())}.`, tone: "warn" }); return; }
    S.addWatch({ id: `course:${course.courseCreationId}`, kind: "course", code: course.code, courseCreationId: String(course.courseCreationId), label: course.code });
    input.value = "";
  });
  const off = delegate(root, "click", {
    remove: (e, el) => S.removeWatch(el.dataset.id),
    check: async (e, el) => { el.disabled = true; await S.checkWatches(); el.disabled = false; },
    toggle: () => S.updateSettings({ notifyWatches: !S.getState().settings.notifyWatches }),
    settings: (e) => { e.preventDefault(); S.navigate("settings"); }
  });
  function update(s) {
    const watches = s.termState?.watches || [];
    patch($("#watch-sub", root), html`ArcherPlan re-checks these in Archers Hub every ${s.settings.watchEveryMin || 5} minutes while it's running${s.settings.discordWebhook ? " and pings your Discord" : ""}.`);
    patch($("#watch-actions", root), html`<label class="switch"><input type="checkbox" data-action="toggle" ${s.settings.notifyWatches ? "checked" : ""} /> Auto-check</label><button class="btn sm" data-action="check" ${watches.length && !s.watchState.checking ? "" : "disabled"}>${s.watchState.checking ? html`<span class="spinner"></span>` : icon("refresh", "sm")} Check now</button>`);
    patch($("#watch-list", root), watches.length ? html`${watches.map((w) => {
      const offerings = S.offeringsFor(w.courseCreationId, s);
      const open = offerings.filter((o) => o.slots > 0);
      return html`<div class="watch-row"><div class="what"><strong>${w.label || w.code}</strong><span>${offerings.length ? `${plural(offerings.length, "section")} · ${open.length ? `${open.length} with open slots` : "all full"}` : "Not offered yet"}</span></div>${open.length ? html`<span class="badge accent">${open.length} open</span>` : html`<span class="badge">Full</span>`}<button class="btn ghost sm icon-only" data-action="remove" data-id="${w.id}" aria-label="Stop watching ${w.label}">${icon("x", "sm")}</button></div>`;
    })}<div class="faint" style="padding:10px 16px;font-size:12px;border-top:1px solid var(--line)">${s.watchState.checkedAt ? `Last checked ${relativeTime(s.watchState.checkedAt)}` : "Not checked yet"}${s.settings.discordWebhook ? "" : html` · <a href="#" data-action="settings">Add Discord alerts</a>`}</div>`
      : html`<div class="empty">${icon("bell")}<h3>Nothing watched</h3><p>Add a full course above, or press the bell on any course in the planner.</p></div>`);
    const recent = s.watchState.recent || [];
    patch($("#watch-changes", root), recent.length ? html`<div class="log">${recent.map((c) => html`<div class="log-row ${c.kind === "slots-opened" || c.kind === "new-section" ? "success" : ""}"><time>${relativeTime(c.at)}</time><span>${describeChange(c)}</span></div>`)}</div>` : html`<div class="card-body faint">Changes show up here after the second check (the first one sets the baseline).</div>`);
  }
  return { update, unmount: off };
}
