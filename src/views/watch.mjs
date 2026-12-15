// Watchlist: get told when a full course opens up or a new section appears.
import { html, icon, patch, delegate, $, toast, plural } from "../ui/dom.mjs";
import * as S from "../app/store.mjs";
import { suggest } from "../core/search.mjs";
import { describeChange } from "../core/watch.mjs";
import { relativeTime } from "../core/time.mjs";
import { termLabel } from "../core/terms.mjs";

export function mountWatch(root) {
  root.innerHTML = String(html`<div class="page">
    <div class="page-head"><div><h1>Watchlist</h1><p class="muted" id="watch-sub"></p></div><div class="btn-group" id="watch-actions"></div></div>
    <div class="grid-2" style="align-items:start">
      <section class="group"><div class="group-head"><h2>Watching</h2></div>
        <div class="group-body"><div class="search-input">${icon("plus")}<input class="input" id="watch-add" placeholder="Add a course" autocomplete="off" spellcheck="false" list="watch-suggest" /><datalist id="watch-suggest"></datalist></div></div>
        <div id="watch-list"></div></section>
      <section class="group"><div class="group-head"><h2>Changes</h2></div><div id="watch-changes"></div></section>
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
    if (!course) { toast({ title: `${input.value} isn't offered this term`, tone: "warn" }); return; }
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
    patch($("#watch-sub", root), html`Checked every ${s.settings.watchEveryMin || 5} min`);
    patch($("#watch-actions", root), html`<label class="switch" title="Check automatically"><input type="checkbox" data-action="toggle" ${s.settings.notifyWatches ? "checked" : ""} /> Auto</label><button class="btn sm" data-action="check" ${watches.length && !s.watchState.checking ? "" : "disabled"}>${s.watchState.checking ? html`<span class="spinner"></span>` : icon("refresh", "sm")} Check now</button>`);
    patch($("#watch-list", root), watches.length ? html`${watches.map((w) => {
      const offerings = S.offeringsFor(w.courseCreationId, s);
      const open = offerings.filter((o) => o.slots > 0);
      return html`<div class="watch-row"><div class="what"><strong>${w.label || w.code}</strong><span>${offerings.length ? plural(offerings.length, "section") : "Not offered yet"}</span></div>${open.length ? html`<span class="badge accent">${open.length} open</span>` : html`<span class="badge">Full</span>`}<button class="btn ghost sm icon-only" data-action="remove" data-id="${w.id}" aria-label="Stop watching ${w.label}">${icon("x", "sm")}</button></div>`;
    })}<div class="group-foot faint">${s.watchState.checkedAt ? `Checked ${relativeTime(s.watchState.checkedAt)}` : "Not checked yet"}${s.settings.discordWebhook ? "" : html` · <a href="#" data-action="settings">Discord alerts</a>`}</div>`
      : html`<div class="empty compact"><p>Nothing watched</p></div>`);
    const recent = s.watchState.recent || [];
    patch($("#watch-changes", root), recent.length ? html`<div class="log">${recent.map((c) => html`<div class="log-row ${c.kind === "slots-opened" || c.kind === "new-section" ? "success" : ""}"><time>${relativeTime(c.at)}</time><span>${describeChange(c)}</span></div>`)}</div>` : html`<div class="empty compact"><p>No changes yet</p></div>`);
  }
  return { update, unmount: off };
}
