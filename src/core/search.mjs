// Instant catalog search over courses + sections, built once per catalog load.
import { toMinutes } from "./time.mjs";

const DAY_TOKENS = { mon: ["Mon"], tue: ["Tue"], wed: ["Wed"], thu: ["Thu"], th: ["Thu"], fri: ["Fri"], sat: ["Sat"], sun: ["Sun"], mw: ["Mon", "Wed"], tth: ["Tue", "Thu"], th2: ["Tue", "Thu"], mwf: ["Mon", "Wed", "Fri"], mth: ["Mon", "Thu"], tf: ["Tue", "Fri"], wf: ["Wed", "Fri"], ws: ["Wed", "Sat"] };
const SECTION_RE = /^[a-z]{1,3}\d{1,3}[a-z]{0,2}$/;

export function courseGroup(code) {
  const c = String(code || "").toUpperCase();
  if (c.startsWith("GE")) return "ge";
  if (c.startsWith("LCC") || c.startsWith("LC") || c.startsWith("LAS")) return "lc";
  if (/^(PE|NSTP|SAS)/.test(c)) return "misc";
  return "other";
}

export const GROUP_LABELS = { ge: "General Education", lc: "Lasallian Core", misc: "PE · NSTP · SAS", other: "Major & others" };

const NON_ASCII = /[^\x00-\x7f]/;
const norm = (value) => { const s = String(value || "").toLowerCase(); return NON_ASCII.test(s) ? s.normalize("NFD").replace(/[\u0300-\u036f]/g, "") : s; };
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

function parseClock(token) {
  const match = String(token).match(/^(\d{1,2})(?::?(\d{2}))?\s*(am|pm)?$/i);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2] || 0);
  if (match[3]) { hour %= 12; if (match[3].toLowerCase() === "pm") hour += 12; }
  else if (hour >= 1 && hour <= 6) hour += 12; // "before:3" means 3 PM in class-time terms
  return hour * 60 + minute;
}

export function buildIndex({ courses = [], offerings = [] } = {}) {
  const byCourse = new Map();
  for (const course of courses) {
    if (!course?.courseCreationId) continue;
    byCourse.set(String(course.courseCreationId), { course, offerings: [] });
  }
  for (const offering of offerings) {
    const id = String(offering?.courseCreationId || "");
    if (!id) continue;
    if (!byCourse.has(id)) byCourse.set(id, { course: { courseCreationId: id, code: offering.code, name: offering.name, termId: offering.termId }, offerings: [] });
    byCourse.get(id).offerings.push(offering);
  }
  const entries = [];
  for (const { course, offerings: list } of byCourse.values()) {
    list.sort((a, b) => collator.compare(String(a.section), String(b.section)));
    entries.push({
      course,
      offerings: list,
      code: norm(course.code).replace(/\s+/g, ""),
      name: norm(course.name),
      nameWords: norm(course.name).split(/[^a-z0-9]+/).filter(Boolean),
      group: courseGroup(course.code),
      profs: list.map((o) => norm(o.professor)),
      sections: list.map((o) => norm(o.section).replace(/\s+/g, ""))
    });
  }
  entries.sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
  return { entries, byId: new Map(entries.map((e) => [String(e.course.courseCreationId), e])), offeringCount: offerings.length };
}

export function parseQuery(text) {
  const query = { words: [], section: "", professor: "", modality: "", days: [], earliest: null, latest: null, openOnly: false, group: "" };
  const tokens = norm(text).split(/\s+/).filter(Boolean);
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    const [key, ...rest] = token.split(":");
    const value = rest.join(":");
    if (value && (key === "prof" || key === "p")) { query.professor = [value, ...tokens.slice(i + 1)].join(" "); break; }
    if (value && key === "after") { query.earliest = parseClock(value); continue; }
    if (value && key === "before") { query.latest = parseClock(value); continue; }
    if (["online", "f2f", "onsite", "hybrid"].includes(token)) { query.modality = token === "onsite" ? "f2f" : token; continue; }
    if (token === "open") { query.openOnly = true; continue; }
    if (["ge", "lc", "misc"].includes(token)) { query.group = token; continue; }
    if (DAY_TOKENS[token] && tokens.length > 1) { query.days.push(...DAY_TOKENS[token]); continue; }
    if (i > 0 && SECTION_RE.test(token)) { query.section = token; continue; }
    query.words.push(token);
  }
  return query;
}

function offeringMatches(offering, q, filters) {
  const meetings = offering.meetings || [];
  const section = q.section || norm(filters.section || "").replace(/\s+/g, "");
  if (section && !norm(offering.section).replace(/\s+/g, "").startsWith(section)) return false;
  const professor = q.professor || norm(filters.professor || "");
  if (professor && !norm(offering.professor).includes(professor)) return false;
  const modality = q.modality || filters.modality || "";
  if (modality === "online" && offering.modality !== "Online") return false;
  if (modality === "f2f" && offering.modality !== "F2F") return false;
  if (modality === "hybrid" && offering.modality !== "Hybrid") return false;
  const days = q.days.length ? q.days : filters.days || [];
  if (days.length && !days.every((d) => meetings.some((m) => m.day === d))) return false;
  if (filters.onlyDays?.length && !meetings.every((m) => filters.onlyDays.includes(m.day))) return false;
  const earliest = q.earliest ?? (filters.earliest ? toMinutes(filters.earliest) : null);
  const latest = q.latest ?? (filters.latest ? toMinutes(filters.latest) : null);
  if (earliest !== null && meetings.some((m) => toMinutes(m.start) < earliest)) return false;
  if (latest !== null && meetings.some((m) => toMinutes(m.end) > latest)) return false;
  const slots = q.openOnly || filters.openOnly ? "open" : filters.slots || "";
  if (slots === "open" && !(offering.slots > 0)) return false;
  if (slots === "full" && offering.slots > 0) return false;
  if (filters.test && !filters.test(offering)) return false;
  return true;
}

/** True when any offering-level filter is set (query tokens or filters object). */
function hasOfferingFilters(q, f) {
  return Boolean(q.section || q.professor || q.modality || q.days.length || q.earliest !== null || q.latest !== null || q.openOnly
    || f.section || f.professor || f.modality || f.days?.length || f.onlyDays?.length || f.earliest || f.latest || f.openOnly || f.slots || f.test);
}

function scoreEntry(entry, words) {
  if (!words.length) return 1;
  let total = 0;
  for (const word of words) {
    const compact = word.replace(/[^a-z0-9]/g, "");
    let best = 0;
    if (entry.code === compact) best = 100;
    else if (entry.code.startsWith(compact)) best = 80 - Math.min(20, entry.code.length - compact.length);
    else if (compact.length >= 3 && entry.code.includes(compact)) best = 55;
    else if (entry.nameWords.some((w) => w.startsWith(word))) best = 40;
    else if (word.length >= 3 && entry.name.includes(word)) best = 25;
    else if (word.length >= 3 && entry.profs.some((p) => p.includes(word))) best = 15;
    if (!best) return 0;
    total += best;
  }
  return total;
}

export function search(index, text, { limit = 50, filters = {} } = {}) {
  const q = parseQuery(text);
  const group = q.group || filters.group || "";
  const curriculum = filters.curriculum || null;
  const results = [];
  const filtered = hasOfferingFilters(q, filters);
  let total = 0;
  for (const entry of index.entries) {
    if (group && entry.group !== group) continue;
    const codeKey = entry.code.toUpperCase();
    if (curriculum && filters.curriculumMode === "only" && !curriculum.has(codeKey)) continue;
    if (curriculum && filters.curriculumMode === "exclude" && curriculum.has(codeKey)) continue;
    const score = scoreEntry(entry, q.words);
    if (!score) continue;
    const hasOfferingFilter = filtered;
    const offerings = hasOfferingFilter ? entry.offerings.filter((o) => offeringMatches(o, q, filters)) : entry.offerings;
    if (hasOfferingFilter && !offerings.length) continue;
    const boost = curriculum && curriculum.has(codeKey) ? 8 : 0;
    total += 1;
    const status = curriculum instanceof Map ? curriculum.get(codeKey) || "" : "";
    results.push({ course: entry.course, offerings, score: score + boost, group: entry.group, status });
  }
  results.sort((a, b) => b.score - a.score || a.course.code.localeCompare(b.course.code));
  return { courses: results.slice(0, limit), total, query: q };
}

export function suggest(index, text, limit = 8) {
  const q = parseQuery(text);
  if (!q.words.length) return [];
  return search(index, q.words.join(" "), { limit }).courses.map((r) => ({ code: r.course.code, name: r.course.name, courseCreationId: r.course.courseCreationId, sections: r.offerings.length }));
}
