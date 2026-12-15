// ArcherBot, app side. The language model only turns a message into a small
// JSON command (see supabase/functions/archerbot). Everything factual is done
// here against the student's real data: prerequisite-aware course choice,
// conflict-free sections, live slots, delay estimates. The model's output is
// validated before use, so prompt-injected text can't make the app do anything
// beyond showing a schedule draft, a section list or a progress report, and
// drafts are only ever added as NEW plans.
import { runGenerator } from "./generator.mjs";
import { search } from "./search.mjs";
import { courseKind, describeDelay } from "./progress.mjs";
import { DAYS } from "./schedule.mjs";

export const KINDS = ["major", "ge", "lc", "elective", "pe", "nstp"];
const WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const INTENTS = new Set(["build_schedule", "find_sections", "progress_report", "answer", "off_topic"]);
export const REFUSAL = "I can only help with DLSU classes, schedules and planning. Try asking for a schedule, open sections, or how you're tracking.";
const norm = (code) => String(code || "").toUpperCase().replace(/[^A-Z0-9-]/g, "");

// ----------------------------------------------------------------- input
/** Questions answered instantly without the model. */
export function localIntent(text) {
  const t = String(text || "").toLowerCase();
  if (/\b(delay|delayed|behind|late|on track|on time|graduat|how far)\b/.test(t) && t.length < 140) return "progress_report";
  return "";
}

const clock = (v) => {
  const m = String(v ?? "").match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]), min = Number(m[2]);
  return h <= 23 && min <= 59 ? `${String(h).padStart(2, "0")}:${m[2]}` : null;
};
const list = (v, allowed, max = 12) => [...new Set((Array.isArray(v) ? v : []).map(String).filter((x) => !allowed || allowed.includes(x)))].slice(0, max);
const codes = (v, known, max = 12) => [...new Set((Array.isArray(v) ? v : []).map(norm).filter((c) => c && (!known || known(c))))].slice(0, max);
const modality = (v) => (["online", "onsite", "hybrid"].includes(v) ? v : null);
const words = (v, max = 4) => (Array.isArray(v) ? v : []).filter((x) => typeof x === "string" && !/^(null|none|undefined|any)$/i.test(x.trim())).map((x) => String(x).replace(/[^\p{L}\s.'-]/gu, "").trim().slice(0, 40)).filter(Boolean).slice(0, max);

/** Plain text only: no markup, links or control characters; short. */
export function cleanReply(text, max = 600) {
  return String(text || "")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "")
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/[<>`*_#]/g, "")
    .replace(/\s+\n/g, "\n")
    .trim()
    .slice(0, max);
}

/**
 * Validates the model's command. `userText` gates `include` (only codes the
 * student actually typed are forced in); `known(code)` drops invented codes.
 */
export function sanitizeCommand(raw, { userText = "", known = null } = {}) {
  const cmd = raw && typeof raw === "object" ? raw : {};
  const intent = INTENTS.has(cmd.intent) ? cmd.intent : "off_topic";
  const typed = new Set((String(userText).toUpperCase().match(/\b[A-Z]{2,6}-?\d{0,4}[A-Z]?\b/g) || []).map(norm));
  const s = cmd.schedule && typeof cmd.schedule === "object" ? cmd.schedule : {};
  const f = cmd.search && typeof cmd.search === "object" ? cmd.search : {};
  const units = Number(s.units);
  const maxDays = Number(s.max_days);
  return {
    intent,
    reply: intent === "off_topic" ? REFUSAL : cleanReply(cmd.reply),
    schedule: {
      units: Number.isFinite(units) && units >= 3 ? Math.min(24, Math.round(units)) : null,
      kinds: list(s.kinds, KINDS),
      preferKinds: list(s.prefer_kinds, KINDS),
      include: codes(s.include, known).filter((c) => typed.has(c)),
      exclude: codes(s.exclude, known, 30),
      modality: modality(s.modality),
      days: list(s.days, WEEK),
      maxDays: Number.isFinite(maxDays) && maxDays >= 1 && maxDays <= 6 ? Math.round(maxDays) : null,
      earliest: clock(s.earliest),
      latest: clock(s.latest),
      openOnly: s.open_only !== false,
      preferProfs: words(s.prefer_profs),
      avoidProfs: words(s.avoid_profs)
    },
    search: {
      codes: codes(f.codes, known),
      kinds: list(f.kinds, KINDS),
      scope: f.scope === "all" ? "all" : "mine",
      modality: modality(f.modality),
      days: list(f.days, WEEK),
      earliest: clock(f.earliest),
      latest: clock(f.latest),
      openOnly: f.open_only !== false,
      professor: words([f.professor], 1)[0] || ""
    }
  };
}

/** Compact, data-only description of the student for the model (no IDs, no names). */
export function buildContext({ termLabel = "", maxUnits = 0, analysis = null, offered = () => false, courseName = () => "", plan = null, saved = [] } = {}) {
  const lines = [`Planning for: ${termLabel || "next term"}. Unit limit: ${maxUnits || "not set (enlistment caps at 21)"}.`];
  if (analysis) {
    const d = analysis.delay;
    lines.push(`Standing: ${d.earned} of ${d.required} units earned, ${d.doneTerms} terms done${d.inProgress ? `, ${d.inProgressUnits} units in progress now` : ""}, ${d.totalTerms / 3}-year program.`);
    const avail = analysis.available.filter((c) => offered(c.code));
    const notOffered = analysis.available.filter((c) => !offered(c.code));
    lines.push(`Still needed, prerequisites met, offered this term (code kind units name): ${avail.slice(0, 60).map((c) => `${c.code} ${c.kind} ${c.units} ${String(courseName(c.code) || c.name || "").slice(0, 28)}${c.status === "failed" ? " (failed before)" : ""}`).join("; ") || "none"}`);
    if (notOffered.length) lines.push(`Still needed but not offered this term: ${notOffered.slice(0, 30).map((c) => c.code).join(", ")}`);
    if (analysis.locked.length) lines.push(`Locked (prerequisite missing): ${analysis.locked.slice(0, 25).map((c) => `${c.code} needs ${c.missing.map((m) => m.code).join("+")}`).join("; ")}`);
    if (analysis.taking.length) lines.push(`Taking now: ${analysis.taking.map((c) => c.code).join(", ")}`);
  } else lines.push("Curriculum: not loaded.");
  if (saved.length) lines.push(`Already saved in Archers Hub for that term: ${saved.map((o) => `${o.code} ${o.section}`).join(", ")}`);
  if (plan?.items?.length) lines.push(`Current plan "${String(plan.name).slice(0, 30)}": ${plan.items.map((i) => `${i.code}${i.section ? ` ${i.section}` : ""}`).join(", ")}`);
  return lines.join("\n").replace(/<\/?student_data>/gi, "").slice(0, 7000);
}

// --------------------------------------------------------------- schedule
const genConstraints = (spec) => ({
  daysOff: spec.days.length ? DAYS.filter((d) => !spec.days.includes(d)) : ["Sun"],
  earliest: spec.earliest || "",
  latest: spec.latest || "",
  modality: spec.modality === "online" ? "online" : spec.modality === "onsite" ? "f2f" : "",
  openOnly: spec.openOnly,
  avoidProfessors: spec.avoidProfs,
  preferProfessors: spec.preferProfs
});

/**
 * Picks courses (prerequisites met, priorities: named > failed retakes > longest
 * prerequisite chains > courses that unlock others) and conflict-free sections.
 * deps: { analysis, courseByCode(code) -> catalog course, offeringsFor(courseId), saved, unitCap }
 */
export function draftSchedule(spec, { analysis, courseByCode, offeringsFor, saved = [], unitCap = 0, timeBudgetMs = 1500 } = {}) {
  const started = Date.now();
  const notes = [];
  const typical = analysis ? Math.round(Math.min(18, Math.max(12, analysis.delay.typicalLoad))) : 15;
  const target = spec.units || (unitCap ? Math.min(unitCap, typical) : typical);
  if (spec.units && spec.units > 21) notes.push(`${spec.units} units is above the 21-unit enlistment cap; overloads need your Associate Dean's approval.`);
  else if (spec.units && unitCap && spec.units > unitCap) notes.push(`${spec.units} units is over your ${unitCap}-unit limit in Settings.`);
  const constraints = genConstraints(spec);
  const savedIds = new Set(saved.map((o) => String(o.courseCreationId)));
  const savedUnits = saved.reduce((n, o) => n + (Number(o.credits) || 0), 0);
  const kindSet = new Set(spec.kinds);
  const prefer = new Set(spec.preferKinds);
  const excluded = new Set(spec.exclude);

  const toCandidate = (code, info, required) => {
    const course = courseByCode(code);
    if (!course) { if (required) notes.push(`${code} isn't offered this term.`); return null; }
    if (savedIds.has(String(course.courseCreationId))) return null;
    let offerings = offeringsFor(course.courseCreationId);
    if (spec.modality === "hybrid") offerings = offerings.filter((o) => o.modality === "Hybrid");
    if (!offerings.length) { if (required) notes.push(`${code} has no ${spec.modality || ""} sections this term.`.replace("  ", " ")); return null; }
    const units = Number(course.credits) || info?.units || Number(offerings[0].credits) || 3;
    return { code, courseCreationId: String(course.courseCreationId), name: course.name || info?.name || "", units, offerings, required, info, kind: info?.kind || courseKind({ code }) };
  };

  const candidates = [];
  const seen = new Set();
  for (const code of spec.include) {
    const info = analysis?.byCode.get(code);
    if (info && info.state === "locked") { notes.push(`${code} needs ${info.missing.map((m) => m.code).join(" and ")} first.`); continue; }
    if (info && (info.status === "passed" || info.status === "registered")) { notes.push(`${code} is already ${info.status === "passed" ? "passed" : "in progress"}.`); continue; }
    const c = toCandidate(code, info, true);
    if (c) { candidates.push(c); seen.add(code); }
  }
  for (const info of analysis?.available || []) {
    if (seen.has(info.code) || excluded.has(info.code)) continue;
    if (kindSet.size && !kindSet.has(info.kind)) continue;
    const c = toCandidate(info.code, info, false);
    if (c) { candidates.push(c); seen.add(info.code); }
  }
  const score = (c) => (c.required ? 1e6 : 0) + (prefer.has(c.kind) ? 1e5 : 0) + (c.info?.status === "failed" ? 1e4 : 0) + (c.info?.chain || 0) * 100 + (c.info?.unlocks || 0) * 10;
  candidates.sort((a, b) => score(b) - score(a) || a.code.localeCompare(b.code));
  if (!analysis) notes.push("Your curriculum isn't loaded, so prerequisites weren't checked.");

  const asGen = (c) => ({ courseCreationId: c.courseCreationId, code: c.code, offerings: c.offerings });
  const chosen = [];
  let units = 0;
  for (const cand of candidates) {
    if (Date.now() - started > timeBudgetMs) break;
    if (units >= target) break;
    if (chosen.includes(cand)) continue;
    const group = [cand, ...(cand.info?.coreqWith || []).map((code) => candidates.find((c) => c.code === code)).filter((c) => c && !chosen.includes(c))];
    if ((cand.info?.coreqWith || []).length && group.length === 1 && !cand.info.coreqWith.every((code) => chosen.some((c) => c.code === code))) continue;
    const add = group.reduce((n, c) => n + c.units, 0);
    if (units + add > target && !cand.required) continue;
    const test = runGenerator({ courses: [...chosen, ...group].map(asGen), fixed: saved, constraints }, { limit: 1, timeBudgetMs: 90, nodeBudget: 200000 });
    if (test.results.length) { chosen.push(...group); units += add; }
    else if (cand.required) notes.push(`${cand.code} doesn't fit: ${test.infeasible.find((x) => x.code === cand.code)?.reason || "it clashes with your other picks"}.`);
  }
  if (!chosen.length) return { options: [], courses: [], units: 0, target, notes: notes.length ? notes : [candidates.length ? "No conflict-free mix fits those limits. Try allowing more days or times." : kindSet.size ? "None of those courses are open to you this term." : "No courses you can take are offered this term."] };

  const final = runGenerator({ courses: chosen.map(asGen), fixed: saved, constraints }, { limit: 4, timeBudgetMs: 400 });
  let options = final.results;
  if (spec.maxDays) {
    const within = options.filter((r) => r.stats.campusDays + r.stats.onlineDays <= spec.maxDays);
    if (within.length) options = within;
    else notes.push(`Couldn't keep it to ${spec.maxDays} day${spec.maxDays === 1 ? "" : "s"} with these courses.`);
  }
  if (units < target && units + savedUnits < target) notes.push(`Only ${units} of ${target} units fit your limits.`);
  return {
    options: options.map((r) => ({ offerings: r.offerings, reasons: r.reasons, stats: r.stats })),
    courses: chosen.map((c) => ({ code: c.code, name: c.name, units: c.units, kind: c.kind, courseCreationId: c.courseCreationId })),
    units,
    target,
    notes
  };
}

// --------------------------------------------------------------- sections
/** Courses + matching sections for a find request. remaining: code -> status map. */
export function findSections(spec, { index, remaining = new Map(), kindOf = (code) => courseKind({ code }) } = {}) {
  const offeringFilters = {
    modality: spec.modality === "online" ? "online" : spec.modality === "onsite" ? "f2f" : spec.modality === "hybrid" ? "hybrid" : "",
    onlyDays: spec.days.length ? spec.days : undefined,
    earliest: spec.earliest || undefined,
    latest: spec.latest || undefined,
    slots: spec.openOnly ? "open" : "",
    professor: spec.professor || undefined
  };
  const run = (scope) => {
    const filters = { ...offeringFilters, ...(scope === "mine" && remaining.size ? { curriculum: remaining, curriculumMode: "only" } : { curriculum: remaining }) };
    const queries = spec.codes.length ? spec.codes : [""];
    const seenIds = new Set();
    const out = [];
    for (const q of queries) {
      for (const r of search(index, q, { limit: 400, filters }).courses) {
        const id = String(r.course.courseCreationId);
        if (seenIds.has(id)) continue;
        if (spec.codes.length && !spec.codes.includes(String(r.course.code).toUpperCase())) continue;
        if (spec.kinds.length && !spec.kinds.includes(kindOf(r.course.code))) continue;
        if (r.status === "locked" && scope === "mine") continue;
        seenIds.add(id);
        out.push(r);
      }
    }
    return out;
  };
  let scope = spec.scope;
  let results = run(scope);
  let widened = false;
  if (!results.length && scope === "mine" && !spec.codes.length) { results = run("all"); scope = "all"; widened = results.length > 0; }
  results.sort((a, b) => b.offerings.reduce((n, o) => n + Math.max(0, o.slots || 0), 0) - a.offerings.reduce((n, o) => n + Math.max(0, o.slots || 0), 0));
  return { results, scope, widened, sections: results.reduce((n, r) => n + r.offerings.length, 0), filters: offeringFilters };
}

/** One factual sentence the app adds after the model's reply. */
export function summarize(kind, data) {
  if (kind === "build") {
    if (!data.options.length) return data.notes[0] || "Nothing fits those limits.";
    return `Here’s a ${data.units}-unit draft${data.options.length > 1 ? ` with ${data.options.length} options` : ""}.`;
  }
  if (kind === "find") {
    if (!data.results.length) return "No sections match right now.";
    return `${data.results.length} course${data.results.length === 1 ? "" : "s"} · ${data.sections} section${data.sections === 1 ? "" : "s"}${data.widened ? " (none are in your curriculum)" : ""}.`;
  }
  if (kind === "progress") return data ? describeDelay(data.delay) : "Your curriculum isn't loaded yet.";
  return "";
}
