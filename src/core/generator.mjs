// Schedule generator: finds conflict-free combinations of sections for the
// courses in a plan, ranked by the student's preferences.
//
// Speed comes from grouping sections that meet at identical times into one
// "pattern" (explored once), ordering courses by fewest patterns, choosing
// low-penalty patterns first, and pruning branches that already use more class
// days than the worst kept result.
import { toMinutes, formatTime } from "./time.mjs";
import { DAYS } from "./schedule.mjs";

const DEFAULT_WEIGHTS = { campusDay: 120, onlineDay: 45, gapMinute: 0.5, earlyMinute: 0.35, lateMinute: 0.3, fullSection: 220, preferredProf: -30, shortGap: 60, f2fMeeting: 0, onlineMeeting: 0 };

function patternKey(offering) {
  return (offering.meetings || []).map((m) => `${m.day}${m.start}${m.end}${m.online ? "o" : "f"}`).sort().join("|");
}

function fits(offering, c) {
  const meetings = offering.meetings || [];
  if (!meetings.length) return { ok: true };
  if (c.daysOff?.length && meetings.some((m) => c.daysOff.includes(m.day))) return { ok: false, reason: "day" };
  if (c.earliest && meetings.some((m) => toMinutes(m.start) < toMinutes(c.earliest))) return { ok: false, reason: "time" };
  if (c.latest && meetings.some((m) => toMinutes(m.end) > toMinutes(c.latest))) return { ok: false, reason: "time" };
  if (c.modality === "online" && !meetings.every((m) => m.online)) return { ok: false, reason: "modality" };
  if (c.modality === "f2f" && meetings.some((m) => m.online)) return { ok: false, reason: "modality" };
  if (c.openOnly && Number(offering.capacity) > 0 && !(offering.slots > 0)) return { ok: false, reason: "full" };
  const prof = String(offering.professor || "").toLowerCase();
  if (c.avoidProfessors?.some((p) => p && prof.includes(String(p).toLowerCase()))) return { ok: false, reason: "professor" };
  return { ok: true };
}

const REASON_TEXT = { day: "every section meets on a day you want free", time: "every section is outside your time limits", modality: "no section matches your online/on-site choice", full: "every section is full", professor: "only sections with professors you avoid are left" };

function buildCourses(courses, constraints, prefer) {
  const prepared = [];
  const infeasible = [];
  for (const course of courses) {
    let pool = course.offerings || [];
    if (course.lockedSectionId) pool = pool.filter((o) => String(o.sectionCreationId) === String(course.lockedSectionId));
    const reasons = {};
    const candidates = pool.filter((o) => { const f = fits(o, constraints); if (!f.ok) reasons[f.reason] = (reasons[f.reason] || 0) + 1; return f.ok; });
    if (!candidates.length) {
      const top = Object.entries(reasons).sort((a, b) => b[1] - a[1])[0]?.[0];
      infeasible.push({ code: course.code, courseCreationId: course.courseCreationId, reason: pool.length ? REASON_TEXT[top] || "no section fits" : "no sections are offered" });
      continue;
    }
    const groups = new Map();
    for (const offering of candidates) {
      const key = patternKey(offering);
      if (!groups.has(key)) groups.set(key, { key, meetings: (offering.meetings || []).map((m) => ({ day: m.day, s: toMinutes(m.start), e: toMinutes(m.end), online: !!m.online })), sections: [] });
      groups.get(key).sections.push(offering);
    }
    for (const group of groups.values()) {
      group.sections.sort((a, b) => sectionRank(b, prefer) - sectionRank(a, prefer));
      group.best = group.sections[0];
    }
    prepared.push({ course, patterns: [...groups.values()] });
  }
  prepared.sort((a, b) => a.patterns.length - b.patterns.length);
  return { prepared, infeasible };
}

function sectionRank(offering, prefer) {
  const prof = String(offering.professor || "").toLowerCase();
  const preferred = prefer.some((p) => p && prof.includes(p)) ? 1000 : 0;
  const open = Number(offering.capacity) > 0 ? (offering.slots > 0 ? 500 + Math.min(offering.slots, 50) : 0) : 250;
  return preferred + open;
}

function overlaps(meetings, occupied) {
  for (const m of meetings) {
    const list = occupied[m.day];
    if (!list) continue;
    for (const [s, e] of list) if (m.s < e && s < m.e) return true;
  }
  return false;
}

function evaluate(chosen, fixedMeetings, weights, prefer) {
  const perDay = Object.fromEntries(DAYS.map((d) => [d, []]));
  let preferredHits = 0;
  let full = 0;
  const add = (m) => perDay[m.day].push(m);
  fixedMeetings.forEach(add);
  for (const pattern of chosen) {
    pattern.meetings.forEach(add);
    const best = pattern.best;
    if (prefer.length && prefer.some((p) => String(best.professor || "").toLowerCase().includes(p))) preferredHits += 1;
    if (Number(best.capacity) > 0 && !(best.slots > 0)) full += 1;
  }
  let campus = 0, online = 0, gapMinutes = 0, shortGaps = 0, early = 0, late = 0, earliest = 1440, latest = 0, f2fMeetings = 0, onlineMeetings = 0;
  for (const pattern of chosen) for (const m of pattern.meetings) { if (m.online) onlineMeetings += 1; else f2fMeetings += 1; }
  const free = [];
  for (const day of DAYS) {
    const list = perDay[day].sort((a, b) => a.s - b.s);
    if (!list.length) { if (day !== "Sun") free.push(day); continue; }
    if (list.some((m) => !m.online)) campus += 1; else online += 1;
    let end = list[0].e;
    for (let i = 1; i < list.length; i++) {
      const gap = list[i].s - end;
      if (gap > 0) { gapMinutes += gap; if (gap < 10 && !(list[i].online && list[i - 1].online)) shortGaps += 1; }
      end = Math.max(end, list[i].e);
    }
    earliest = Math.min(earliest, list[0].s);
    latest = Math.max(latest, ...list.map((m) => m.e));
    early += Math.max(0, 9 * 60 - list[0].s);
    late += Math.max(0, Math.max(...list.map((m) => m.e)) - 18 * 60);
  }
  const score = campus * weights.campusDay + online * weights.onlineDay + gapMinutes * weights.gapMinute + early * weights.earlyMinute + late * weights.lateMinute + full * weights.fullSection + preferredHits * weights.preferredProf + shortGaps * weights.shortGap + f2fMeetings * weights.f2fMeeting + onlineMeetings * weights.onlineMeeting;
  return { score, stats: { f2fMeetings, onlineMeetings, campusDays: campus, onlineDays: online, daysOff: free, totalGapMinutes: gapMinutes, earliest: earliest === 1440 ? null : earliest, latest: latest || null, fullSections: full } };
}

function reasonsFor(stats) {
  const reasons = [];
  const weekdaysOff = stats.daysOff.filter((d) => d !== "Sat");
  if (weekdaysOff.length) reasons.push(`${weekdaysOff.length > 1 ? weekdaysOff.slice(0, -1).join(", ") + " & " + weekdaysOff.at(-1) : weekdaysOff[0]} free`);
  if (stats.campusDays) reasons.push(`${stats.campusDays} day${stats.campusDays > 1 ? "s" : ""} on campus`);
  if (stats.latest) reasons.push(`Done by ${formatTime(stats.latest)}`);
  if (stats.earliest && stats.earliest >= 9 * 60) reasons.push(`Starts ${formatTime(stats.earliest)} or later`);
  if (stats.totalGapMinutes <= 30) reasons.push("Almost no waiting between classes");
  if (stats.fullSections) reasons.push(`${stats.fullSections} full section${stats.fullSections > 1 ? "s" : ""}`);
  return reasons.slice(0, 4);
}

/**
 * generateSchedules({ courses: [{ courseCreationId, code, offerings, lockedSectionId? }], fixed, constraints, weights }, { limit, signal, onResult, nodeBudget })
 * -> Promise<{ results: Result[], infeasible: [{ code, reason }], explored, complete }>
 */
export async function generateSchedules(input, options = {}) {
  return runGenerator(input, options);
}

export function runGenerator({ courses = [], fixed = [], constraints = {}, weights = {} } = {}, { limit = 30, signal, onResult, nodeBudget = 2000000, timeBudgetMs = 450 } = {}) {
  const w = { ...DEFAULT_WEIGHTS, ...weights };
  const prefer = (constraints.preferProfessors || []).map((p) => String(p).toLowerCase()).filter(Boolean);
  const { prepared, infeasible } = buildCourses(courses, constraints, prefer);
  const fixedMeetings = fixed.flatMap((o) => (o.meetings || []).map((m) => ({ day: m.day, s: toMinutes(m.start), e: toMinutes(m.end), online: !!m.online })));
  if (infeasible.length) return { results: [], infeasible, explored: 0, complete: true };
  const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
  const deadline = now() + timeBudgetMs;
  const occupied = Object.fromEntries(DAYS.map((d) => [d, []]));
  // Per-day running stats for a monotone lower bound: campus/online day cost and
  // early/late penalties can only grow as classes are added.
  const day = Object.fromEntries(DAYS.map((d) => [d, { f2f: 0, online: 0, min: 1440, max: 0 }]));
  const stack = [];
  const addMeeting = (m) => {
    occupied[m.day].push([m.s, m.e]);
    const st = day[m.day];
    stack.push([m.day, st.f2f, st.online, st.min, st.max]);
    if (m.online) st.online += 1; else st.f2f += 1;
    if (m.s < st.min) st.min = m.s;
    if (m.e > st.max) st.max = m.e;
  };
  const undoMeeting = () => {
    const [d, f2f, online, min, max] = stack.pop();
    occupied[d].pop();
    Object.assign(day[d], { f2f, online, min, max });
  };
  for (const m of fixedMeetings) addMeeting(m);
  const dayCost = (st) => (st.f2f ? w.campusDay : st.online ? w.onlineDay : 0) + (st.f2f || st.online ? Math.max(0, 540 - st.min) * w.earlyMinute + Math.max(0, st.max - 1080) * w.lateMinute : 0);
  const bound = () => { let total = 0; for (const d of DAYS) total += dayCost(day[d]); return total; };
  const bonusRoom = prefer.length ? Math.abs(w.preferredProf) * prepared.length : 0;
  const kept = [];
  const seen = new Set();
  const chosen = [];
  let explored = 0;
  let aborted = false;
  const worstKept = () => (kept.length >= limit ? kept[kept.length - 1] : null);

  const visit = (depth) => {
    if (aborted) return;
    if (++explored > nodeBudget || (signal && signal.aborted) || ((explored & 1023) === 0 && now() > deadline)) { aborted = true; return; }
    const worst = worstKept();
    if (worst && bound() - bonusRoom >= worst.score) return;
    if (depth === prepared.length) {
      const { score, stats } = evaluate(chosen, fixedMeetings, w, prefer);
      if (worst && score >= worst.score) return;
      const key = chosen.map((p) => p.key).join("#");
      if (seen.has(key)) return;
      seen.add(key);
      const result = { offerings: chosen.map((p) => p.best), alternatives: chosen.map((p) => p.sections.length - 1), score: Math.round(score), stats, reasons: reasonsFor(stats) };
      let i = kept.findIndex((k) => k.score > score);
      if (i === -1) i = kept.length;
      kept.splice(i, 0, result);
      if (kept.length > limit) kept.pop();
      return;
    }
    const patterns = prepared[depth].patternsActive || prepared[depth].patterns;
    const ordered = [];
    for (const p of patterns) {
      if (overlaps(p.meetings, occupied)) continue;
      let delta = 0;
      for (const m of p.meetings) {
        const st = day[m.day];
        if (!st.f2f && !st.online) delta += m.online ? w.onlineDay : w.campusDay;
        else if (!st.f2f && !m.online) delta += w.campusDay - w.onlineDay;
        delta += Math.max(0, Math.min(st.min, 540) - m.s) * w.earlyMinute * (m.s < 540 ? 1 : 0) + Math.max(0, m.e - Math.max(st.max, 1080)) * w.lateMinute;
      }
      if (Number(p.best.capacity) > 0 && !(p.best.slots > 0)) delta += w.fullSection;
      ordered.push({ p, delta });
    }
    ordered.sort((a, b) => a.delta - b.delta);
    for (const { p } of ordered) {
      for (const m of p.meetings) addMeeting(m);
      chosen.push(p);
      visit(depth + 1);
      chosen.pop();
      for (let k = 0; k < p.meetings.length; k++) undoMeeting();
      if (aborted) return;
    }
  };
  // Search day sets from fewest class days upward: restricting every course to
  // patterns inside the day set prunes the tree hard, and the best schedules
  // (fewest days) are found first. Stop once more days cannot beat the kept list.
  const allDays = DAYS.filter((d) => prepared.some((c) => c.patterns.some((p) => p.meetings.some((m) => m.day === d))) || fixedMeetings.some((m) => m.day === d));
  const fixedDays = new Set(fixedMeetings.map((m) => m.day));
  const subsets = [];
  for (let mask = 1; mask < 1 << allDays.length; mask++) {
    const set = allDays.filter((_, i) => mask & (1 << i));
    if ([...fixedDays].every((d) => set.includes(d))) subsets.push(set);
  }
  subsets.sort((a, b) => a.length - b.length);
  const full = prepared.map((c) => c.patterns);
  let lastSize = 0;
  for (const set of subsets) {
    if (aborted) break;
    if (set.length !== lastSize) {
      const worst = worstKept();
      if (worst && set.length * Math.min(w.campusDay, w.onlineDay) - bonusRoom >= worst.score) break;
      lastSize = set.length;
    }
    const allowed = new Set(set);
    const restricted = full.map((patterns) => patterns.filter((p) => p.meetings.every((m) => allowed.has(m.day))));
    if (restricted.some((list) => !list.length)) continue;
    restricted.forEach((list, i) => { prepared[i].patternsActive = list; });
    visit(0);
  }
  if (onResult) for (const r of kept) onResult(r);
  return { results: kept, infeasible, explored, complete: !aborted };
}

/** Runs the generator in a module worker when available, inline otherwise. */
export function createGeneratorClient(workerUrl = new URL("./generator.worker.mjs", import.meta.url)) {
  let worker = null;
  let seq = 0;
  const pending = new Map();
  const ensure = () => {
    if (worker || typeof Worker === "undefined") return worker;
    try {
      worker = new Worker(workerUrl, { type: "module" });
      worker.onmessage = (event) => { const job = pending.get(event.data.id); if (job) { pending.delete(event.data.id); job.resolve(event.data.result); } };
      worker.onerror = () => { for (const job of pending.values()) job.resolve(null); pending.clear(); worker = null; };
    } catch { worker = null; }
    return worker;
  };
  return {
    generate(input, options = {}) {
      const w = ensure();
      if (!w) return Promise.resolve(runGenerator(input, options));
      const id = ++seq;
      return new Promise((resolve) => {
        pending.set(id, { resolve: (result) => resolve(result || runGenerator(input, options)) });
        w.postMessage({ id, input, options: { limit: options.limit, nodeBudget: options.nodeBudget } });
        options.signal?.addEventListener("abort", () => { if (pending.has(id)) { pending.delete(id); resolve({ results: [], infeasible: [], explored: 0, complete: false, aborted: true }); } });
      });
    },
    dispose() { worker?.terminate(); worker = null; }
  };
}
