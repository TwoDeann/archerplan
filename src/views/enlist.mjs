// Enlist center: countdown, readiness checklist, exactly what will be sent,
// arm/disarm, manual save, and the activity log.
import { html, raw, icon, patch, delegate, $, openDialog, confirmDialog, toast, plural } from "../ui/dom.mjs";
import * as S from "../app/store.mjs";
import { api } from "../bridge.mjs";
import { termLabel, describeRelation } from "../core/terms.mjs";
import { countdownParts, formatManila, isoToManilaInput, manilaInputToIso } from "../core/time.mjs";
import { diffAgainstSaved } from "../core/plan.mjs";
import { fmtMeetings, profName } from "./format.mjs";

const local = { saving: false };

export function mountEnlist(root) {
  root.innerHTML = String(html`<div class="page">
    <div class="page-head" id="enlist-head"></div>
    <div class="enlist-layout">
      <div style="display:flex;flex-direction:column;gap:16px;min-width:0">
        <div class="card" id="enlist-checklist"></div>
        <div class="card" id="enlist-diff"></div>
        <div class="card" id="enlist-log"></div>
      </div>
      <div style="display:flex;flex-direction:column;gap:16px;position:sticky;top:20px">
        <div class="card" id="enlist-arm"></div>
        <div class="notice" style="font-size:12.5px">${icon("lock")}<span>ArcherPlan only presses <strong>Save & Next</strong>. It never presses Final Submit. After it saves, you open Archers Hub, check your classes, and submit yourself.</span></div>
      </div>
    </div>
  </div>`);

  const off = delegate(root, "click", {
    arm: async (e, el) => {
      const s = S.getState();
      const v = S.planView(s).validation;
      if (v.conflicts.length && !(await confirmDialog({ title: "Your plan has a time conflict", message: "Archers Hub rejects classes that overlap, so one of them would fail. Arm anyway?", confirmLabel: "Arm anyway" }))) return;
      el.disabled = true;
      await S.arm();
      el.disabled = false;
    },
    disarm: () => S.disarm(),
    "save-now": () => saveNow(),
    "set-date": () => dateDialog(),
    "check-window": async (e, el) => { el.disabled = true; await S.loadWindow(); el.disabled = false; toast({ title: "Checked Archers Hub", message: S.getState().window.state === "open" ? "Enlistment is open." : "Nothing new yet.", timeout: 2500 }); },
    "refresh-saved": async (e, el) => { el.disabled = true; await S.loadSaved(); el.disabled = false; },
    "go-plan": () => S.navigate("plan"),
    "open-portal": () => api.openPortal("enlistment"),
    "enlist-plan": (e, el) => S.setEnlistPlan(el.dataset.id),
    "clear-log": () => S.setState({ log: [] })
  });

  function update(s) {
    patch($("#enlist-head", root), head(s));
    patch($("#enlist-checklist", root), checklist(s));
    patch($("#enlist-diff", root), diff(s));
    patch($("#enlist-arm", root), armCard(s));
    patch($("#enlist-log", root), logCard(s));
  }
  return { update, unmount: off };
}

function head(s) {
  const target = S.targetTerm(s);
  const current = S.currentTerm(s);
  const relation = describeRelation(current, target);
  return html`<div><h1>Enlist for ${termLabel(target)}</h1><p>${relation === "same" ? "Careful: this is the term you're taking now. Switch the term at the top if you meant next term." : `Your current classes (${termLabel(current)}) aren't touched. ArcherPlan only saves your plan for ${termLabel(target)}.`}</p></div>`;
}

function readiness(s) {
  const pv = S.planView(s);
  const items = S.enlistItems(s);
  const opens = S.opensAt(s);
  const placedCourses = pv.plan.items.filter((i) => i.sectionCreationId).length;
  const unplaced = pv.plan.items.filter((i) => !i.sectionCreationId && !pv.isSaved(i));
  const withoutBackups = items.filter((i) => !(i.backups || []).length);
  const list = [];
  list.push(s.session.connected ? { ok: "ok", title: "Signed in to Archers Hub", text: s.session.account?.name || "" } : { ok: "bad", title: "Not signed in", text: "Sign in so ArcherPlan can save for you." });
  list.push(items.length ? { ok: unplaced.length ? "warn" : "ok", title: `${plural(items.length, "class", "classes")} ready to save`, text: unplaced.length ? `${unplaced.map((i) => i.code).join(", ")} still need${unplaced.length === 1 ? "s" : ""} a section.` : pv.saved.length ? `Plus ${plural(pv.saved.length, "class", "classes")} already saved, kept as is.` : "" }
    : { ok: "bad", title: "No classes to save yet", text: placedCourses ? "Everything in your plan is already saved in Archers Hub." : "Place sections in the planner first.", action: html`<button class="btn sm" data-action="go-plan">Open planner</button>` });
  list.push(pv.validation.conflicts.length ? { ok: "bad", title: `${plural(pv.validation.conflicts.length, "time conflict")}`, text: "Archers Hub rejects overlapping classes. Fix it in the planner.", action: html`<button class="btn sm" data-action="go-plan">Fix</button>` } : { ok: "ok", title: "No time conflicts" });
  if (pv.validation.overCap) list.push({ ok: "warn", title: `${pv.validation.units} units`, text: `That's over the ${s.settings.maxUnits}-unit limit you set. Archers Hub may refuse the extra classes.` });
  if (items.length) list.push(withoutBackups.length ? { ok: "warn", title: `${plural(withoutBackups.length, "class has", "classes have")} no backup`, text: `If ${withoutBackups.slice(0, 3).map((i) => `${i.code} ${i.section}`).join(", ")} fill${withoutBackups.length === 1 ? "s" : ""} up first, ${withoutBackups.length === 1 ? "it" : "they"} can't be saved.`, action: html`<button class="btn sm" data-action="go-plan">Add backups</button>` } : { ok: "ok", title: "Every class has a backup" });
  if (pv.validation.fullSections.length) list.push({ ok: "warn", title: `${plural(pv.validation.fullSections.length, "section is", "sections are")} full right now`, text: pv.validation.fullSections.map((o) => `${o.code} ${o.section}`).join(", ") + ". Slots can open again; backups cover you." });
  list.push(s.window.state === "open" ? { ok: "ok", title: "Enlistment is open now" } : opens ? { ok: "ok", title: `Opens ${formatManila(opens)}`, text: s.window.source === "portal" || s.window.opensAt ? "Date from Archers Hub." : "Date you entered. ArcherPlan also watches Archers Hub, so it starts even if the time shifts.", action: html`<button class="btn sm ghost" data-action="set-date">Change</button>` } : { ok: "warn", title: "Opening time not known yet", text: "Auto-enlist still works: it keeps checking Archers Hub and saves the moment your window opens.", action: html`<button class="btn sm" data-action="set-date">Enter date</button>` });
  if (pv.missing.length) list.push({ ok: "warn", title: `${plural(pv.missing.length, "section")} not found in the catalog`, text: `${pv.missing.map((m) => `${m.code} ${m.section}`).join(", ")}. Archers Hub may have changed it; pick again in the planner.` });
  return list;
}

function checklist(s) {
  const marks = { ok: "check", warn: "warn", bad: "x" };
  return html`<div class="card-head"><h2>Before you enlist</h2><button class="btn ghost sm" data-action="check-window">${icon("refresh", "sm")} Check now</button></div>
    <div class="checklist">${readiness(s).map((c) => html`<div class="check-item ${c.ok}"><span class="mark">${icon(marks[c.ok])}</span><span class="what"><strong>${c.title}</strong>${c.text ? html`<span>${c.text}</span>` : ""}</span>${c.action || ""}</div>`)}</div>`;
}

function diff(s) {
  const pv = S.planView(s);
  const d = diffAgainstSaved(pv.offerings, pv.saved);
  const plans = s.termState.plans;
  const enlistPlan = plans.find((p) => p.id === s.termState.enlistPlanId) || S.activePlan(s);
  const byCourse = new Map(enlistPlan.items.map((i) => [String(i.courseCreationId), i]));
  return html`<div class="card-head"><h2>What gets saved</h2>
      ${plans.length > 1 ? html`<div class="segmented" role="group" aria-label="Plan to enlist">${plans.map((p) => html`<button aria-pressed="${p.id === enlistPlan.id}" data-action="enlist-plan" data-id="${p.id}">${p.name}</button>`)}</div>` : ""}
      <button class="btn ghost sm icon-only" data-action="refresh-saved" aria-label="Re-check saved classes" title="Re-check what's saved in Archers Hub">${s.saved.loading ? html`<span class="spinner"></span>` : icon("refresh", "sm")}</button></div>
    <div class="diff-list">
      ${d.add.map((o) => { const item = byCourse.get(String(o.courseCreationId)); const backups = item?.backups || []; return html`<div class="diff-row add"><span class="sign" title="Will be added">${icon("plus", "sm")}</span><span class="code">${o.code}</span><span>${o.section}</span><span class="muted">${fmtMeetings(o)} · ${profName(o.professor)}</span><span class="faint" style="font-size:12px">${backups.length ? `then ${backups.map((b) => b.section).join(", ")}` : "no backup"}</span></div>`; })}
      ${d.keep.map((o) => html`<div class="diff-row keep"><span class="sign" title="Already saved, kept">${icon("lock", "sm")}</span><span class="code">${o.code}</span><span>${o.section}</span><span class="muted">Already saved · kept as is</span><span></span></div>`)}
      ${!d.add.length && !d.keep.length ? html`<div class="empty"><p>Nothing to save yet. Place classes in the planner.</p><button class="btn sm" data-action="go-plan">Open planner</button></div>` : ""}
    </div>
    ${d.changed.length ? html`<div style="padding:10px 16px 14px"><div class="notice warn">${icon("warn")}<span>${d.changed.map((o) => `${o.code}`).join(", ")} ${d.changed.length === 1 ? "is" : "are"} already saved with a different section. ArcherPlan won't swap saved classes; change ${d.changed.length === 1 ? "it" : "them"} in Archers Hub if you want.</span></div></div>` : ""}
    ${!s.saved.authoritative && s.saved.loaded ? html`<div style="padding:0 16px 14px" class="faint">Archers Hub's saved list shows up once enlistment opens; ArcherPlan re-checks it right before saving.</div>` : ""}`;
}

function armCard(s) {
  const job = s.auto.job;
  const opens = S.opensAt(s);
  const items = S.enlistItems(s);
  const offset = s.window.serverOffsetMs || 0;
  const phases = ["armed", "polling", "submitting", "done"];
  const step = job ? Math.max(0, phases.indexOf(job.phase === "warming" ? "armed" : job.phase === "retrying" ? "submitting" : job.phase)) : -1;
  const track = html`<div class="phase-track" aria-hidden="true">${phases.map((p, i) => html`<span class="${i < step || job?.phase === "done" ? "on" : i === step && S.isActivePhase(job?.phase) ? "live" : ""}"></span>`)}</div>`;
  const counter = opens ? countdownBig(opens, offset) : "";
  if (job?.phase === "done") return html`<div class="countdown-card">${track}<h2>Saved to Archers Hub</h2><p class="muted">${job.message || "Your classes are saved."}${job.elapsedMs ? ` Took ${(job.elapsedMs / 1000).toFixed(1)} s.` : ""}</p>${results(job)}<button class="btn primary lg" data-action="open-portal">${icon("external")} Open Archers Hub to Final Submit</button></div>`;
  if (s.auto.armed) return html`<div class="countdown-card">${track}<div style="display:flex;align-items:center;gap:8px"><span class="live-dot pulse"></span><h2>Auto-enlist is on</h2></div>${counter}<p class="muted">${job?.message || "Waiting for your window."}</p><p class="faint" style="font-size:12px">${plural(job?.items?.length || items.length, "class", "classes")} · keeps running if you close the window to the tray. Don't sign out or shut down the PC.</p><button class="btn" data-action="disarm">${icon("stop", "sm")} Turn off</button></div>`;
  const failed = job?.phase === "failed" ? html`<div class="notice danger">${icon("alert")}<span>${job.message}</span></div>${results(job)}` : "";
  if (s.window.state === "open") return html`<div class="countdown-card"><h2>Enlistment is open</h2>${failed}<p class="muted">Save your ${plural(items.length, "class", "classes")} now. Backups are tried automatically if a section is full.</p><button class="btn primary lg" data-action="save-now" ${items.length && !local.saving ? "" : raw("disabled")}>${local.saving ? html`<span class="spinner"></span> Saving…` : html`${icon("zap")} Save to Archers Hub`}</button></div>`;
  return html`<div class="countdown-card"><h2>Auto-enlist</h2>${failed}${counter || html`<p class="muted">Opening time unknown. ArcherPlan will check Archers Hub until it opens.</p>`}
    <p class="muted">When your window opens, ArcherPlan saves your ${plural(items.length, "class", "classes")} within about a second, trying backups if a section is full.</p>
    <button class="btn primary lg" data-action="arm" ${items.length && s.session.connected ? "" : raw("disabled")}>${icon("zap")} Turn on auto-enlist</button>
    ${opens ? "" : html`<button class="btn ghost sm" data-action="set-date" style="align-self:flex-start">Enter the opening time</button>`}</div>`;
}

function countdownBig(opens, offset) {
  const c = countdownParts(opens, Date.now() + offset);
  if (c.past) return html`<p class="muted">Opened ${formatManila(opens)}.</p>`;
  const pad = (n) => String(n).padStart(2, "0");
  return html`<div class="countdown-big" data-countdown-big="${opens}" data-offset="${offset}" aria-label="Time until enlistment opens">${c.days ? html`<span class="unit"><b>${c.days}</b><small>days</small></span><span class="sep">·</span>` : ""}<span class="unit"><b>${pad(c.hours)}</b><small>hrs</small></span><span class="sep">:</span><span class="unit"><b>${pad(c.minutes)}</b><small>min</small></span><span class="sep">:</span><span class="unit"><b>${pad(c.seconds)}</b><small>sec</small></span></div><p class="faint" style="font-size:12px">Opens ${formatManila(opens)} (Philippine time)</p>`;
}

function results(job) {
  if (!job?.results?.length) return "";
  const text = { saved: "Saved", kept: "Already saved", "used-backup": "Saved (backup)", full: "Full", failed: "Failed", rejected: "Rejected" };
  return html`<div class="diff-list" style="border:1px solid var(--line);border-radius:var(--r)">${job.results.map((r) => html`<div class="diff-row ${/saved|kept|backup/i.test(r.status) ? "add" : "keep"}" style="grid-template-columns:22px 110px 60px 1fr"><span class="sign">${/saved|kept|backup/i.test(r.status) ? icon("check", "sm") : icon("alert", "sm")}</span><span class="code">${r.code}</span><span>${r.section}</span><span class="muted">${text[r.status] || r.status}</span></div>`)}</div>`;
}

function logCard(s) {
  if (!s.log.length) return html`<div class="card-head"><h2>Activity</h2></div><div class="card-body faint">Nothing yet. Auto-enlist steps and watch alerts show up here.</div>`;
  return html`<div class="card-head"><h2>Activity</h2><button class="btn ghost sm" data-action="clear-log">Clear</button></div><div class="log" role="log" aria-live="polite">${s.log.slice(0, 60).map((l) => html`<div class="log-row ${l.level}"><time class="num">${new Date(l.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</time><span>${l.message}</span></div>`)}</div>`;
}

async function saveNow() {
  const s = S.getState();
  const items = S.enlistItems(s);
  if (!items.length) return;
  const ok = await confirmDialog({ title: `Save ${plural(items.length, "class", "classes")} to Archers Hub?`, message: "ArcherPlan presses Save & Next for you. Classes you already saved stay. You still Final Submit in Archers Hub yourself.", confirmLabel: "Save now" });
  if (!ok) return;
  local.saving = true;
  S.setState({});
  const t0 = performance.now();
  const res = await api.save(s.termId, items);
  local.saving = false;
  S.setState({});
  if (res.ok && res.status === "saved") {
    toast({ title: "Saved to Archers Hub", message: `Took ${((res.elapsedMs || performance.now() - t0) / 1000).toFixed(1)} s. Review and Final Submit there.`, tone: "success", timeout: 0, action: { label: "Open Archers Hub", run: () => api.openPortal("enlistment") } });
    S.addLog("success", res.message || "Saved to Archers Hub.");
    S.loadSaved();
  } else {
    toast({ title: "Archers Hub didn't save it", message: res.message || "Try again, or save it manually in Archers Hub.", tone: "error", timeout: 0 });
    S.addLog("error", res.message || res.status || "Save failed.");
  }
}

function dateDialog() {
  const s = S.getState();
  const current = s.termState.window?.opensAt || s.window.opensAt || "";
  openDialog({
    title: "When does your enlistment open?",
    description: "Check your enlistment schedule in Archers Hub or your college announcement. Philippine time.",
    body: html`<label class="field"><span>Opens</span><input class="input" type="datetime-local" id="opens-at" value="${current ? isoToManilaInput(current) : ""}" /></label><p class="faint" style="font-size:12px">ArcherPlan wakes Archers Hub a minute early and checks every third of a second from the opening time, so a few minutes off is fine.</p>`,
    footer: html`${current ? html`<button class="btn ghost" data-clear style="margin-right:auto">Clear</button>` : ""}<button class="btn" data-close>Cancel</button><button class="btn primary" data-ok>Save</button>`,
    initialFocus: "#opens-at",
    setup: (root, close) => {
      root.querySelector("[data-ok]").onclick = async () => {
        const iso = manilaInputToIso(root.querySelector("#opens-at").value);
        if (!iso) { toast({ title: "Enter a date and time", tone: "warn" }); return; }
        S.setManualWindow(iso);
        close(true);
        if (S.getState().auto.armed) { await S.arm(); toast({ title: "Auto-enlist updated", message: `Now waiting for ${formatManila(iso)}.`, tone: "success" }); }
      };
      root.querySelector("[data-clear]")?.addEventListener("click", () => { S.setManualWindow(""); close(true); });
    }
  });
}
