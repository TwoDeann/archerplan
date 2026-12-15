// Curriculum progress with real prerequisite rules (DLSU):
//   H  hard prerequisite: must have PASSED it
//   S  soft prerequisite: must have TAKEN it (passed, failed or withdrawn)
//   C  co-requisite: passed, taking it now, or taken in the same term
// Courses the student is taking now count as "will be done" for next term's
// planning (flagged `pending`, since they still have to pass).

const norm = (code) => String(code || "").toUpperCase().replace(/[^A-Z0-9-]/g, "");
const CODE_RE = /\b(?:[A-Z]{2,6}\d{1,4}[A-Z]?|[A-Z]{6,8}|[A-Z]{2,5}-[A-Z]{2,5}\d)\b/g;
const NOT_CODES = new Set(["PREREQ", "PREREQS", "COREQ", "COREQS", "REQUISITE", "PASSED", "TAKEN", "STANDING", "NONE"]);

/** "major" | "ge" | "lc" | "elective" | "pe" | "nstp" */
export function courseKind(course) {
  const code = norm(course?.code);
  const group = String(course?.group || "").toLowerCase(); // the portal's own course type, when it sends one
  if (code.startsWith("NSTP") || /\bnstp\b|national service/.test(group)) return "nstp";
  if (/^(PE|GEPE|GEFTWEL|GESPORT|GEDANCE|GETRACK|GEOUTDR|GEPHYED|PATHFIT)/.test(code) || /physical ed|\bpe\b|pathfit/.test(group)) return "pe";
  if (/general ed|\bge\b/.test(group)) return "ge";
  if (/lasallian|\blc\b/.test(group)) return "lc";
  if (/elective/.test(group) || course?.category === "elective" || course?.category === "global-elective") return "elective";
  if (code.startsWith("GE")) return "ge";
  if (/^(LC|LAS)/.test(code)) return "lc";
  if (/^SAS\d/.test(code) || course?.category === "additional") return "other";
  return "major";
}

export const KIND_LABEL = { major: "Major", ge: "GE", lc: "Lasallian core", elective: "Elective", pe: "PE", nstp: "NSTP", other: "Other" };

function typeOf(text) {
  if (/\bco[\s-]?req|\(c\)|\bc\s*[:=-]|coreq/i.test(text)) return "C";
  if (/\bsoft\b|\(s\)|\bs\s*[:=-]/i.test(text)) return "S";
  return "H";
}

/** Requisites of a curriculum course as [{ code, type }]. Unknown types count as hard (safer). */
export function parseRequisites(course) {
  if (Array.isArray(course?.requisites) && course.requisites.length) {
    return course.requisites.map((r) => ({ code: norm(r.code), type: ["H", "S", "C"].includes(r.type) ? r.type : "H" })).filter((r) => r.code);
  }
  const out = new Map();
  const text = String(course?.prerequisiteText || "");
  for (const part of text.split(/[,;\n/]|\band\b/i)) {
    const codes = part.toUpperCase().match(CODE_RE) || [];
    for (const code of codes) if (!NOT_CODES.has(code) && !out.has(norm(code))) out.set(norm(code), typeOf(part.replace(code, " ")));
  }
  for (const code of course?.prerequisites || []) if (!out.has(norm(code))) out.set(norm(code), "H");
  out.delete(norm(course?.code));
  return [...out].map(([code, type]) => ({ code, type }));
}

/**
 * analyzeProgress(curriculumData, { degreeYears, maxLoad, sameTerm })
 *   sameTerm: codes planned together (co-requisites satisfied by taking both).
 * -> { byCode, available, locked, taking, delay }
 */
export function analyzeProgress(data, { degreeYears = 4, maxLoad = 21, sameTerm = [] } = {}) {
  const courses = (data?.courses || []).filter((c) => norm(c.code));
  const byCode = new Map();
  for (const c of courses) {
    const code = norm(c.code);
    const prev = byCode.get(code);
    // A code listed twice (e.g. failed then passed) keeps its best status.
    const rank = { passed: 3, registered: 2, failed: 1, "not-taken": 0 };
    if (!prev || (rank[c.status] ?? 0) > (rank[prev.status] ?? 0)) byCode.set(code, { ...c, code, kind: courseKind(c), units: Number(c.credits) || 0, reqs: parseRequisites(c) });
  }
  const planned = new Set(sameTerm.map(norm));
  const statusOf = (code) => byCode.get(code)?.status;
  const satisfied = (req) => {
    const st = statusOf(req.code);
    if (st === undefined) return { ok: true, unknown: true }; // not in this curriculum: can't verify
    if (req.type === "H") return st === "passed" ? { ok: true } : st === "registered" ? { ok: true, pending: true } : { ok: false };
    if (req.type === "S") return st === "passed" || st === "failed" ? { ok: true } : st === "registered" ? { ok: true, pending: true } : { ok: false };
    return st === "passed" || st === "registered" || planned.has(req.code) ? { ok: true, pending: st !== "passed" } : { ok: false, coreq: true };
  };

  const remaining = [...byCode.values()].filter((c) => c.status === "not-taken" || c.status === "failed");
  const remainingSet = new Set(remaining.map((c) => c.code));
  for (const c of byCode.values()) {
    c.missing = [];
    c.pendingOn = [];
    c.coreqWith = [];
    if (c.status === "passed" || c.status === "registered") continue;
    for (const req of c.reqs) {
      const r = satisfied(req);
      if (r.pending) c.pendingOn.push(req.code);
      if (r.ok) continue;
      // An unmet co-requisite that can itself be taken now means "take them together".
      if (r.coreq && remainingSet.has(req.code)) c.coreqWith.push(req.code);
      else c.missing.push(req);
    }
  }
  // A co-requisite partner that is itself locked locks this course too.
  let changed = true;
  while (changed) {
    changed = false;
    for (const c of remaining) for (const partner of c.coreqWith) {
      const p = byCode.get(partner);
      if (p?.missing.length && !c.missing.some((m) => m.code === partner)) { c.missing.push({ code: partner, type: "C" }); changed = true; }
    }
  }
  for (const c of remaining) c.state = c.missing.length ? "locked" : "available";

  // Longest chain of remaining courses (terms needed, sequential via H/S; C adds no term).
  const depthMemo = new Map();
  const depth = (code, trail = new Set()) => {
    if (depthMemo.has(code)) return depthMemo.get(code);
    const c = byCode.get(code);
    if (!c || !remainingSet.has(code) || trail.has(code)) return { n: 0, path: [] };
    trail.add(code);
    let best = { n: 0, path: [] };
    for (const req of c.reqs) {
      if (!remainingSet.has(req.code)) continue;
      const d = depth(req.code, trail);
      const n = req.type === "C" ? d.n - 1 : d.n;
      if (n > best.n) best = { n, path: d.path };
    }
    trail.delete(code);
    const out = { n: best.n + 1, path: [...best.path, code] };
    depthMemo.set(code, out);
    return out;
  };
  let chain = { n: 0, path: [] };
  for (const code of remainingSet) { const d = depth(code); if (d.n > chain.n) chain = d; }
  const unlocks = new Map();
  for (const c of remaining) for (const req of c.reqs) if (remainingSet.has(req.code)) unlocks.set(req.code, (unlocks.get(req.code) || 0) + 1);
  for (const c of remaining) { c.chain = depth(c.code).n; c.unlocks = unlocks.get(c.code) || 0; }

  // Delay estimate.
  const summary = data?.summary || {};
  const required = Number(summary.required) || [...byCode.values()].reduce((n, c) => n + c.units, 0);
  const earned = Number(summary.earned) || [...byCode.values()].filter((c) => c.status === "passed").reduce((n, c) => n + c.units, 0);
  const taking = [...byCode.values()].filter((c) => c.status === "registered");
  const inProgressUnits = Number(summary.currentTermUnits) || taking.reduce((n, c) => n + c.units, 0);
  const totalTerms = Math.round(Number(degreeYears) * 3) || 12;
  const doneTerms = Number(summary.completedTerms) || 0;
  const inProgress = inProgressUnits > 0 ? 1 : 0;
  const termsLeft = Math.max(0, totalTerms - doneTerms - inProgress);
  const remainingUnits = Math.max(0, required - earned - inProgressUnits);
  const typicalLoad = required ? required / totalTerms : 18;
  const expectedByNow = Math.round(typicalLoad * (doneTerms + inProgress));
  const behindUnits = Math.max(0, Math.round(expectedByNow - earned - inProgressUnits));
  const minTerms = Math.max(chain.n, Math.ceil(remainingUnits / Math.max(12, maxLoad)));
  const paceTerms = Math.max(chain.n, Math.ceil(remainingUnits / Math.max(12, typicalLoad)));
  const delayTerms = Math.max(0, minTerms - termsLeft);
  const unitsPerTerm = termsLeft ? Math.ceil(remainingUnits / termsLeft) : remainingUnits;
  const status = !remainingUnits ? "done" : delayTerms > 0 ? "delayed" : paceTerms > termsLeft || unitsPerTerm > Math.round(typicalLoad) + 2 ? "tight" : "on-track";

  const sortKey = (c) => (c.status === "failed" ? 0 : 1) * 1000 - c.chain * 10 - c.unlocks;
  const available = remaining.filter((c) => c.state === "available").sort((a, b) => sortKey(a) - sortKey(b) || a.code.localeCompare(b.code));
  const locked = remaining.filter((c) => c.state === "locked").sort((a, b) => a.code.localeCompare(b.code));
  return {
    byCode, available, locked, taking,
    delay: { status, delayTerms, termsLeft, totalTerms, doneTerms, inProgress: !!inProgress, required, earned, inProgressUnits, remainingUnits, unitsPerTerm, typicalLoad: Math.round(typicalLoad * 10) / 10, behindUnits, behindTerms: Math.round((behindUnits / typicalLoad) * 10) / 10, chain: chain.n, chainPath: chain.path, minTerms, paceTerms, maxLoad }
  };
}

/** Plain-language one-liner for the delay estimate. */
export function describeDelay(d) {
  if (d.status === "done") return "Every required unit is earned or in progress.";
  const chain = d.chain > 1 ? ` Your longest prerequisite chain (${d.chainPath.join(" → ")}) needs ${d.chain} more terms.` : "";
  if (d.status === "delayed") return `About ${d.delayTerms} term${d.delayTerms === 1 ? "" : "s"} behind: even at ${d.maxLoad} units a term you need ${d.minTerms} terms, and ${d.termsLeft} are left in a ${d.totalTerms / 3}-year plan.${chain}`;
  if (d.status === "tight") return `On time is still possible but tight: about ${d.unitsPerTerm} units a term for the ${d.termsLeft} terms left.${chain}`;
  return `On track: about ${d.unitsPerTerm} units a term for the ${d.termsLeft} terms left.${chain}`;
}
