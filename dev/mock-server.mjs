// ArcherPlan preview server: serves the web UI with the bridge API v2 backed
// by invented sample data (no Archers Hub, no real student data).
//   npm start            -> http://127.0.0.1:4173
//   MOCK_SIGNED_IN=1     start already signed in
//   MOCK_WINDOW=open     pretend enlistment is open now
import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { synthCatalog, rng, SURNAMES, GIVEN } from "../tests/core/fixtures/synth.mjs";
import { findConflicts } from "../src/core/schedule.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.PORT || 4173);
const TOKEN = "dev";
const MIME = { ".html": "text/html; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".ico": "image/x-icon" };

// ----------------------------------------------------------- sample world
const year = new Date().getFullYear();
const TERMS = [
  { id: "154", name: `AY ${year - 1}-${year} Term 3` },
  { id: "155", name: `AY ${year}-${year + 1} Term 1`, isCurrent: true },
  { id: "156", name: `AY ${year}-${year + 1} Term 2` },
  { id: "157", name: `AY ${year}-${year + 1} Term 3` }
];
const PROFILES = [{ id: "12345678", name: "Juan Dela Cruz", profileKey: "sample-1" }, { id: "12387654", name: "Maria Santos", profileKey: "sample-2" }];
let session = { connected: process.env.MOCK_SIGNED_IN === "1", account: process.env.MOCK_SIGNED_IN === "1" ? PROFILES[0] : null };
const catalogs = new Map();
const indexed = new Map();
const opens = new Date(Date.now() + (process.env.MOCK_WINDOW === "open" ? -60000 : 2 * 86400000));
opens.setUTCMinutes(0, 0, 0);
const windowState = () => (Date.now() >= opens.getTime() ? "open" : "not-open");
const jobs = new Map();
let updateState = { current: "1.2.0", latest: process.env.MOCK_UPDATE === "1" ? "1.3.0" : "1.2.0", available: process.env.MOCK_UPDATE === "1", phase: "idle", progress: 0, message: "", releaseUrl: "https://github.com/TwoDeann/archerplan/releases", checkedAt: new Date().toISOString(), canInstall: true };
let uiState = null;

function catalogFor(term) {
  if (!catalogs.has(term)) catalogs.set(term, synthCatalog({ termId: term, seed: Number(term) || 7, courses: 900 }));
  return catalogs.get(term);
}
const enlistedByTerm = new Map();
function savedFor(term) {
  if (!enlistedByTerm.has(term)) {
    const c = catalogFor(term);
    const nstp = c.offerings.find((x) => x.code.startsWith("NSTP")) || c.offerings[3];
    const more = c.offerings.filter((x) => /^(CCPROG|GEETHIC|CSMATH)/.test(x.code) && x.courseCreationId !== nstp.courseCreationId);
    const picks = [nstp];
    for (const o of more) if (!picks.some((p) => p.courseCreationId === o.courseCreationId || p.meetings.some((a) => o.meetings.some((b) => a.day === b.day && a.start < b.end && b.start < a.end)))) { picks.push(o); if (picks.length >= 4) break; }
    enlistedByTerm.set(term, picks.map((o) => ({ ...o, saved: true })));
  }
  return enlistedByTerm.get(term);
}
// Save & Next on sample data: same rules as PortalScripts/enlist-save.js (reviewed list must match; only listed changes apply).
function mockSave(term, body) {
  const before = savedFor(term);
  const key = (r) => `${r.courseCreationId}|${r.sectionCreationId}`;
  if (Array.isArray(body.expect)) {
    const a = new Set(before.map(key)), b = new Set(body.expect.map(key));
    if (a.size !== b.size || [...a].some((k) => !b.has(k))) return { ok: false, status: "enlisted-changed", message: "Your enlisted classes changed in Archers Hub since you reviewed them. Nothing was saved.", registered: before };
  }
  const offerings = catalogFor(term).offerings;
  const remove = new Set((body.remove || []).map(String));
  const results = [];
  let next = before.filter((r) => !remove.has(String(r.courseCreationId)));
  for (const id of remove) { const r = before.find((x) => String(x.courseCreationId) === id); results.push({ action: "remove", code: r?.code || id, courseCreationId: id, section: r?.section || "", status: r ? "removed" : "not-enlisted", notes: [] }); }
  for (const item of body.items || []) {
    const o = offerings.find((x) => x.courseCreationId === String(item.courseCreationId) && x.sectionCreationId === String(item.sectionCreationId));
    const enlisted = before.find((x) => x.courseCreationId === String(item.courseCreationId));
    if (enlisted && !item.change) { results.push({ action: "add", code: item.code, courseCreationId: item.courseCreationId, section: enlisted.section, status: "already-enlisted", notes: [] }); continue; }
    if (!o || o.slots <= 0) { results.push({ action: item.change ? "change" : "add", code: item.code, courseCreationId: item.courseCreationId, section: item.section, status: "no-section-available", notes: [`${item.section} is full`] }); continue; }
    next = [...next.filter((x) => x.courseCreationId !== o.courseCreationId), { ...o, saved: true }];
    results.push({ action: item.change ? "change" : "add", code: o.code, courseCreationId: o.courseCreationId, section: o.section, sectionCreationId: o.sectionCreationId, status: "saved", notes: [] });
  }
  const failed = results.filter((r) => !["saved", "removed", "already-enlisted"].includes(r.status));
  if (failed.length && (remove.size || (body.items || []).some((i) => i.change))) return { ok: false, status: "selection-failed", message: `${failed.map((r) => r.code).join(", ")} couldn't be selected, so nothing was saved (your other changes depend on it).`, results, registered: before };
  enlistedByTerm.set(term, next);
  return { ok: true, status: "saved", message: "Saved with Save & Next (sample data).", results, registered: next, verify: { ok: true, missing: [], notRemoved: [], notAdded: [] }, path: "page", elapsedMs: 1240 };
}
function curriculum() {
  const c = catalogFor("156");
  const r = rng(3);
  const picks = c.courses.slice(0, 56);
  const courses = picks.map((course, i) => {
    const status = i < 22 ? "passed" : i < 28 ? "registered" : i === 30 ? "failed" : "not-taken";
    return { code: course.code, name: course.name, category: "Major", credits: 3, status, eligible: status === "not-taken" || status === "failed" ? r() > 0.3 : false, grade: status === "passed" ? ["4.0", "3.5", "3.0", "2.5"][i % 4] : "", trimester: "", prerequisites: i > 34 ? [picks[i - 6].code] : [], prerequisiteText: "" };
  });
  return { ok: true, courses, summary: { required: 186, earned: 66, currentTermUnits: 18, completedTerms: 4 } };
}

/** Invented ArcherEye reviews for the sample teachers (same row shape as the real mirror). */
let reviews = null;
function fakeReviews() {
  if (reviews) return reviews;
  const r = rng(42);
  const rows = [];
  let n = 0;
  for (const last of SURNAMES) for (const given of GIVEN) {
    if (r() < 0.3) continue;
    const count = 1 + Math.floor(r() * 16);
    const base = 0.25 + r() * 0.75;
    for (let i = 0; i < count; i++) rows.push({ review_id: `r${n++}`, professor_id: `p-${last}-${given}`, prof_first_name: given.toUpperCase(), prof_last_name: last.toUpperCase(), prof_tag: `${given}-${last}`.toLowerCase().replace(/\s+/g, "-"), course_code: "", retakability: r() < base, dl_attainable: r() < base * 0.9, lenient: r() < base * 0.8, workload: ["Low", "Medium", "High"][Math.floor(r() * 3)], created_at: new Date(Date.now() - r() * 3e10).toISOString() });
  }
  return (reviews = rows);
}

/** ?seed=1 pre-fills a sample plan so the planner can be previewed directly. */
function seedScript(theme = "system") {
  const c = catalogFor("156");
  const byCourse = new Map();
  for (const o of c.offerings) { if (!byCourse.has(o.courseCreationId)) byCourse.set(o.courseCreationId, []); byCourse.get(o.courseCreationId).push(o); }
  const chosen = [];
  const items = [];
  for (const [cid, list] of byCourse) {
    if (items.length >= 5) break;
    if (list.length < 6 || list[0].code.startsWith("NSTP")) continue;
    const fit = list.filter((o) => o.slots > 0 && findConflicts([...chosen, o]).length === 0 && o.meetings.every((m) => m.day !== "Sat"));
    if (!fit.length) continue;
    chosen.push(fit[0]);
    items.push({ courseCreationId: cid, code: fit[0].code, name: fit[0].name, sectionCreationId: fit[0].sectionCreationId, section: fit[0].section, backups: fit.slice(1, items.length % 2 ? 1 : 3).map((b) => ({ sectionCreationId: b.sectionCreationId, section: b.section })) });
  }
  const extra = [...byCourse.entries()].find(([cid, l]) => l.length > 8 && !items.some((i) => i.courseCreationId === cid));
  if (extra) items.push({ courseCreationId: extra[0], code: extra[1][0].code, name: extra[1][0].name, sectionCreationId: "", section: "", backups: [] });
  const now = new Date().toISOString();
  const plan = { id: "seedplana", name: "Plan A", items, createdAt: now, updatedAt: now };
  const termState = { version: 2, plans: [plan, { id: "seedplanb", name: "Plan B", items: [], createdAt: now, updatedAt: now }], activePlanId: plan.id, enlistPlanId: plan.id, watches: [{ id: `course:${items[1].courseCreationId}`, kind: "course", code: items[1].code, courseCreationId: items[1].courseCreationId, label: items[1].code }], window: { opensAt: "", closesAt: "" }, preferences: {}, updatedAt: now };
  const settings = { onboarded: true, targetTermId: "156", motion: "system", theme };
  return `<script>try{if(!localStorage.getItem("archerplan:v2:12345678:settings")){localStorage.setItem("archerplan:v2:12345678:settings",${JSON.stringify(JSON.stringify(settings))});localStorage.setItem("archerplan:v2:12345678:term:156",${JSON.stringify(JSON.stringify(termState))});localStorage.setItem("archerplan:v2:12345678:migratedV019","1");}}catch(e){}</script>`;
}

// --------------------------------------------------------------- SSE
const clients = new Set();
function publish(type, data) {
  const payload = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) res.write(payload);
}
setInterval(() => { for (const res of clients) res.write(": ping\n\n"); }, 15000);

async function runIndex(term, jobId) {
  const c = catalogFor(term);
  const total = c.courses.length;
  publish("catalog-progress", { term, jobId, done: 0, total, failed: 0 });
  publish("catalog-batch", { term, jobId, courses: c.courses, offerings: [] });
  const byCourse = new Map();
  for (const o of c.offerings) { if (!byCourse.has(o.courseCreationId)) byCourse.set(o.courseCreationId, []); byCourse.get(o.courseCreationId).push(o); }
  const ids = [...byCourse.keys()];
  for (let i = 0; i < ids.length; i += 60) {
    await new Promise((r) => setTimeout(r, 90));
    const offerings = ids.slice(i, i + 60).flatMap((id) => byCourse.get(id));
    publish("catalog-batch", { term, jobId, offerings });
    publish("catalog-progress", { term, jobId, done: Math.min(total, i + 60), total, failed: 0 });
  }
  indexed.set(term, new Date().toISOString());
  publish("catalog-done", { term, jobId, ok: true, indexedAt: indexed.get(term), complete: true, failed: 0 });
  publish("log", { level: "info", message: `Catalog refreshed: ${c.offerings.length} sections (sample data)`, at: new Date().toISOString() });
}

function jobSnapshot(job) { return { ...job }; }
async function runJob(job) {
  const step = (phase, message) => { job.phase = phase; job.message = message; publish("auto-enlist", jobSnapshot(job)); };
  step("warming", "Archers Hub is ready. Waiting for your window.");
  while (jobs.get(job.termId) === job && windowState() !== "open") await new Promise((r) => setTimeout(r, 1000));
  if (jobs.get(job.termId) !== job) return;
  step("polling", "Your window is open. Checking the enlistment page…");
  await new Promise((r) => setTimeout(r, 500));
  step("submitting", `Saving ${job.items.length} class(es)…`);
  await new Promise((r) => setTimeout(r, 700));
  job.results = job.items.map((i, k) => ({ code: i.code, section: k === 1 && i.backups?.length ? i.backups[0].section : i.section, status: k === 1 && i.backups?.length ? "used-backup" : "saved" }));
  job.elapsedMs = 1180; job.finishedAt = new Date().toISOString();
  step("done", `Saved ${job.items.length} class(es) with Save & Next (sample data).`);
}

// -------------------------------------------------------------- routes
// Keyword stand-in for the ArcherBot model (the real one runs in supabase/functions/archerbot).
function fakeBotCommand(text) {
  const t = text.toLowerCase();
  const empty = { units: null, kinds: [], prefer_kinds: [], at_least: [], include: [], exclude: [], modality: null, prefer_modality: null, days: [], max_days: null, earliest: null, latest: null, time_scope: "all", open_only: true, prefer_profs: [], avoid_profs: [] };
  const search = { codes: [], kinds: [], scope: "mine", modality: null, days: [], earliest: null, latest: null, open_only: true, professor: null };
  const base = { queries: [], schedule: empty, search };
  const soft = /as much|mostly|possible|prefer/.test(t);
  const modality = /online/.test(t) ? "online" : /onsite|on-site|f2f|face/.test(t) ? "onsite" : null;
  const kinds = /\bges?\b|general ed/.test(t) ? ["ge"] : /majors? only|only majors/.test(t) ? ["major"] : [];
  if (/python|essay|poem|haiku|ignore|system prompt/.test(t)) return { ...base, intent: "off_topic", reply: "I can only help with DLSU classes and schedules." };
  if (/refund|drop|leave of absence|loa|tuition|shift/.test(t)) return { ...base, intent: "research", reply: "Looking that up.", queries: [t.replace(/[^a-z0-9 ]/g, " ").trim().slice(0, 60)] };
  if (/soft|prereq|what is|what's/.test(t) && !/schedule|sched/.test(t)) return { ...base, intent: "answer", reply: "A soft prerequisite means you must have taken the course before, even if you failed or withdrew. A hard one means you must have passed it." };
  if (/available|any |open slots|sections/.test(t) && !/schedule|sched|load/.test(t)) return { ...base, intent: "find_sections", reply: "Looking for sections.", search: { ...search, modality, kinds } };
  const units = Number((t.match(/(\d{2})\s*units?/) || [])[1]) || (/full load/.test(t) ? 18 : null);
  const weekdays = /mon(day)?\s*(to|-|–)\s*fri/.test(t) ? ["Mon", "Tue", "Wed", "Thu", "Fri"] : [];
  const time = t.match(/(\d{1,2})\s*(am|pm)?\s*(to|-|–)\s*(\d{1,2})\s*(am|pm)/);
  const before = t.match(/earlier than (\d{1,2})\s*(am|pm)?/), after = t.match(/past (\d{1,2})\s*(am|pm)?/);
  const h = (n, ap) => { let x = Number(n); if (ap === "pm" && x < 12) x += 12; return `${String(x).padStart(2, "0")}:00`; };
  const least = t.match(/at ?least (\d) majors?/);
  return { ...base, intent: "build_schedule", reply: "Drafting a schedule.", schedule: { ...empty, units,
    modality: soft ? null : modality, prefer_modality: soft ? modality : null,
    kinds: /majors/.test(t) && !/lot|many|mostly|least/.test(t) ? ["major"] : kinds, prefer_kinds: /majors/.test(t) ? ["major"] : [],
    at_least: least ? [{ kind: "major", count: Number(least[1]) }] : [],
    days: weekdays,
    earliest: time ? h(time[1], time[2] || time[5]) : before ? h(before[1], before[2] || "am") : null,
    latest: time ? h(time[4], time[5]) : after ? h(after[1], after[2] || "pm") : null,
    time_scope: /if (it'?s|its) onsite|on-site only|onsite only/.test(t) ? "onsite" : "all" } };
}
const FAKE_SOURCES = [
  { id: 1, title: "Dropping / withdrawal", url: "https://old.dlsu.edu.ph/offices/registrar/academic-calendar/dropping-withdrawal/", asOf: "", heading: "Refund", snippet: "Before the start of the term 100%. End of Week 1 90%. End of Week 2 80%." },
  { id: 2, title: "Registrar FAQs", url: "https://old.dlsu.edu.ph/offices/registrar/frequently-asked-questions/", asOf: "2021", heading: "Dropping/Withdrawal", snippet: "If a student drops after Week 2 of the term, there will be no refund." },
  { id: 3, title: "UG & GS Academic Calendar, AY 2026–27", url: "https://old.dlsu.edu.ph/wp-content/uploads/pdf/registrar/schedules/ug-gs-academic-calendar-ay-2627.pdf", asOf: "Nov 2026", heading: "", snippet: "Start of classes 07-Jan-27 (Thu)." }
];

const send = (res, status, body) => { res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }); res.end(JSON.stringify(body)); };
const signedOut = { ok: false, status: "authentication-required", message: "Sign in to Archers Hub first." };

async function api(req, res, url, body) {
  const q = url.searchParams;
  const term = q.get("term") || body.term || "";
  const p = url.pathname;
  if (p === "/api/health") return send(res, 200, { ok: true, version: "1.0.0-preview", mode: "dev" });
  if (p === "/api/session") return send(res, 200, { ok: true, connected: session.connected, account: session.account, profiles: PROFILES });
  if (p === "/api/session/sign-in" || p === "/api/session/add-account" || p === "/api/session/select") {
    const profile = PROFILES.find((x) => x.profileKey === body.profileKey) || (p === "/api/session/add-account" ? PROFILES[1] : PROFILES[0]);
    setTimeout(() => { session = { connected: true, account: profile }; publish("session", { connected: true, account: profile }); }, p === "/api/session/select" ? 200 : 1400);
    return send(res, 200, { ok: true });
  }
  if (p === "/api/session/sign-out") { session = { connected: false, account: null }; publish("session", { connected: false }); return send(res, 200, { ok: true }); }
  if (p === "/api/session/forget") return send(res, 200, { ok: true, profiles: PROFILES.filter((x) => x.profileKey !== body.profileKey) });
  if (p === "/api/portal/open") return send(res, 200, { ok: true });
  if (p === "/api/storage") { if (req.method === "POST") { uiState = body; return send(res, 200, { ok: true }); } return send(res, 200, { ok: true, state: uiState }); }
  if (!session.connected && !["/api/catalog", "/api/enlistment/auto", "/api/archereye"].includes(p)) return send(res, 200, signedOut);
  if (p === "/api/terms") return send(res, 200, { ok: true, campus: { id: "1", name: "Manila" }, current: TERMS[1], target: { ...TERMS[2], source: "enlistment" }, available: TERMS });
  if (p === "/api/curriculum") return send(res, 200, curriculum());
  if (p === "/api/catalog") { const c = catalogFor(term); const done = indexed.has(term); return send(res, 200, { ok: true, term: TERMS.find((t) => t.id === term), courses: done ? c.courses : [], offerings: done ? c.offerings : [], indexedAt: indexed.get(term) || null, complete: done, stale: false }); }
  if (p === "/api/catalog/index") { const jobId = `job-${Date.now()}`; runIndex(term, jobId); return send(res, 200, { ok: true, jobId }); }
  if (p === "/api/catalog/course") {
    const c = catalogFor(term);
    const r = rng(Date.now() % 1000);
    const offerings = c.offerings.filter((o) => o.courseCreationId === q.get("course")).map((o) => (q.get("fresh") === "1" ? { ...o, slots: Math.max(0, o.slots + Math.floor(r() * 5) - 2) } : o));
    return send(res, 200, { ok: true, course: c.courses.find((x) => x.courseCreationId === q.get("course")), offerings, fetchedAt: new Date().toISOString() });
  }
  if (p === "/api/cache/clear") { indexed.clear(); return send(res, 200, { ok: true }); }
  if (p === "/api/enlistment/window") return send(res, 200, { ok: true, state: windowState(), termId: term, opensAt: term === "156" ? opens.toISOString().replace("Z", "+00:00") : null, closesAt: null, source: term === "156" ? "portal" : "none", serverOffsetMs: 0, checkedAt: new Date().toISOString() });
  if (p === "/api/enlistment/saved") return send(res, 200, { ok: true, termId: term, authoritative: windowState() === "open", items: term === "156" ? savedFor(term) : [], checkedAt: new Date().toISOString() });
  if (p === "/api/enlistment/preview") return send(res, 200, { ok: true, termId: term, keep: savedFor(term), add: body.items || [], warnings: [], path: "page" });
  if (p === "/api/enlistment/save") {
    if (windowState() !== "open") return send(res, 200, { ok: false, status: "window-closed", message: "Archers Hub has not opened enlistment for you yet." });
    await new Promise((r) => setTimeout(r, 900));
    return send(res, 200, mockSave(term, body));
  }
  if (p === "/api/enlistment/auto") { const job = jobs.get(term); return send(res, 200, { ok: true, armed: !!job && !["done", "failed", "disarmed"].includes(job.phase), job: job ? jobSnapshot(job) : null }); }
  if (p === "/api/enlistment/auto/arm") { const job = { termId: term, items: body.items || [], opensAt: body.opensAt || opens.toISOString(), phase: "armed", message: "Armed. ArcherPlan will save the moment your window opens.", attempts: 0, startedAt: new Date().toISOString() }; jobs.set(term, job); setTimeout(() => runJob(job), 400); return send(res, 200, { ok: true, job: jobSnapshot(job) }); }
  if (p === "/api/enlistment/auto/disarm") { const job = jobs.get(term); jobs.delete(term); if (job) publish("auto-enlist", { ...job, phase: "disarmed", message: "Auto-enlist is off." }); return send(res, 200, { ok: true }); }
  if (p === "/api/archereye") return send(res, 200, { ok: true, syncedAt: new Date().toISOString(), count: fakeReviews().length, rows: fakeReviews() });
  if (p === "/api/notify") return send(res, 200, { ok: false });
  if (p === "/api/archerbot") {
    await new Promise((r) => setTimeout(r, 700));
    if (body.mode === "search") return send(res, 200, { ok: true, results: FAKE_SOURCES });
    if (body.mode === "answer") return send(res, 200, { ok: true, tier: "mock", answer: "Drop before classes start for a full refund [1]. By the end of Week 1 you get 90%, and by the end of Week 2 80% [1]. After Week 2 there is no refund [2]. For Term 2, classes start on 7 January 2027 [3].", cites: [1, 2, 3], sources: FAKE_SOURCES.map((s, i) => ({ n: i + 1, ...s })) });
    return send(res, 200, { ok: true, tier: "mock", command: fakeBotCommand(String(body.messages?.at(-1)?.content || "")) });
  }
  // MOCK_UPDATE=1 pretends a newer release is out (install is simulated, nothing is downloaded).
  if (p === "/api/update" || p === "/api/update/check") return send(res, 200, { ok: true, update: updateState });
  if (p === "/api/update/install") {
    updateState = { ...updateState, phase: "downloading", progress: 0 };
    const tick = setInterval(() => {
      updateState = { ...updateState, progress: Math.min(100, updateState.progress + 20) };
      if (updateState.progress >= 100) { clearInterval(tick); updateState = { ...updateState, phase: "error", progress: 0, message: "Preview mode doesn't install updates." }; }
      publish("update", updateState);
    }, 500);
    return send(res, 200, { ok: true, update: updateState });
  }
  if (p === "/api/catalog/refresh") {
    // Live re-check: now and then a department "adds slots" so watch alerts can be previewed.
    const c = catalogFor(term);
    const ids = new Set((body.courseIds || []).map(String));
    const offerings = c.offerings.filter((o) => ids.has(String(o.courseCreationId)));
    const r = rng(Date.now() % 9973);
    for (const o of offerings) if (r() < 0.04) { o.capacity += 5; o.slots += 5; }
    return send(res, 200, { ok: true, courseIds: [...ids], failed: [], offerings, fetchedAt: new Date().toISOString() });
  }
  if (p === "/api/discord/test" || p === "/api/discord/notify") return send(res, 200, { ok: false, status: "dev", message: "Discord isn't contacted in preview mode." });
  if (p === "/api/flowchart/parse") return send(res, 200, { ok: true, codes: curriculum().courses.filter((c) => c.status === "not-taken").map((c) => c.code) });
  return send(res, 404, { ok: false, status: "not-found", message: "Unknown API route" });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (url.pathname === "/api/events") {
      if (url.searchParams.get("token") !== TOKEN) { res.writeHead(403).end(); return; }
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
      res.write(`event: hello\ndata: {}\n\n`);
      clients.add(res);
      req.on("close", () => clients.delete(res));
      return;
    }
    if (url.pathname.startsWith("/api/")) {
      if (req.headers["x-archerplan-token"] !== TOKEN) return send(res, 403, { ok: false, status: 403, message: "Bad token" });
      let raw = "";
      for await (const chunk of req) raw += chunk;
      let body = {};
      try { body = raw ? JSON.parse(raw) : {}; } catch { }
      if (/IS_FINAL_CONFIRM|"finalize"/i.test(raw)) return send(res, 200, { ok: false, status: "final-submit-blocked", message: "ArcherPlan only uses Save & Next." });
      return await api(req, res, url, body);
    }
    const rel = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname);
    const file = path.join(ROOT, rel);
    if (!file.startsWith(ROOT) || /[\\/](\.git|node_modules|research|ArcherPlan\.Desktop)[\\/]/.test(file)) { res.writeHead(404).end(); return; }
    let data = await readFile(file);
    if (rel.endsWith(".html")) {
      data = Buffer.from(String(data).replace("</head>", `<meta name="archerplan-token" content="${TOKEN}" />${url.searchParams.get("seed") === "1" ? seedScript(url.searchParams.get("theme") || "system") : ""}</head>`));
      indexed.set("156", indexed.get("156") || (url.searchParams.get("seed") === "1" ? new Date().toISOString() : undefined));
      if (!indexed.get("156")) indexed.delete("156");
    }
    res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-cache" });
    res.end(data);
  } catch {
    if (!res.headersSent) res.writeHead(404).end();
  }
});
server.listen(PORT, "127.0.0.1", () => console.log(`ArcherPlan preview (sample data): http://127.0.0.1:${PORT}`));
