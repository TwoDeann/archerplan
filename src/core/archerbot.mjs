// ArcherBot, app side. The language model only turns a message into a small
// JSON command (see supabase/functions/archerbot). Everything factual is done
// here against the student's real data: prerequisite-aware course choice,
// conflict-free sections, live slots, delay estimates. The model's output is
// validated before use, so prompt-injected text can't make the app do anything
// beyond showing a schedule draft, a section list, a progress report or an
// answer from DLSU's own pages, and drafts are only ever added as NEW plans.
import { runGenerator } from "./generator.mjs";
import { search } from "./search.mjs";
import { courseKind, describeDelay } from "./progress.mjs";
import { toMinutes, formatTime } from "./time.mjs";

export const KINDS = ["major", "ge", "lc", "elective", "pe", "nstp"];
export const KIND_PLURAL = { major: "majors", ge: "GEs", lc: "Lasallian core courses", elective: "electives", pe: "PE courses", nstp: "NSTP courses", other: "other courses" };
const WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const INTENTS = new Set(["build_schedule", "find_sections", "progress_report", "answer", "research", "off_topic"]);
export const REFUSAL = "I can only help with DLSU classes, schedules and planning. Try asking for a schedule, open sections, or how you're tracking.";
const norm = (code) => String(code || "").toUpperCase().replace(/[^A-Z0-9-]/g, "");

// ----------------------------------------------------------------- input
/** Questions answered instantly without the model. */
export function localIntent(text) {
  const t = String(text || "").toLowerCase();
  if (/\b(delay|delayed|behind|late|on track|on time|graduat|how far)\b/.test(t) && t.length < 140 && !/\b(schedule|sched|plan|draft|units?)\b/.test(t)) return "progress_report";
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

/** Plain text only: no markup, links or control characters; short. Keeps [n] citation marks. */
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
  let intent = INTENTS.has(cmd.intent) ? cmd.intent : "off_topic";
  const typed = new Set((String(userText).toUpperCase().match(/\b[A-Z]{2,6}-?\d{0,4}[A-Z]?\b/g) || []).map(norm));
  const s = cmd.schedule && typeof cmd.schedule === "object" ? cmd.schedule : {};
  const f = cmd.search && typeof cmd.search === "object" ? cmd.search : {};
  const units = Number(s.units);
  const maxDays = Number(s.max_days);
  const atLeast = (Array.isArray(s.at_least) ? s.at_least : [])
    .filter((x) => x && KINDS.includes(x.kind) && Number(x.count) >= 1)
    .map((x) => ({ kind: x.kind, count: Math.min(8, Math.round(Number(x.count))) }))
    .filter((x, i, all) => all.findIndex((y) => y.kind === x.kind) === i)
    .slice(0, 3);
  const queries = (Array.isArray(cmd.queries) ? cmd.queries : [])
    .filter((q) => typeof q === "string")
    .map((q) => q.replace(/[^\p{L}\p{N}\s.,'/-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 100))
    .filter((q) => q.length >= 3)
    .slice(0, 3);
  if (intent === "research" && !queries.length) intent = "answer";
  const mod = modality(s.modality);
  return {
    intent,
    reply: intent === "off_topic" ? REFUSAL : cleanReply(cmd.reply),
    queries,
    schedule: {
      units: Number.isFinite(units) && units >= 3 ? Math.min(24, Math.round(units)) : null,
      kinds: list(s.kinds, KINDS),
      preferKinds: list(s.prefer_kinds, KINDS),
      atLeast,
      include: codes(s.include, known).filter((c) => typed.has(c)),
      exclude: codes(s.exclude, known, 30),
      modality: mod,
      preferModality: mod ? null : modality(s.prefer_modality),
      days: list(s.days, WEEK),
      maxDays: Number.isFinite(maxDays) && maxDays >= 1 && maxDays <= 6 ? Math.round(maxDays) : null,
      earliest: clock(s.earliest),
      latest: clock(s.latest),
      timeScope: s.time_scope === "onsite" ? "onsite" : "all",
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
export const isOnline = (o) => (o.meetings || []).length > 0 && o.meetings.every((m) => m.online);
export const isOnsite = (o) => (o.meetings || []).length > 0 && o.meetings.every((m) => !m.online);
const hm = (t) => formatTime(toMinutes(t), { compact: true });
export function windowText(spec) {
  if (spec.earliest && spec.latest) return `${hm(spec.earliest)}–${hm(spec.latest)}`;
  if (spec.earliest) return `from ${hm(spec.earliest)}`;
  if (spec.latest) return `until ${hm(spec.latest)}`;
  return "";
}

/** Returns "" when the section fits the limits, otherwise which limit it breaks. */
function sectionCheck(spec) {
  const lo = spec.earliest ? toMinutes(spec.earliest) : null;
  const hi = spec.latest ? toMinutes(spec.latest) : null;
  const avoid = spec.avoidProfs.map((p) => p.toLowerCase());
  return (o) => {
    const meetings = o.meetings || [];
    if (spec.modality === "online" && !isOnline(o)) return "modality";
    if (spec.modality === "onsite" && !isOnsite(o)) return "modality";
    if (spec.modality === "hybrid" && o.modality !== "Hybrid") return "modality";
    if (spec.days.length && meetings.some((m) => !spec.days.includes(m.day))) return "day";
    const timed = spec.timeScope === "onsite" ? meetings.filter((m) => !m.online) : meetings;
    if (lo !== null && timed.some((m) => toMinutes(m.start) < lo)) return "time";
    if (hi !== null && timed.some((m) => toMinutes(m.end) > hi)) return "time";
    if (spec.openOnly && Number(o.capacity) > 0 && !(o.slots > 0)) return "full";
    const prof = String(o.professor || "").toLowerCase();
    if (avoid.some((p) => p && prof.includes(p))) return "prof";
    return "";
  };
}

function reasonText(reason, spec) {
  const win = windowText(spec);
  return {
    modality: spec.modality === "online" ? "no fully online section" : spec.modality === "onsite" ? "no on-site section" : "no hybrid section",
    day: "no section on the days you picked",
    time: spec.timeScope === "onsite" ? `no online section, and no on-site section ${win}` : `no section ${win}`,
    full: "every section that fits is full",
    prof: "only sections with professors you avoid",
    clash: "clashes with the other picks",
    offered: "not offered this term"
  }[reason] || "no section fits";
}

/**
 * Picks courses and conflict-free sections.
 *   Order: courses you named > "at least N majors" > failed retakes > longest
 *   prerequisite chains > courses that unlock others (> online-friendly when
 *   you prefer online). Co-requisites go in together or not at all.
 * deps: { analysis, courseByCode(code) -> catalog course, offeringsFor(courseId), saved, unitCap }
 * -> { options, courses, units, target, notes, trace, skipped }
 */
export function draftSchedule(spec, { analysis, courseByCode, offeringsFor, saved = [], unitCap = 0, timeBudgetMs = 1800 } = {}) {
  const started = Date.now();
  const notes = [];
  const trace = [];
  const skipped = [];
  const typical = analysis ? Math.round(Math.min(18, Math.max(12, analysis.delay.typicalLoad))) : 15;
  const hardCap = Math.max(spec.units || 0, unitCap || 21);
  const target = spec.units || (unitCap ? Math.min(unitCap, typical) : typical);
  if (spec.units && spec.units > 21) notes.push(`${spec.units} units is above the 21-unit enlistment cap; overloads need your Associate Dean's approval.`);
  else if (spec.units && unitCap && spec.units > unitCap) notes.push(`${spec.units} units is over your ${unitCap}-unit limit in Settings.`);

  const check = sectionCheck(spec);
  const savedIds = new Set(saved.map((o) => String(o.courseCreationId)));
  const savedUnits = saved.reduce((n, o) => n + (Number(o.credits) || 0), 0);
  const kindSet = new Set(spec.kinds);
  const prefer = new Set(spec.preferKinds);
  const excluded = new Set(spec.exclude);
  const focusKinds = new Set([...spec.kinds, ...spec.preferKinds, ...spec.atLeast.map((a) => a.kind)]);

  const skip = (code, kind, reason, text) => { skipped.push({ code, kind, reason, text: text || reasonText(reason, spec) }); return null; };
  const toCandidate = (code, info, required) => {
    const kind = info?.kind || courseKind({ code });
    const course = courseByCode(code);
    if (!course) { if (required) notes.push(`${code} isn't offered this term.`); return skip(code, kind, "offered"); }
    if (savedIds.has(String(course.courseCreationId))) return null;
    const all = offeringsFor(course.courseCreationId);
    if (!all.length) { if (required) notes.push(`${code} has no sections this term.`); return skip(code, kind, "offered"); }
    const counts = {};
    const offerings = all.filter((o) => { const r = check(o); if (r) counts[r] = (counts[r] || 0) + 1; return !r; });
    if (!offerings.length) {
      const reason = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || "";
      if (required) notes.push(`${code} has ${reasonText(reason, spec)}.`);
      return skip(code, kind, reason);
    }
    const units = Number(course.credits) || info?.units || Number(offerings[0].credits) || 3;
    return { code, courseCreationId: String(course.courseCreationId), name: course.name || info?.name || "", units, offerings, required, info, kind, hasOnline: offerings.some(isOnline), hasOnsite: offerings.some(isOnsite) };
  };

  const candidates = [];
  const seen = new Set();
  for (const code of spec.include) {
    const info = analysis?.byCode.get(code);
    if (info && info.state === "locked") { notes.push(`${code} needs ${info.missing.map((m) => m.code).join(" and ")} first.`); continue; }
    if (info && (info.status === "passed" || info.status === "registered")) { notes.push(`${code} is already ${info.status === "passed" ? "passed" : "in progress"}.`); continue; }
    const c = toCandidate(code, info, true);
    seen.add(code);
    if (c) candidates.push(c);
  }
  for (const info of analysis?.available || []) {
    if (seen.has(info.code) || excluded.has(info.code)) continue;
    if (kindSet.size && !kindSet.has(info.kind)) continue;
    seen.add(info.code);
    const c = toCandidate(info.code, info, false);
    if (c) candidates.push(c);
  }
  const modalityBonus = (c) => (spec.preferModality === "online" ? (c.hasOnline ? 30 : 0) : spec.preferModality === "onsite" ? (c.hasOnsite ? 30 : 0) : 0);
  const score = (c) => (c.required ? 1e6 : 0) + (prefer.has(c.kind) ? 1e5 : 0) + (c.info?.status === "failed" ? 1e4 : 0) + (c.info?.chain || 0) * 100 + (c.info?.unlocks || 0) * 10 + modalityBonus(c);
  candidates.sort((a, b) => score(b) - score(a) || a.code.localeCompare(b.code));
  if (!analysis) notes.push("Your curriculum isn't loaded, so prerequisites weren't checked.");

  if (analysis) {
    const avail = analysis.available.filter((c) => !kindSet.size || kindSet.has(c.kind));
    const lockedN = analysis.locked.filter((c) => !kindSet.size || kindSet.has(c.kind)).length;
    trace.push(`Checked your curriculum: ${avail.length} course${avail.length === 1 ? "" : "s"} you can take${lockedN ? `, ${lockedN} locked by prerequisites` : ""}.`);
    const noFit = skipped.filter((s) => s.reason !== "offered").length;
    const notOffered = skipped.filter((s) => s.reason === "offered").length;
    trace.push(`${candidates.length} have sections that fit your limits${noFit ? `, ${noFit} don't` : ""}${notOffered ? `, ${notOffered} aren't offered this term` : ""}.`);
  }

  const weights = spec.preferModality === "online" ? { campusDay: 260, onlineDay: 40, f2fMeeting: 90 } : spec.preferModality === "onsite" ? { onlineDay: 160, onlineMeeting: 90 } : {};
  const constraints = { preferProfessors: spec.preferProfs };
  const asGen = (c) => ({ courseCreationId: c.courseCreationId, code: c.code, offerings: c.offerings });
  const chosen = [];
  let units = 0;
  const tryAdd = (cand, { ignoreTarget = false } = {}) => {
    if (chosen.includes(cand)) return true;
    const partners = (cand.info?.coreqWith || []).map((code) => candidates.find((c) => c.code === code));
    if (partners.some((p) => !p)) return false; // a co-requisite partner can't be scheduled
    const group = [cand, ...partners.filter((p) => !chosen.includes(p))];
    const add = group.reduce((n, c) => n + c.units, 0);
    if (units + add > (ignoreTarget || cand.required ? hardCap : target)) return false;
    const test = runGenerator({ courses: [...chosen, ...group].map(asGen), fixed: saved, constraints, weights }, { limit: 1, timeBudgetMs: 90, nodeBudget: 200000 });
    if (!test.results.length) { skip(cand.code, cand.kind, "clash"); if (cand.required) notes.push(`${cand.code} doesn't fit: it clashes with your other picks.`); return false; }
    chosen.push(...group);
    units += add;
    return true;
  };

  for (const cand of candidates.filter((c) => c.required)) tryAdd(cand);
  for (const { kind, count } of spec.atLeast) {
    let have = chosen.filter((c) => c.kind === kind).length;
    for (const cand of candidates) {
      if (have >= count || Date.now() - started > timeBudgetMs) break;
      if (cand.kind !== kind || chosen.includes(cand)) continue;
      if (tryAdd(cand, { ignoreTarget: true })) have = chosen.filter((c) => c.kind === kind).length;
    }
  }
  for (const cand of candidates) {
    if (Date.now() - started > timeBudgetMs || units >= target) break;
    if (!chosen.includes(cand)) tryAdd(cand);
  }

  // Explain the kinds the student cared about.
  for (const kind of focusKinds) {
    const picked = chosen.filter((c) => c.kind === kind).map((c) => c.code);
    const why = skipped.filter((s) => s.kind === kind && !picked.includes(s.code));
    const locked = (analysis?.locked || []).filter((c) => c.kind === kind);
    const parts = [...why.map((s) => `${s.code} (${s.text})`), ...locked.map((c) => `${c.code} (needs ${c.missing.map((m) => m.code).join(" + ")})`)];
    const label = KIND_PLURAL[kind] || kind;
    trace.push(`${label[0].toUpperCase()}${label.slice(1)}: ${picked.length ? `picked ${picked.join(", ")}` : "none fit"}${parts.length ? `. Left out ${parts.slice(0, 5).join(", ")}${parts.length > 5 ? ` and ${parts.length - 5} more` : ""}` : ""}.`);
    const want = spec.atLeast.find((a) => a.kind === kind)?.count;
    if (want && picked.length < want) notes.push(`Only ${picked.length} of the ${want} ${label} you asked for fit${parts.length ? `: ${parts.slice(0, 3).join(", ")}` : ""}.`);
  }

  if (!chosen.length) {
    if (!notes.length) notes.push(candidates.length ? "No conflict-free mix fits those limits. Try allowing more days or times." : kindSet.size ? "None of those courses have sections that fit your limits this term." : "No courses you can take have sections that fit your limits this term.");
    return { options: [], courses: [], units: 0, target, notes, trace, skipped };
  }

  const final = runGenerator({ courses: chosen.map(asGen), fixed: saved, constraints, weights }, { limit: 3, timeBudgetMs: 400 });
  let options = final.results;
  if (spec.maxDays) {
    const within = options.filter((r) => r.stats.campusDays + r.stats.onlineDays <= spec.maxDays);
    if (within.length) options = within;
    else notes.push(`Couldn't keep it to ${spec.maxDays} day${spec.maxDays === 1 ? "" : "s"} with these courses.`);
  }
  if (units < target && units + savedUnits < target) notes.push(`Only ${units} of ${target} units fit your limits.`);
  const best = options[0];
  if (best && spec.preferModality === "online") {
    const onlineN = best.offerings.filter(isOnline).length;
    trace.push(`${onlineN} of ${best.offerings.length} classes in option 1 are fully online.`);
  }
  trace.push(`Built ${options.length} conflict-free option${options.length === 1 ? "" : "s"} · ${units} units${savedUnits ? ` (+ ${savedUnits} already saved)` : ""}.`);
  return {
    options: options.map((r) => ({ offerings: r.offerings, reasons: r.reasons, stats: r.stats })),
    courses: chosen.map((c) => ({ code: c.code, name: c.name, units: c.units, kind: c.kind, courseCreationId: c.courseCreationId })),
    units,
    target,
    notes,
    trace,
    skipped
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

/** One factual sentence the app shows with a result. `shown` = options actually displayed. */
export function summarize(kind, data, shown) {
  if (kind === "build") {
    if (!data.options.length) return data.notes[0] || "Nothing fits those limits.";
    const n = shown ?? data.options.length;
    return `Here’s a ${data.units}-unit draft${n > 1 ? ` with ${n} options` : ""}.`;
  }
  if (kind === "find") {
    if (!data.results.length) return "No sections match right now.";
    return `${data.results.length} course${data.results.length === 1 ? "" : "s"} · ${data.sections} section${data.sections === 1 ? "" : "s"}${data.widened ? " (none are in your curriculum)" : ""}.`;
  }
  if (kind === "progress") return data ? describeDelay(data.delay) : "Your curriculum isn't loaded yet.";
  return "";
}

/** Short text version of a bot result, sent back as conversation history so follow-ups make sense. */
export function historyText(message) {
  const c = message.card;
  let extra = "";
  if (c?.type === "draft") extra = ` Draft: ${(c.courses || []).map((x) => `${x.code} (${x.kind}${x.online ? ", online" : ""})`).join(", ")}.${c.notes?.length ? ` ${c.notes.join(" ")}` : ""}`;
  else if (c?.type === "sections") extra = ` Found: ${c.courses.map((x) => x.code).join(", ")}.`;
  else if (c?.type === "notes") extra = ` ${c.notes.join(" ")}`;
  return `${message.text || ""}${extra}`.slice(0, 900);
}
