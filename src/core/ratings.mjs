// ArcherEye professor ratings. The host mirrors every public review (about
// 2.4k rows, one request batch a day); this module turns them into per-
// professor stats and matches Archers Hub teacher names to them locally, so
// lookups are instant and work offline.

const NON_ASCII = /[^\x00-\x7f]/;
const SUFFIXES = new Set(["JR", "SR", "II", "III", "IV"]);
const WORKLOADS = ["Low", "Medium", "High"];

function clean(value) {
  let s = String(value || "").toUpperCase();
  if (NON_ASCII.test(s)) s = s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  return s.replace(/['’]/g, "").replace(/[^A-Z,]+/g, " ").replace(/\s*,\s*/g, ", ").replace(/\s+/g, " ").trim();
}
const words = (s) => s.split(" ").filter((t) => t && !SUFFIXES.has(t));
const lastKey = (tokens) => tokens.join("");

function bool(value) {
  if (value === true || value === false) return value;
  const s = String(value ?? "").trim().toLowerCase();
  return s === "true" ? true : s === "false" ? false : null;
}

/** Group raw review rows into one stats record per professor. */
export function aggregate(rows = []) {
  const byId = new Map();
  for (const row of rows) {
    const id = String(row?.professor_id || "");
    if (!id) continue;
    let p = byId.get(id);
    if (!p) {
      p = { id, tag: String(row.prof_tag || ""), last: clean(row.prof_last_name), given: clean(row.prof_first_name), reviews: 0, again: [0, 0], attainable: [0, 0], lenient: [0, 0], workload: { Low: 0, Medium: 0, High: 0 }, courses: {}, latest: "" };
      byId.set(id, p);
    }
    p.reviews += 1;
    for (const [field, key] of [["retakability", "again"], ["dl_attainable", "attainable"], ["lenient", "lenient"]]) {
      const b = bool(row[field]);
      if (b === null) continue;
      p[key][1] += 1;
      if (b) p[key][0] += 1;
    }
    const w = String(row.workload || "");
    if (w in p.workload) p.workload[w] += 1;
    const code = String(row.course_code || "").toUpperCase().replace(/\s+/g, "");
    if (code) p.courses[code] = (p.courses[code] || 0) + 1;
    const at = String(row.created_at || "");
    if (at > p.latest) p.latest = at;
  }
  return [...byId.values()].map(finalize);
}

function finalize(p) {
  const pct = ([yes, n]) => (n ? Math.round((yes / n) * 100) : null);
  const top = WORKLOADS.reduce((best, w) => (p.workload[w] > (p.workload[best] || 0) ? w : best), "");
  const [yes, n] = p.again;
  return {
    id: p.id,
    tag: p.tag,
    name: `${p.last}, ${p.given}`.replace(/\s+/g, " ").trim(),
    last: p.last,
    given: p.given,
    reviews: p.reviews,
    again: pct(p.again),
    attainable: pct(p.attainable),
    lenient: pct(p.lenient),
    workload: top && p.workload[top] ? top : "",
    courses: p.courses,
    latest: p.latest,
    // Smoothed "would take again" for ranking: a 1-review 100% doesn't beat 40 reviews at 90%.
    rank: (yes + 1.5) / (n + 3)
  };
}

/** Name candidates for an Archers Hub teacher name: [{ key, given[] }]. */
export function nameCandidates(name) {
  const s = clean(name);
  if (!s || s === "TBA") return [];
  const comma = s.indexOf(",");
  if (comma >= 0) {
    const last = words(s.slice(0, comma));
    return last.length ? [{ key: lastKey(last), given: words(s.slice(comma + 1)) }] : [];
  }
  const tokens = words(s);
  if (!tokens.length) return [];
  if (tokens.length === 1) return [{ key: tokens[0], given: [] }];
  const out = [];
  // "FIRST MIDDLE LAST" (and compound last names like DELA CRUZ) or "LAST FIRST".
  for (let n = 1; n <= Math.min(3, tokens.length - 1); n++) out.push({ key: lastKey(tokens.slice(-n)), given: tokens.slice(0, -n) });
  for (let n = 1; n <= Math.min(3, tokens.length - 1); n++) out.push({ key: lastKey(tokens.slice(0, n)), given: tokens.slice(n) });
  return out;
}

function givenScore(wanted, have) {
  let score = 0;
  for (const t of wanted) {
    if (t.length === 1) { if (have.some((g) => g[0] === t)) score += 3; }
    else if (have.includes(t)) score += 10;
    else if (t.length >= 3 && have.some((g) => g.length >= 3 && (g.startsWith(t) || t.startsWith(g)))) score += 6;
  }
  return score;
}

/** Build a matcher over aggregated professors. */
export function buildRatings(rows = [], { syncedAt = "" } = {}) {
  const profs = aggregate(rows);
  const byLast = new Map();
  for (const p of profs) {
    const key = lastKey(words(p.last));
    if (!key) continue;
    if (!byLast.has(key)) byLast.set(key, []);
    byLast.get(key).push({ p, given: words(p.given) });
  }
  const memo = new Map();
  function match(name) {
    const raw = String(name || "");
    if (memo.has(raw)) return memo.get(raw);
    let best = null;
    let bestScore = 0;
    let tie = false;
    for (const cand of nameCandidates(raw)) {
      const list = byLast.get(cand.key) || [];
      for (const entry of list) {
        let score;
        if (!cand.given.length) score = list.length === 1 ? 100 : 0;
        else {
          const g = givenScore(cand.given, entry.given);
          score = g > 0 ? 100 + g : 0;
        }
        if (!score) continue;
        if (score > bestScore) { best = entry.p; bestScore = score; tie = false; }
        else if (score === bestScore && best && best.id !== entry.p.id) tie = true;
      }
    }
    const result = best && !tie ? best : null;
    memo.set(raw, result);
    return result;
  }
  return { profs, count: profs.length, reviews: rows.length, syncedAt, match };
}

export const archerEyeUrl = (prof) => (prof?.tag ? `https://www.archer-eye.com/professor/${encodeURIComponent(prof.tag)}` : "https://www.archer-eye.com/");

/** Tone for the "would take again" figure. */
export function ratingTone(prof) {
  if (!prof || prof.again === null) return "";
  if (prof.again >= 75) return "good";
  if (prof.again >= 45) return "mid";
  return "low";
}
