// Enlist: countdown, readiness, exactly what will be saved, arm/disarm, save now.
import { html, raw, icon, patch, delegate, $, openDialog, confirmDialog, toast, plural } from "../ui/dom.mjs";
import * as S from "../app/store.mjs";
import { api } from "../bridge.mjs";
import { termLabel, describeRelation } from "../core/terms.mjs";
import { countdownParts, formatManila, isoToManilaInput, manilaInputToIso } from "../core/time.mjs";
import { diffAgainstSaved } from "../core/plan.mjs";
import { fmtMeetings } from "./format.mjs";
import { savePlanAdds } from "./enlisted.mjs";

const local = { saving: false };

export function mountEnlist(root, headEl) {
  root.innerHTML = String(html`<div class="page">
    <div class="enlist-layout">
      <div class="stack">
        <section class="group" id="enlist-checklist"></section>
        <section class="group" id="enlist-diff"></section>
        <section class="group" id="enlist-log" hidden></section>
      </div>
      <aside class="stack sticky"><section class="group" id="enlist-arm"></section></aside>
    </div>
  </div>`);

  const handlers = {
    arm: async (e, el) => {
      const v = S.planView().validation;
      if (v.conflicts.length && !(await confirmDialog({ title: "Your plan has a time conflict", message: "Archers Hub will reject one of the overlapping classes.", confirmLabel: "Turn on anyway" }))) return;
      el.disabled = true;
      await S.arm();
      el.disabled = false;
    },
    disarm: () => S.disarm(),
    "save-now": () => saveNow(),
    "set-date": () => dateDialog(),
    "check-window": async (e, el) => { el.disabled = true; await S.loadWindow(); el.disabled = false; },
    "refresh-saved": async (e, el) => { el.disabled = true; await S.loadSaved(); el.disabled = false; },
    "go-plan": () => S.navigate("plan"),
    "go-enlisted": () => S.navigate("enlisted"),
    "open-portal": () => api.openPortal("enlistment"),
    "enlist-plan": (e, el) => S.setEnlistPlan(el.dataset.id),
    "clear-log": () => S.setState({ log: [] })
  };
  const off = delegate(root, "click", handlers);
  const offHead = delegate(headEl, "click", handlers);

  function update(s) {
    patch(headEl, head(s));
    patch($("#enlist-checklist", root), checklist(s));
    patch($("#enlist-diff", root), diff(s));
    patch($("#enlist-arm", root), armCard(s));
    const log = $("#enlist-log", root);
    log.hidden = !s.log.length;
    patch(log, logCard(s));
  }
  return { update, unmount() { off(); offHead(); } };
}

function head(s) {
  const target = S.targetTerm(s);
  const same = describeRelation(S.currentTerm(s), target) === "same";
  return html`<div class="tb-title"><h1>Enlist</h1><span class="tb-sub">${termLabel(target)}</span></div>${same ? html`<span class="chip warn" title="You're taking this term now">${icon("warn", "sm")} Current term</span>` : ""}<span class="spacer"></span><button class="btn ghost sm" data-action="open-portal">${icon("external", "sm")} Archers Hub</button>`;
}

function readiness(s) {
  const pv = S.planView(s);
  const items = S.enlistItems(s);
  const opens = S.opensAt(s);
  const unplaced = pv.plan.items.filter((i) => !i.sectionCreationId && !pv.isSaved(i));
  const noBackup = items.filter((i) => !(i.backups || []).length);
  const list = [];
  list.push(s.session.connected ? { ok: "ok", title: "Signed in", meta: s.session.account?.name || "" } : { ok: "bad", title: "Not signed in" });
  list.push(items.length
    ? { ok: unplaced.length ? "warn" : "ok", title: `${plural(items.length, "class", "classes")} to save`, text: unplaced.length ? `${unplaced.map((i) => i.code).join(", ")} needs a section` : "", action: unplaced.length ? html`<button class="btn sm" data-action="go-plan">Plan</button>` : "" }
    : { ok: "bad", title: "Nothing to save yet", action: html`<button class="btn sm" data-action="go-plan">Plan</button>` });
  list.push(pv.validation.conflicts.length ? { ok: "bad", title: plural(pv.validation.conflicts.length, "time conflict"), action: html`<button class="btn sm" data-action="go-plan">Fix</button>` } : { ok: "ok", title: "No conflicts" });
  if (pv.validation.overCap) list.push({ ok: "warn", title: `${pv.validation.units} units`, text: `Over your ${s.settings.maxUnits}-unit limit` });
  if (items.length) list.push(noBackup.length ? { ok: "warn", title: `${plural(noBackup.length, "class", "classes")} without a backup`, text: noBackup.map((i) => i.code).join(", "), action: html`<button class="btn sm" data-action="go-plan">Add</button>` } : { ok: "ok", title: "Backups set" });
  if (pv.validation.fullSections.length) list.push({ ok: "warn", title: `${plural(pv.validation.fullSections.length, "section")} full now`, text: pv.validation.fullSections.map((o) => `${o.code} ${o.section}`).join(", ") });
  list.push(s.window.state === "open" ? { ok: "ok", title: "Enlistment is open" }
    : opens ? { ok: "ok", title: `Opens ${formatManila(opens)}`, action: html`<button class="btn ghost sm" data-action="set-date">Edit</button>` }
    : { ok: "warn", title: "Opening time unknown", text: "Auto-enlist waits for it", action: html`<button class="btn sm" data-action="set-date">Set</button>` });
  if (pv.missing.length) list.push({ ok: "warn", title: `${plural(pv.missing.length, "section")} no longer offered`, text: pv.missing.map((m) => `${m.code} ${m.section}`).join(", ") });
  return list;
}

function checklist(s) {
  const marks = { ok: "check", warn: "warn", bad: "x" };
  return html`<div class="group-head"><h2>Checklist</h2><button class="btn ghost sm icon-only" data-action="check-window" aria-label="Check Archers Hub again" title="Check again">${icon("refresh", "sm")}</button></div>
    <div class="rows">${readiness(s).map((c) => html`<div class="row check-item ${c.ok}"><span class="mark">${icon(marks[c.ok])}</span><span class="what"><strong>${c.title}</strong>${c.text ? html`<span>${c.text}</span>` : ""}</span>${c.meta ? html`<span class="faint">${c.meta}</span>` : c.action || ""}</div>`)}</div>`;
}

function diff(s) {
  const pv = S.planView(s);
  const d = diffAgainstSaved(pv.offerings, pv.saved);
  const plans = s.termState.plans;
  const enlistPlan = plans.find((p) => p.id === s.termState.enlistPlanId) || S.activePlan(s);
  const byCourse = new Map(enlistPlan.items.map((i) => [String(i.courseCreationId), i]));
  return html`<div class="group-head"><h2>To save</h2>
      ${plans.length > 1 ? html`<div class="segmented" role="group" aria-label="Plan to enlist">${plans.map((p) => html`<button aria-pressed="${p.id === enlistPlan.id}" data-action="enlist-plan" data-id="${p.id}">${p.name}</button>`)}</div>` : ""}
      <button class="btn ghost sm icon-only" data-action="refresh-saved" aria-label="Re-check saved classes" title="Re-check saved classes">${s.saved.loading ? html`<span class="spinner"></span>` : icon("refresh", "sm")}</button></div>
    <div class="rows">
      ${d.add.map((o) => { const backups = byCourse.get(String(o.courseCreationId))?.backups || []; return html`<div class="row diff-row"><span class="code">${o.code}</span><span class="num">${o.section}</span><span class="muted ellipsis">${fmtMeetings(o)}</span><span class="faint ellipsis">${backups.length ? `then ${backups.map((b) => b.section).join(", ")}` : ""}</span></div>`; })}
      ${d.keep.map((o) => html`<div class="row diff-row kept"><span class="code">${o.code}</span><span class="num">${o.section}</span><span class="muted ellipsis">${fmtMeetings(o)}</span><span class="faint saved-tag">${icon("lock", "sm")} Saved</span></div>`)}
      ${!d.add.length && !d.keep.length ? html`<div class="empty compact"><p>No classes placed.</p><button class="btn sm" data-action="go-plan">Open Plan</button></div>` : ""}
    </div>
    ${d.changed.length ? html`<div class="group-foot"><div class="notice warn">${icon("warn")}<span>${d.changed.map((o) => o.code).join(", ")}: enlisted in another section. Change it in Enlisted.</span><button class="btn sm" data-action="go-enlisted">Enlisted</button></div></div>` : ""}`;
}

function armCard(s) {
  const job = s.auto.job;
  const opens = S.opensAt(s);
  const items = S.enlistItems(s);
  const offset = s.window.serverOffsetMs || 0;
  const counter = opens ? countdownBig(opens, offset) : "";
  const foot = html`<p class="footnote">${icon("lock", "sm")} Stops at Save & Next. You Final Submit.</p>`;
  if (job?.phase === "done") return html`<div class="arm"><div class="arm-state ok">${icon("check")}<h2>Saved</h2>${job.elapsedMs ? html`<span class="faint num">${(job.elapsedMs / 1000).toFixed(1)} s</span>` : ""}</div>${results(job)}<button class="btn primary lg" data-action="open-portal">Final Submit in Archers Hub</button></div>`;
  if (s.auto.armed) return html`<div class="arm"><div class="arm-state"><span class="live-dot pulse"></span><h2>Auto-enlist on</h2></div>${counter}<p class="muted">${phaseText(job)}</p><button class="btn lg" data-action="disarm">Turn off</button><p class="footnote">Keep ArcherPlan running. Closing the window is fine.</p></div>`;
  const failed = job?.phase === "failed" ? html`<div class="notice danger">${icon("alert")}<span>${job.message}</span></div>${results(job)}` : "";
  if (s.window.state === "open") return html`<div class="arm"><h2>Enlistment is open</h2>${failed}<button class="btn primary lg" data-action="save-now" ${items.length && !local.saving ? "" : raw("disabled")}>${local.saving ? html`<span class="spinner on-accent"></span> Saving…` : "Save to Archers Hub"}</button>${foot}</div>`;
  return html`<div class="arm"><h2>Auto-enlist</h2>${failed}${counter || html`<p class="muted">Waits for your window to open.</p>`}
    <button class="btn primary lg" data-action="arm" ${items.length && s.session.connected ? "" : raw("disabled")}>Turn on</button>${foot}</div>`;
}

function phaseText(job) {
  return { warming: "Getting ready…", polling: "Watching for your window…", submitting: "Saving now…", retrying: "Trying backups…" }[job?.phase] || "Waiting for your window";
}

function countdownBig(opens, offset) {
  const c = countdownParts(opens, Date.now() + offset);
  if (c.past) return html`<p class="muted">Opened ${formatManila(opens)}</p>`;
  const pad = (n) => String(n).padStart(2, "0");
  const unit = (v, label) => html`<span class="unit"><b>${v}</b><small>${label}</small></span>`;
  return html`<div class="countdown-big" data-countdown-big="${opens}" data-offset="${offset}" aria-label="Time until enlistment opens">${c.days ? html`${unit(c.days, c.days === 1 ? "day" : "days")}<span class="sep"></span>` : ""}${unit(pad(c.hours), "hr")}<span class="sep">:</span>${unit(pad(c.minutes), "min")}<span class="sep">:</span>${unit(pad(c.seconds), "sec")}</div><p class="muted">${formatManila(opens)}</p>`;
}

function results(job) {
  if (!job?.results?.length) return "";
  const text = { saved: "Saved", kept: "Kept", "used-backup": "Backup", full: "Full", failed: "Failed", rejected: "Rejected" };
  return html`<div class="rows inset">${job.results.map((r) => { const ok = /saved|kept|backup/i.test(r.status); return html`<div class="row diff-row compact"><span class="code">${r.code}</span><span class="num">${r.section}</span><span class="${ok ? "ok-text" : "bad-text"}">${text[r.status] || r.status}</span></div>`; })}</div>`;
}

function logCard(s) {
  if (!s.log.length) return "";
  return html`<div class="group-head"><h2>Activity</h2><button class="btn ghost sm" data-action="clear-log">Clear</button></div><div class="log" role="log" aria-live="polite">${s.log.slice(0, 60).map((l) => html`<div class="log-row ${l.level}"><time class="num">${new Date(l.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</time><span>${l.message}</span></div>`)}</div>`;
}

// Adds the plan's unsaved classes through the same review as the Enlisted tab:
// shows what's added and what stays, and sends the reviewed list so nothing
// enlisted can be dropped.
async function saveNow() {
  const s = S.getState();
  const items = S.enlistItems(s);
  if (!items.length) return;
  await S.loadSaved();
  let t0 = performance.now();
  const res = await savePlanAdds(S.enlistItems(), { onStart: () => { local.saving = true; t0 = performance.now(); S.setState({}); } });
  local.saving = false;
  S.setState({});
  if (!res) return;
  if (res.ok && res.status === "saved") {
    toast({ title: "Saved to Archers Hub", message: `${((res.elapsedMs || performance.now() - t0) / 1000).toFixed(1)} s · Final Submit is still yours`, tone: "success", timeout: 0, action: { label: "Enlisted", run: () => S.navigate("enlisted") } });
  } else if (!res.ok) {
    toast({ title: "Nothing was saved", message: res.message || "Try again.", tone: "error", timeout: 0 });
  }
}

function dateDialog() {
  const s = S.getState();
  const current = s.termState.window?.opensAt || s.window.opensAt || "";
  openDialog({
    title: "Enlistment opens",
    description: "Philippine time",
    body: html`<label class="field"><span class="sr-only">Opens</span><input class="input" type="datetime-local" id="opens-at" value="${current ? isoToManilaInput(current) : ""}" /></label>`,
    footer: html`${current ? html`<button class="btn ghost" data-clear style="margin-right:auto">Clear</button>` : ""}<button class="btn" data-close>Cancel</button><button class="btn primary" data-ok>Save</button>`,
    initialFocus: "#opens-at",
    setup: (root, close) => {
      root.querySelector("[data-ok]").onclick = async () => {
        const iso = manilaInputToIso(root.querySelector("#opens-at").value);
        if (!iso) { toast({ title: "Enter a date and time", tone: "warn" }); return; }
        S.setManualWindow(iso);
        close(true);
        if (S.getState().auto.armed) await S.arm();
      };
      root.querySelector("[data-clear]")?.addEventListener("click", () => { S.setManualWindow(""); close(true); });
    }
  });
}
