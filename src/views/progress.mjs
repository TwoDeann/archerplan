// Progress: curriculum standing, and what can be taken next term.
import { html, raw, icon, patch, delegate, $, toast, plural, readFileAsBase64 } from "../ui/dom.mjs";
import * as S from "../app/store.mjs";
import { api } from "../bridge.mjs";
import { termLabel } from "../core/terms.mjs";
import { addByCode, lockBadge } from "./plan.mjs";

const local = { tab: "next", query: "", flowchart: null };
const STATUS = { passed: ["Passed", "accent"], registered: ["Taking now", ""], failed: ["Failed", "danger"], "not-taken": ["Not taken", ""] };

export function mountProgress(root, head) {
  root.innerHTML = String(html`<div class="page">
    <div id="progress-bar"></div>
    <section class="group" id="grad-card" hidden></section>
    <div class="filters-bar" id="progress-filters"></div>
    <div id="progress-table"></div>
    <section class="group" id="flowchart-card"></section>
  </div>`);
  const handlers = {
    tab: (e, el) => { local.tab = el.dataset.value; update(S.getState()); },
    add: (e, el) => addByCode(el.dataset.code, { select: true }),
    years: (e, el) => S.updateSettings({ degreeYears: Number(el.dataset.value) }),
    reload: () => S.loadCurriculum(true),
    "pick-file": () => $("#flowchart-file", root).click(),
    "add-all": () => { for (const code of local.flowchart?.offered || []) addByCode(code, { select: false }); toast({ title: "Added to your plan", tone: "success" }); }
  };
  const off = delegate(root, "click", handlers);
  const offHead = delegate(head, "click", handlers);
  root.addEventListener("change", async (e) => {
    if (e.target.id !== "flowchart-file" || !e.target.files?.[0]) return;
    const file = e.target.files[0];
    local.flowchart = { loading: true, name: file.name };
    update(S.getState());
    const res = await api.parseFlowchart(file.name, file.type, await readFileAsBase64(file));
    const codes = res.codes || res.courses?.map((c) => c.code) || [];
    local.flowchart = { name: file.name, ok: res.ok !== false, message: res.message, codes, offered: codes.filter((c) => S.findCourseByCode(c)) };
    update(S.getState());
  });
  function update(s) {
    const cur = s.curriculum;
    const data = cur.data;
    patch(head, html`<div class="tb-title"><h1>Progress</h1></div><span class="spacer"></span><button class="btn ghost sm icon-only" data-action="reload" aria-label="Refresh" title="Refresh">${cur.loading ? html`<span class="spinner"></span>` : icon("refresh", "sm")}</button>`);
    if (!data) {
      patch($("#progress-bar", root), cur.loading ? html`<section class="group progress-card"><span class="skeleton" style="height:22px;width:30%"></span><span class="skeleton" style="height:6px"></span></section>` : html`<div class="empty"><h3>${cur.error ? "Couldn't load your curriculum" : "Curriculum not loaded"}</h3>${cur.error ? html`<p>${cur.error}</p>` : ""}<button class="btn" data-action="reload">Try again</button></div>`);
      patch($("#progress-filters", root), "");
      patch($("#progress-table", root), "");
    } else {
      const sum = data.summary || {};
      const pct = sum.required ? Math.min(100, Math.round((sum.earned / sum.required) * 100)) : 0;
      patch($("#progress-bar", root), html`<section class="group progress-card"><div class="progress-figures"><span><strong class="num big">${sum.earned ?? "?"}</strong><span class="muted"> / <span class="num">${sum.required ?? "?"}</span> units</span></span><span class="muted num">${pct}%${sum.currentTermUnits ? ` · ${sum.currentTermUnits} in progress` : ""}</span></div><div class="progress"><i style="transform:scaleX(${pct / 100})"></i></div></section>`);
      const courses = data.courses || [];
      const grad = $("#grad-card", root);
      grad.hidden = false;
      const analysis = S.progress(s);
      patch(grad, gradMarkup(s, analysis));
      const nextList = analysis ? analysis.available : [];
      const lockedList = analysis ? analysis.locked : [];
      const tabs = [["next", `Available (${nextList.length})`], ["locked", `Locked (${lockedList.length})`], ["registered", "Taking now"], ["passed", "Passed"], ["all", "All"]];
      patch($("#progress-filters", root), html`<div class="segmented" role="group">${tabs.map(([v, l]) => html`<button aria-pressed="${local.tab === v}" data-action="tab" data-value="${v}">${l}</button>`)}</div>`);
      const list = local.tab === "next" ? nextList : local.tab === "locked" ? lockedList : local.tab === "all" ? courses : courses.filter((c) => c.status === local.tab);
      const planned = new Set((S.activePlan(s)?.items || []).map((i) => String(i.code).toUpperCase()));
      patch($("#progress-table", root), list.length ? html`<div class="table-wrap"><table class="data"><thead><tr><th>Code</th><th>Course</th><th>Units</th><th>Status</th><th>Prerequisites</th><th></th></tr></thead><tbody>${list.map((c) => {
        const offered = S.findCourseByCode(c.code, s);
        const [label, tone] = STATUS[c.status] || [c.status, ""];
        return html`<tr><td class="code">${c.code}</td><td class="wrap">${c.name}</td><td class="num">${c.credits ?? ""}</td><td><span class="badge ${tone}">${label}${c.grade && c.status === "passed" ? ` · ${c.grade}` : ""}</span></td><td class="wrap faint">${reqText(analysis, c)}</td><td style="text-align:right">${c.status === "not-taken" || c.status === "failed" ? analysis?.byCode.get(String(c.code).toUpperCase().replace(/[^A-Z0-9-]/g, ""))?.state === "locked" ? lockBadge(c.code) : planned.has(String(c.code).toUpperCase()) ? html`<span class="badge accent">In plan</span>` : offered ? html`<button class="btn sm" data-action="add" data-code="${c.code}">Add</button>` : html`<span class="faint">Not offered</span>` : ""}</td></tr>`;
      })}</tbody></table></div>` : html`<div class="empty compact"><p>Nothing here</p></div>`);
    }
    const f = local.flowchart;
    patch($("#flowchart-card", root), html`<div class="group-head"><h2>Flowchart</h2><input type="file" id="flowchart-file" accept=".pdf,.png,.jpg,.jpeg,.xlsx,.csv,.txt" hidden /><button class="btn sm" data-action="pick-file">Import…</button></div>
      ${f ? html`<div class="group-body">${f.loading ? html`<p class="muted"><span class="spinner"></span> Reading ${f.name}</p>` : f.ok ? html`<p class="muted">${f.offered.length} of ${plural(f.codes.length, "course")} offered this term</p>${f.offered.length ? html`<div class="suggestions">${f.offered.slice(0, 30).map((c) => html`<button class="chip" data-action="add" data-code="${c}">${icon("plus")}${c}</button>`)}</div>` : ""}` : html`<div class="notice warn">${icon("warn")}<span>${f.message || "Couldn't read that file."}</span></div>`}</div>` : ""}`);
  }
  return { update, unmount() { off(); offHead(); } };
}

const REQ_TYPE = { H: "", S: " (soft)", C: " (co-req)" };
/** Prerequisites with what's still missing marked. */
function reqText(analysis, course) {
  const c = analysis?.byCode.get(String(course.code).toUpperCase().replace(/[^A-Z0-9-]/g, ""));
  const reqs = c?.reqs || [];
  if (!reqs.length) return course.prerequisiteText || "—";
  const missing = new Set((c.missing || []).map((m) => m.code));
  return html`${reqs.map((r, i) => html`${i ? ", " : ""}<span class="${missing.has(r.code) ? "req-missing" : ""}">${r.code}${REQ_TYPE[r.type]}</span>`)}`;
}

/** Graduation outlook from the prerequisite-aware analysis (core/progress.mjs). */
function gradMarkup(s, analysis) {
  const years = Number(s.settings.degreeYears) || 4;
  const seg = html`<div class="segmented" role="group" aria-label="Degree length">${[3, 3.5, 4, 4.5, 5].map((y) => html`<button aria-pressed="${years === y}" data-action="years" data-value="${y}">${y}y</button>`)}</div>`;
  if (!analysis) return "";
  const d = analysis.delay;
  const tone = d.status === "delayed" ? "danger" : d.status === "tight" ? "warn" : "accent";
  const label = { done: "Done", "on-track": "On track", tight: "Tight", delayed: `About ${plural(d.delayTerms, "term")} behind` }[d.status];
  return html`<div class="group-head"><h2>Graduation</h2>${seg}</div><div class="group-body">
    <div class="notice ${tone}">${icon(d.status === "delayed" ? "alert" : d.status === "tight" ? "warn" : "check")}<span><strong>${label}</strong>${d.status === "done" ? "" : html` · ~<strong class="num">${d.unitsPerTerm}</strong> units a term for ${plural(d.termsLeft, "term")}`}</span></div>
    ${d.status === "done" ? "" : html`<div class="grad-stats">
      <span><strong class="num">${d.remainingUnits}</strong><small>units left</small></span>
      <span><strong class="num">${d.termsLeft}</strong><small>terms left</small></span>
      <span><strong class="num">${d.minTerms}</strong><small>terms needed at ${d.maxLoad}</small></span>
      <span title="${d.chainPath.join(" → ")}"><strong class="num">${d.chain}</strong><small>longest prereq chain</small></span>
    </div>${d.chain > 1 ? html`<p class="faint grad-chain">${d.chainPath.join(" → ")}</p>` : ""}`}
  </div>`;
}
