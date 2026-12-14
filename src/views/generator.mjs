// "Find schedules": runs the generator in a worker and lets the student pick
// one of the best conflict-free combinations.
import { html, raw, icon, openDialog, toast, plural } from "../ui/dom.mjs";
import * as S from "../app/store.mjs";
import { createGeneratorClient } from "../core/generator.mjs";
import { addItem } from "../core/plan.mjs";
import { meetingsOf } from "../core/schedule.mjs";
import { toMinutes } from "../core/time.mjs";
import { colorVars, fmtTime } from "./format.mjs";

let client = null;
const WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const STARTS = ["", "07:30", "08:00", "09:00", "09:15", "10:00", "11:00", "12:45"];
const ENDS = ["", "14:30", "15:00", "16:15", "17:00", "18:00", "19:30"];

export function openGenerator() {
  client ||= createGeneratorClient();
  const s = S.getState();
  const pv = S.planView(s);
  const items = pv.plan.items.filter((i) => !pv.isSaved(i));
  if (!items.length) { toast({ title: "Add courses first", message: "Find schedules mixes the sections of the courses in your plan.", tone: "info" }); return; }
  const saved = s.termState.preferences?.generator || {};
  const prefs = { daysOff: saved.daysOff || [], earliest: saved.earliest || "", latest: saved.latest || "", openOnly: saved.openOnly ?? true, keepPicked: saved.keepPicked ?? false, preferProfessors: saved.preferProfessors || "" };
  let results = [];
  let chosen = 0;
  let controller = null;

  const prefsMarkup = () => html`
    <div class="field"><span>Days to keep free</span><div class="gen-days" role="group" aria-label="Days to keep free">${WEEK.map((d) => html`<button type="button" aria-pressed="${prefs.daysOff.includes(d)}" data-day="${d}">${d}</button>`)}</div><small>Crossed-out days get no classes.</small></div>
    <label class="field"><span>Start no earlier than</span><select class="select" data-pref="earliest">${STARTS.map((t) => html`<option value="${t}" ${prefs.earliest === t ? raw("selected") : ""}>${t ? fmtTime(t) : "Any time"}</option>`)}</select></label>
    <label class="field"><span>Finish by</span><select class="select" data-pref="latest">${ENDS.map((t) => html`<option value="${t}" ${prefs.latest === t ? raw("selected") : ""}>${t ? fmtTime(t) : "Any time"}</option>`)}</select></label>
    <label class="switch"><input type="checkbox" data-pref="openOnly" ${prefs.openOnly ? raw("checked") : ""}/> Only sections with open slots</label>
    <label class="switch"><input type="checkbox" data-pref="keepPicked" ${prefs.keepPicked ? raw("checked") : ""}/> Keep sections I already picked</label>
    <label class="field"><span>Professors you like</span><input class="input" data-pref="preferProfessors" placeholder="e.g. Santos, Reyes" value="${prefs.preferProfessors}" /><small>Separate names with commas. Used as a tiebreaker.</small></label>`;

  const resultsMarkup = (status) => {
    if (status === "running") return html`<div class="empty" style="grid-column:1/-1;min-height:320px"><span class="spinner"></span><h3>Trying combinations…</h3><p>Checking every mix of sections for ${plural(items.length, "course")}.</p></div>`;
    if (status?.infeasible?.length) return html`<div class="empty" style="grid-column:1/-1;min-height:320px">${icon("warn")}<h3>No schedule fits these rules</h3><p>${status.infeasible.map((x) => `${x.code}: ${x.reason}.`).join(" ")}</p><p class="faint">Free up a day or widen the times on the left.</p></div>`;
    if (status === "empty") return html`<div class="empty" style="grid-column:1/-1;min-height:320px">${icon("calendar")}<h3>No conflict-free mix found</h3><p>Your courses always overlap somewhere with these rules. Try allowing more days or times.</p></div>`;
    return html`${results.map((r, i) => card(r, i))}`;
  };

  const card = (r, i) => {
    const colors = pv.colors;
    let min = 24 * 60, max = 0;
    for (const o of r.offerings) for (const m of meetingsOf(o)) { min = Math.min(min, toMinutes(m.start)); max = Math.max(max, toMinutes(m.end)); }
    for (const o of pv.saved) for (const m of meetingsOf(o)) { min = Math.min(min, toMinutes(m.start)); max = Math.max(max, toMinutes(m.end)); }
    min = Math.floor(min / 60) * 60; max = Math.ceil(max / 60) * 60;
    const span = Math.max(60, max - min);
    const bars = (day) => [...pv.saved.map((o) => ({ o, saved: true })), ...r.offerings.map((o) => ({ o, saved: false }))].flatMap(({ o, saved: isSaved }) => meetingsOf(o).filter((m) => m.day === day).map((m) => html`<i class="${m.online ? "online" : ""}" style="${raw(isSaved ? "--edge:var(--line-strong);" : colorVars(colors.get(String(o.courseCreationId))))}top:${((toMinutes(m.start) - min) / span) * 100}%;height:${((toMinutes(m.end) - toMinutes(m.start)) / span) * 100}%"></i>`));
    return html`<button class="gen-card" aria-pressed="${i === chosen}" data-pick="${i}">
      <div style="display:flex;justify-content:space-between;align-items:baseline"><strong>Option ${i + 1}</strong><span class="faint num" style="font-size:11.5px">${fmtTime(min, true)}–${fmtTime(max, true)}</span></div>
      <div class="mini-days-label">${WEEK.map((d) => html`<span>${d[0]}${d === "Thu" ? "h" : ""}</span>`)}</div>
      <div class="mini-week">${WEEK.map((d) => html`<div class="mini-day">${bars(d)}</div>`)}</div>
      <ul>${r.reasons.map((x) => html`<li>${x}</li>`)}</ul>
    </button>`;
  };

  openDialog({
    title: "Find schedules",
    description: `Conflict-free mixes of sections for ${plural(items.length, "course")}${pv.saved.length ? ", around the classes you already saved" : ""}. Best first.`,
    wide: true,
    body: html`<div class="gen-layout"><div class="gen-prefs" id="gen-prefs">${prefsMarkup()}</div><div class="gen-results" id="gen-results" aria-live="polite"></div></div>`,
    footer: html`<span class="left" id="gen-foot"></span><button class="btn" data-close>Cancel</button><button class="btn primary" data-apply disabled>Use this schedule</button>`,
    setup: (root, close) => {
      const resultsEl = root.querySelector("#gen-results");
      const foot = root.querySelector("#gen-foot");
      const apply = root.querySelector("[data-apply]");
      const show = (status) => { resultsEl.innerHTML = String(resultsMarkup(status)); apply.disabled = !results.length; };

      const run = async () => {
        controller?.abort();
        controller = new AbortController();
        const signal = controller.signal;
        S.mutateTerm((ts) => ({ ...ts, preferences: { ...ts.preferences, generator: { ...prefs } } }), { record: false });
        const courses = items.map((item) => ({ courseCreationId: item.courseCreationId, code: item.code, offerings: S.offeringsFor(item.courseCreationId), lockedSectionId: prefs.keepPicked && item.sectionCreationId ? item.sectionCreationId : undefined }));
        const missing = courses.filter((c) => !c.offerings.length);
        if (missing.length === courses.length) { results = []; show({ infeasible: missing.map((c) => ({ code: c.code, reason: "its sections haven't loaded yet" })) }); return; }
        show("running");
        const t0 = performance.now();
        const out = await client.generate({
          courses: courses.filter((c) => c.offerings.length),
          fixed: pv.saved,
          constraints: { daysOff: prefs.daysOff, earliest: prefs.earliest, latest: prefs.latest, openOnly: prefs.openOnly, preferProfessors: prefs.preferProfessors.split(",").map((x) => x.trim()).filter(Boolean) }
        }, { limit: 24, signal });
        if (signal.aborted || !out) return;
        results = out.results || [];
        chosen = 0;
        if (out.infeasible?.length) show({ infeasible: out.infeasible });
        else if (!results.length) show("empty");
        else show();
        foot.textContent = `${results.length ? plural(results.length, "option") : "No options"}${missing.length ? ` · skipped ${missing.map((c) => c.code).join(", ")} (not loaded)` : ""} · ${Math.round(performance.now() - t0)} ms`;
      };

      root.querySelector("#gen-prefs").addEventListener("click", (e) => {
        const day = e.target.closest("[data-day]");
        if (!day) return;
        const d = day.dataset.day;
        prefs.daysOff = prefs.daysOff.includes(d) ? prefs.daysOff.filter((x) => x !== d) : [...prefs.daysOff, d];
        day.setAttribute("aria-pressed", String(prefs.daysOff.includes(d)));
        run();
      });
      root.querySelector("#gen-prefs").addEventListener("change", (e) => {
        const key = e.target.dataset.pref;
        if (!key) return;
        prefs[key] = e.target.type === "checkbox" ? e.target.checked : e.target.value;
        run();
      });
      let profTimer = null;
      root.querySelector('[data-pref="preferProfessors"]').addEventListener("input", (e) => { prefs.preferProfessors = e.target.value; clearTimeout(profTimer); profTimer = setTimeout(run, 400); });
      resultsEl.addEventListener("click", (e) => {
        const pick = e.target.closest("[data-pick]");
        if (!pick) return;
        chosen = Number(pick.dataset.pick);
        resultsEl.querySelectorAll("[data-pick]").forEach((el) => el.setAttribute("aria-pressed", String(Number(el.dataset.pick) === chosen)));
      });
      resultsEl.addEventListener("dblclick", (e) => { if (e.target.closest("[data-pick]")) apply.click(); });
      apply.addEventListener("click", () => {
        const r = results[chosen];
        if (!r) return;
        S.mutatePlan((plan) => r.offerings.reduce((p, o) => addItem(p, o), plan));
        toast({ title: `Option ${chosen + 1} placed`, message: r.reasons.slice(0, 2).join(" · "), tone: "success", action: { label: "Undo", run: S.undo } });
        close(true);
      });
      run();
    }
  }).then(() => controller?.abort());
}
