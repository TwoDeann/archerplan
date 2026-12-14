// Progress: curriculum standing, and what can be taken next term.
import { html, raw, icon, patch, delegate, $, toast, plural, readFileAsBase64 } from "../ui/dom.mjs";
import * as S from "../app/store.mjs";
import { api } from "../bridge.mjs";
import { termLabel } from "../core/terms.mjs";
import { addByCode } from "./plan.mjs";

const local = { tab: "next", query: "", flowchart: null };
const STATUS = { passed: ["Passed", "accent"], registered: ["Taking now", ""], failed: ["Failed", "danger"], "not-taken": ["Not taken", ""] };

export function mountProgress(root) {
  root.innerHTML = String(html`<div class="page">
    <div class="page-head" id="progress-head"></div>
    <div id="progress-bar"></div>
    <div class="card" id="grad-card" hidden></div>
    <div class="filters-bar" id="progress-filters"></div>
    <div id="progress-table"></div>
    <div class="card" id="flowchart-card"></div>
  </div>`);
  const off = delegate(root, "click", {
    tab: (e, el) => { local.tab = el.dataset.value; update(S.getState()); },
    add: (e, el) => addByCode(el.dataset.code, { select: true }),
    years: (e, el) => S.updateSettings({ degreeYears: Number(el.dataset.value) }),
    reload: () => S.loadCurriculum(true),
    "pick-file": () => $("#flowchart-file", root).click(),
    "add-all": () => { for (const code of local.flowchart?.offered || []) addByCode(code, { select: false }); toast({ title: "Added to your plan", tone: "success" }); }
  });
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
    patch($("#progress-head", root), html`<div><h1>Progress</h1><p>Your curriculum from Archers Hub. Courses you're taking now (${termLabel(S.currentTerm(s))}) count as in progress, never as next-term plans.</p></div><button class="btn ghost sm" data-action="reload">${cur.loading ? html`<span class="spinner"></span>` : icon("refresh", "sm")} Refresh</button>`);
    if (!data) {
      patch($("#progress-bar", root), cur.loading ? html`<div class="card card-body" style="padding:16px"><span class="skeleton" style="height:14px;width:40%"></span><span class="skeleton" style="height:8px"></span></div>` : html`<div class="empty">${icon("cap")}<h3>${cur.error ? "Couldn't load your curriculum" : "Curriculum not loaded"}</h3><p>${cur.error || ""}</p><button class="btn" data-action="reload">Try again</button></div>`);
      patch($("#progress-filters", root), "");
      patch($("#progress-table", root), "");
    } else {
      const sum = data.summary || {};
      const pct = sum.required ? Math.min(100, Math.round((sum.earned / sum.required) * 100)) : 0;
      patch($("#progress-bar", root), html`<div class="card" style="padding:16px;display:flex;flex-direction:column;gap:10px"><div style="display:flex;justify-content:space-between;align-items:baseline;gap:12px;flex-wrap:wrap"><span><strong class="num" style="font-size:18px">${sum.earned ?? "?"}</strong> <span class="muted">of <span class="num">${sum.required ?? "?"}</span> units earned</span></span><span class="muted num">${pct}%${sum.currentTermUnits ? ` · ${sum.currentTermUnits} units in progress` : ""}${sum.completedTerms ? ` · ${plural(sum.completedTerms, "term")} done` : ""}</span></div><div class="progress" style="height:8px"><i style="transform:scaleX(${pct / 100})"></i></div></div>`);
      const courses = data.courses || [];
      const grad = $("#grad-card", root);
      grad.hidden = false;
      patch(grad, gradMarkup(s, sum, courses));
      const nextList = courses.filter((c) => c.eligible && (c.status === "not-taken" || c.status === "failed"));
      const tabs = [["next", `Can take next (${nextList.length})`], ["registered", "Taking now"], ["passed", "Passed"], ["all", "All"]];
      patch($("#progress-filters", root), html`<div class="segmented" role="group">${tabs.map(([v, l]) => html`<button aria-pressed="${local.tab === v}" data-action="tab" data-value="${v}">${l}</button>`)}</div>`);
      const list = local.tab === "next" ? nextList : local.tab === "all" ? courses : courses.filter((c) => c.status === local.tab);
      const planned = new Set((S.activePlan(s)?.items || []).map((i) => String(i.code).toUpperCase()));
      patch($("#progress-table", root), list.length ? html`<div class="table-wrap"><table class="data"><thead><tr><th>Code</th><th>Course</th><th>Units</th><th>Status</th><th>Prerequisites</th><th></th></tr></thead><tbody>${list.map((c) => {
        const offered = S.findCourseByCode(c.code, s);
        const [label, tone] = STATUS[c.status] || [c.status, ""];
        return html`<tr><td class="code">${c.code}</td><td class="wrap">${c.name}</td><td class="num">${c.credits ?? ""}</td><td><span class="badge ${tone}">${label}${c.grade && c.status === "passed" ? ` · ${c.grade}` : ""}</span></td><td class="wrap faint">${c.prerequisiteText || (c.prerequisites || []).join(", ") || "None"}</td><td style="text-align:right">${c.status === "not-taken" || c.status === "failed" ? planned.has(String(c.code).toUpperCase()) ? html`<span class="badge accent">In plan</span>` : offered ? html`<button class="btn sm" data-action="add" data-code="${c.code}">${icon("plus", "sm")} Add</button>` : html`<span class="faint" style="font-size:12px">Not offered next term</span>` : ""}</td></tr>`;
      })}</tbody></table></div>` : html`<div class="empty"><p>Nothing here.</p></div>`);
    }
    const f = local.flowchart;
    patch($("#flowchart-card", root), html`<div class="card-head"><h2>Import a flowchart</h2><input type="file" id="flowchart-file" accept=".pdf,.png,.jpg,.jpeg,.xlsx,.csv,.txt" hidden /><button class="btn sm" data-action="pick-file">${icon("upload", "sm")} Choose file</button></div>
      <div class="card-body"><p class="muted">Got your program's flowchart as a PDF or image? ArcherPlan reads the course codes so you can add next term's ones in one go.</p>
      ${f?.loading ? html`<p><span class="spinner"></span> Reading ${f.name}…</p>` : f ? f.ok ? html`<p>${plural(f.codes.length, "course code")} found in ${f.name}; ${f.offered.length} offered in ${termLabel(S.targetTerm(s))}.</p>${f.offered.length ? html`<div class="suggestions" style="padding:0">${f.offered.slice(0, 30).map((c) => html`<button class="chip" data-action="add" data-code="${c}">${icon("plus")}${c}</button>`)}</div>` : ""}` : html`<div class="notice warn">${icon("warn")}<span>${f.message || "Couldn't read that file."}</span></div>` : ""}</div>`);
  }
  return { update, unmount: off };
}

/** Will the remaining units and prerequisite chain fit in the remaining terms? */
function gradMarkup(s, sum, courses) {
  const years = Number(s.settings.degreeYears) || 4;
  const totalTerms = Math.round(years * 3);
  const done = Number(sum.completedTerms) || 0;
  const inProgress = Number(sum.currentTermUnits) > 0 ? 1 : 0;
  const remainingTerms = Math.max(0, totalTerms - done - inProgress);
  const remainingUnits = Math.max(0, (Number(sum.required) || 0) - (Number(sum.earned) || 0) - (Number(sum.currentTermUnits) || 0));
  const perTerm = remainingTerms ? Math.ceil(remainingUnits / remainingTerms) : remainingUnits;
  const open = new Map(courses.filter((c) => c.status === "not-taken" || c.status === "failed").map((c) => [String(c.code).toUpperCase(), c]));
  const memo = new Map();
  const depth = (code, seen = new Set()) => {
    if (memo.has(code)) return memo.get(code);
    if (seen.has(code)) return 1;
    seen.add(code);
    const c = open.get(code);
    const d = 1 + Math.max(0, ...((c?.prerequisites || []).map((p) => String(p).toUpperCase()).filter((p) => open.has(p)).map((p) => depth(p, seen))));
    memo.set(code, d);
    return d;
  };
  let chain = 0, chainEnd = "";
  for (const code of open.keys()) { const d = depth(code); if (d > chain) { chain = d; chainEnd = code; } }
  const unitsOk = perTerm <= 21;
  const chainOk = chain <= remainingTerms;
  const ok = unitsOk && chainOk;
  const seg = html`<div class="segmented" role="group" aria-label="Degree length">${[3, 3.5, 4, 4.5, 5].map((y) => html`<button aria-pressed="${years === y}" data-action="years" data-value="${y}">${y} yrs</button>`)}</div>`;
  if (!remainingUnits) return html`<div class="card-head"><h2>Graduation check</h2>${seg}</div><div class="card-body"><p>All required units are earned or in progress.</p></div>`;
  return html`<div class="card-head"><h2>Graduation check</h2>${seg}</div><div class="card-body">
    <div class="notice ${ok ? "accent" : "warn"}">${icon(ok ? "check" : "warn")}<span>${ok ? `On track for ${years} years.` : `${years} years looks tight.`} You need about <strong class="num">${perTerm}</strong> units a term for the next ${plural(remainingTerms, "term")}${unitsOk ? "" : ", over the 21-unit term limit"}.${chain ? ` Your longest prerequisite chain left is ${plural(chain, "term")}${chainEnd ? ` (ending at ${chainEnd})` : ""}${chainOk ? "" : ", longer than the terms you have left"}.` : ""}</span></div>
    <p class="faint" style="font-size:12px">Assumes three regular terms a year. Counts ${plural(done, "finished term")}${inProgress ? " plus the current one" : ""}.</p></div>`;
}
