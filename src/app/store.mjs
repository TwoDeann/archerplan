// App state + actions. One source of truth for the UI; views read state and
// call actions, never the bridge directly (except trivial one-offs).
import { api, connectEvents } from "../bridge.mjs";
import { createStore, localStorageAdapter, migrateV019, DEFAULT_SETTINGS } from "../core/storage.mjs";
import { buildIndex } from "../core/search.mjs";
import { sortTerms, compareTerms, termLabel } from "../core/terms.mjs";
import { createPlan, resolvePlan, toEnlistItems, validatePlan, createHistory } from "../core/plan.mjs";
import { snapshot, diffSnapshots, describeChange, discordPayload } from "../core/watch.mjs";
import { toast } from "../ui/dom.mjs";

const V2 = "archerplan:v2:";
const localKv = localStorageAdapter();
let mirrorTimer = null;
function mirrorState({ keepalive = false } = {}) {
  clearTimeout(mirrorTimer);
  mirrorTimer = null;
  const keys = {};
  for (const key of localKv.keys()) if (key.startsWith(V2) && !key.endsWith(".corrupt")) keys[key] = localKv.get(key);
  api.saveState({ version: 1, savedAt: new Date().toISOString(), keys }, { keepalive });
}
// localStorage is the fast path; every change is mirrored to disk by the host
// (debounced) so plans survive a port change or a WebView2 cache reset.
const kv = {
  ...localKv,
  set: (key, value) => { localKv.set(key, value); if (key.startsWith(V2)) { clearTimeout(mirrorTimer); mirrorTimer = setTimeout(mirrorState, 800); } },
  remove: (key) => { localKv.remove(key); if (key.startsWith(V2)) { clearTimeout(mirrorTimer); mirrorTimer = setTimeout(mirrorState, 800); } }
};
export const storage = createStore(kv);

async function hydrateFromHost() {
  if (localKv.get(`${V2}index`)) return;
  const res = await api.loadState();
  const keys = res?.ok && res.state?.keys;
  if (!keys || typeof keys !== "object") return;
  let restored = 0;
  for (const [key, value] of Object.entries(keys)) if (key.startsWith(V2) && typeof value === "string" && localKv.get(key) === null) { localKv.set(key, value); restored++; }
  if (restored) console.info(`ArcherPlan: restored ${restored} saved item(s) from disk.`);
}
const history = createHistory(80);

const ACTIVE_PHASES = new Set(["armed", "warming", "polling", "submitting", "retrying"]);
export const isActivePhase = (phase) => ACTIVE_PHASES.has(phase);

const emptyCatalog = (termId = "") => ({ termId, version: 0, courses: new Map(), byId: new Map(), byCourse: new Map(), index: buildIndex({}), indexedAt: "", complete: false, stale: false, loaded: false, loading: false, progress: null, error: "" });
const emptySaved = () => ({ items: [], authoritative: false, checkedAt: "", loaded: false, loading: false, error: "" });
const emptyWindow = () => ({ state: "unknown", opensAt: "", closesAt: "", source: "none", serverOffsetMs: 0, loaded: false });

let state = {
  phase: "boot", // boot | signin | loading | confirm-term | ready | error
  phaseError: "",
  mode: "desktop",
  version: "",
  connection: "open",
  session: { connected: false, account: null, profiles: [], loaded: false, signingIn: false },
  accountId: "",
  settings: { ...DEFAULT_SETTINGS, theme: "system", watchEveryMin: 5 },
  terms: null,
  termsLoading: false,
  newerTerm: null,
  termId: "",
  termState: null,
  catalog: emptyCatalog(),
  saved: emptySaved(),
  window: emptyWindow(),
  auto: { armed: false, job: null, loaded: false },
  curriculum: { loading: false, data: null, error: "" },
  log: [],
  view: typeof location !== "undefined" && ["plan", "enlist", "courses", "watch", "progress", "settings"].includes(location.hash.slice(1)) ? location.hash.slice(1) : "plan",
  selectedCourseId: "",
  hoverOfferingId: "",
  settleId: "",
  canUndo: false,
  canRedo: false,
  watchState: { checking: false, checkedAt: "", recent: [] },
  profCache: 0
};

const listeners = new Set();
let scheduled = false;
const raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame : (fn) => setTimeout(fn, 16);

export const getState = () => state;
export function setState(patch) {
  state = { ...state, ...(typeof patch === "function" ? patch(state) : patch) };
  if (scheduled) return;
  scheduled = true;
  raf(() => { scheduled = false; for (const fn of listeners) { try { fn(state); } catch (error) { console.error(error); } } });
}
export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const setCatalog = (patch) => setState((s) => ({ catalog: { ...s.catalog, ...patch } }));

export function addLog(level, message) {
  setState((s) => ({ log: [{ level, message, at: new Date().toISOString() }, ...s.log].slice(0, 120) }));
}

// --------------------------------------------------------------- appearance
export function applyAppearance(settings) {
  const root = document.documentElement;
  root.dataset.motion = settings.motion || "system";
  if (settings.theme === "light" || settings.theme === "dark") root.dataset.theme = settings.theme;
  else delete root.dataset.theme;
}

// ------------------------------------------------------------------- terms
export function targetTerm(s = state) {
  return s.terms?.available?.find((t) => String(t.id) === String(s.termId)) || (s.terms?.target && String(s.terms.target.id) === String(s.termId) ? s.terms.target : null);
}
export const currentTerm = (s = state) => s.terms?.current || null;
export const targetLabel = (opts) => termLabel(targetTerm(), opts);

function pickTerm(terms, settings) {
  const available = terms.available || [];
  const chosen = settings.targetTermId && available.find((t) => String(t.id) === String(settings.targetTermId));
  return chosen || terms.target || available.at(-1) || null;
}

// ---------------------------------------------------------------- boot flow
let events = null;
let windowTimer = null;

export async function start() {
  applyAppearance(state.settings);
  const health = await api.health();
  setState({ mode: health.mode || "desktop", version: health.version || "" });
  await hydrateFromHost();
  events = connectEvents({ onStatus: (status) => setState({ connection: status }) });
  events.on("hello", () => { if (state.phase !== "boot") refreshSession(); });
  events.on("session", () => refreshSession());
  events.on("terms", () => loadTerms());
  events.on("catalog-progress", (data) => { if (String(data.term) === String(state.catalog.termId)) setCatalog({ progress: { done: data.done || 0, total: data.total || 0, failed: data.failed || 0, running: true } }); });
  events.on("catalog-batch", (data) => mergeBatch(String(data.term), data.offerings || [], data.courses));
  events.on("catalog-done", (data) => {
    if (String(data.term) !== String(state.catalog.termId)) return;
    reindex.flush();
    setCatalog({ progress: null, indexedAt: data.indexedAt || new Date().toISOString(), complete: data.ok === false ? state.catalog.complete : data.complete !== false, stale: false, error: data.ok === false ? data.message || "Indexing stopped early." : "" });
    if (data.ok === false) toast({ title: "Couldn't finish loading classes", message: data.message || "Archers Hub stopped answering. Your saved copy is still usable.", tone: "warn", action: { label: "Try again", run: () => startIndex(state.termId, { force: true }) } });
    else if (data.failed) addLog("warn", `${data.failed} course(s) didn't load; they'll be retried on the next refresh.`);
  });
  events.on("window", (data) => { if (String(data.termId || state.termId) === String(state.termId)) setState({ window: { ...state.window, ...data, loaded: true } }); });
  events.on("auto-enlist", (job) => onAutoJob(job));
  events.on("enlistment-saved", (data) => { if (!data.termId || String(data.termId) === String(state.termId)) setState({ saved: { items: data.items || [], authoritative: true, checkedAt: data.checkedAt || new Date().toISOString(), loaded: true, loading: false, error: "" } }); });
  events.on("log", (entry) => setState((s) => ({ log: [{ level: entry.level || "info", message: entry.message, at: entry.at || new Date().toISOString() }, ...s.log].slice(0, 120) })));
  storage.subscribe((event) => {
    if (event.type === "quota") toast({ title: "Couldn't save your plan", message: "Browser storage is full. Export your plan from Settings to keep a copy.", tone: "error" });
    if (event.type === "corrupt") toast({ title: "A saved plan was damaged", message: "ArcherPlan kept a backup copy and started that term fresh.", tone: "warn" });
  });
  window.addEventListener("beforeunload", () => { storage.flush(); if (mirrorTimer) mirrorState({ keepalive: true }); });
  await refreshSession();
}

export async function refreshSession() {
  const s = await api.session();
  if (!s.ok) { setState({ phase: state.phase === "boot" ? "error" : state.phase, phaseError: s.message, session: { ...state.session, loaded: true } }); return; }
  const previous = state.session.account?.id;
  setState({ session: { connected: !!s.connected, account: s.account || null, profiles: s.profiles || [], loaded: true, signingIn: state.session.signingIn && !s.connected } });
  if (s.connected && s.account?.id) {
    if (s.account.id !== previous || state.phase === "signin" || state.phase === "boot" || state.phase === "error") await enterAccount(s.account);
  } else {
    clearInterval(windowTimer);
    setState({ phase: "signin" });
  }
}

async function enterAccount(account) {
  storage.flush();
  storage.registerAccount(account.id);
  const settings = { theme: "system", watchEveryMin: 5, ...storage.getSettings(account.id) };
  applyAppearance(settings);
  history.clear();
  setState({ accountId: account.id, settings, terms: null, termId: "", termState: null, catalog: emptyCatalog(), saved: emptySaved(), window: emptyWindow(), auto: { armed: false, job: null, loaded: false }, curriculum: { loading: false, data: null, error: "" }, phase: "loading", phaseError: "", canUndo: false, canRedo: false, selectedCourseId: "" });
  const terms = await loadTerms();
  if (!terms) return;
  const chosen = pickTerm(terms, settings);
  if (!chosen) { setState({ phase: "error", phaseError: "Archers Hub didn't list any terms for your account." }); return; }
  if (!settings.onboarded) { setState({ phase: "confirm-term", termId: String(chosen.id) }); return; }
  await enterTerm(String(chosen.id));
  setState({ phase: "ready" });
  if (state.view === "progress") loadCurriculum();
}

export async function loadTerms(force = false) {
  setState({ termsLoading: true });
  const res = await api.terms(force);
  setState({ termsLoading: false });
  if (!res.ok) {
    if (res.status === "authentication-required") { setState({ phase: "signin" }); return null; }
    if (!state.terms) setState({ phase: "error", phaseError: res.message || "Couldn't read your terms from Archers Hub." });
    else toast({ title: "Couldn't refresh terms", message: res.message, tone: "warn" });
    return null;
  }
  const terms = { campus: res.campus, current: res.current, target: res.target, available: sortTerms(res.available || []) };
  const chosen = state.settings.targetTermId && terms.available.find((t) => String(t.id) === String(state.settings.targetTermId));
  const newer = chosen && terms.target && compareTerms(terms.target, chosen) > 0 ? terms.target : null;
  setState({ terms, newerTerm: newer });
  return terms;
}

export async function finishOnboarding(termId) {
  updateSettings({ onboarded: true, targetTermId: String(termId) });
  await enterTerm(String(termId));
  setState({ phase: "ready" });
}

export async function switchTerm(termId) {
  if (String(termId) === String(state.termId)) return;
  updateSettings({ targetTermId: String(termId) });
  setState({ newerTerm: null });
  await enterTerm(String(termId));
}

async function enterTerm(termId) {
  storage.flush();
  history.clear();
  try {
    const result = migrateV019(kv, storage, { accountId: state.accountId, targetTermId: termId });
    if (result.migrated) toast({ title: "Brought over your old plan", message: `Imported ${result.summary} from ArcherPlan 0.19.`, tone: "success" });
  } catch { }
  const termState = storage.getTermState(state.accountId, termId);
  setState({ termId, termState, catalog: emptyCatalog(termId), saved: emptySaved(), window: emptyWindow(), auto: { armed: false, job: null, loaded: false }, selectedCourseId: termState.plans.find((p) => p.id === termState.activePlanId)?.items[0]?.courseCreationId || "", canUndo: false, canRedo: false, watchState: { checking: false, checkedAt: termState.watchState?.checkedAt || "", recent: termState.watchState?.recent || [] } });
  watchSnapshot = termState.watchState?.snapshot || null;
  await Promise.all([loadCatalog(termId), loadSaved(termId), loadWindow(termId), loadAuto(termId)]);
  loadCurriculum();
  scheduleWatchChecks();
  clearInterval(windowTimer);
  windowTimer = setInterval(() => { if (state.phase === "ready" && document.visibilityState === "visible") loadWindow(state.termId, { quiet: true }); }, 60000);
}

// ----------------------------------------------------------------- catalog
async function loadCatalog(termId) {
  setCatalog({ loading: true });
  const res = await api.catalog(termId);
  if (String(state.termId) !== String(termId)) return;
  const catalog = emptyCatalog(termId);
  if (res.ok) {
    for (const course of res.courses || []) catalog.courses.set(String(course.courseCreationId), course);
    for (const offering of res.offerings || []) addOffering(catalog, offering);
    catalog.index = buildIndex({ courses: [...catalog.courses.values()], offerings: [...catalog.byId.values()] });
    Object.assign(catalog, { version: 1, indexedAt: res.indexedAt || "", complete: !!res.complete, stale: !!res.stale, loaded: true });
  } else Object.assign(catalog, { loaded: true, error: res.status === "authentication-required" ? "" : res.message || "" });
  setState({ catalog });
  if (!res.ok || !res.complete || res.stale) startIndex(termId);
}

function addOffering(catalog, offering) {
  const cid = String(offering.courseCreationId);
  catalog.byId.set(offering.id, offering);
  if (!catalog.byCourse.has(cid)) catalog.byCourse.set(cid, []);
  catalog.byCourse.get(cid).push(offering);
  if (!catalog.courses.has(cid)) catalog.courses.set(cid, { code: offering.code, name: offering.name, courseCreationId: cid, termId: offering.termId });
}

function replaceCourseOfferings(catalog, cid, list) {
  for (const old of catalog.byCourse.get(cid) || []) catalog.byId.delete(old.id);
  catalog.byCourse.set(cid, []);
  for (const offering of list) addOffering(catalog, offering);
}

let pendingVersion = false;
const reindex = (() => {
  let timer = null;
  const run = () => {
    timer = null;
    if (!pendingVersion) return;
    pendingVersion = false;
    const c = state.catalog;
    c.index = buildIndex({ courses: [...c.courses.values()], offerings: [...c.byId.values()] });
    setCatalog({ version: c.version + 1 });
  };
  const fn = () => { pendingVersion = true; if (!timer) timer = setTimeout(run, 350); };
  fn.flush = () => { clearTimeout(timer); run(); };
  return fn;
})();

function mergeBatch(termId, offerings, courses) {
  const c = state.catalog;
  if (String(c.termId) !== termId) return;
  if (Array.isArray(courses)) for (const course of courses) c.courses.set(String(course.courseCreationId), course);
  const grouped = new Map();
  for (const o of offerings) { const cid = String(o.courseCreationId); if (!grouped.has(cid)) grouped.set(cid, []); grouped.get(cid).push(o); }
  for (const [cid, list] of grouped) replaceCourseOfferings(c, cid, list);
  reindex();
}

export async function startIndex(termId = state.termId, { force = false } = {}) {
  if (!state.session.connected || !termId) return;
  const plan = activePlan();
  const priority = plan ? plan.items.map((i) => i.courseCreationId) : [];
  setCatalog({ progress: { done: 0, total: 0, failed: 0, running: true }, error: "" });
  const res = await api.indexCatalog(termId, { priority, force });
  if (!res.ok) { setCatalog({ progress: null, error: res.message || "Couldn't start loading classes." }); toast({ title: "Couldn't load classes", message: res.message, tone: "warn" }); }
}

/** Live re-check of one course's sections (fresh from Archers Hub). */
export async function refreshCourse(courseCreationId) {
  const res = await api.course(state.termId, courseCreationId, true);
  if (!res.ok) { toast({ title: "Couldn't check live slots", message: res.message, tone: "warn" }); return null; }
  const c = state.catalog;
  replaceCourseOfferings(c, String(courseCreationId), res.offerings || []);
  if (res.course) c.courses.set(String(courseCreationId), { ...c.courses.get(String(courseCreationId)), ...res.course });
  reindex();
  reindex.flush();
  return res;
}

export const offeringsFor = (courseCreationId, s = state) => s.catalog.byCourse.get(String(courseCreationId)) || [];
export const courseInfo = (courseCreationId, s = state) => s.catalog.courses.get(String(courseCreationId)) || null;
export function findCourseByCode(code, s = state) {
  const target = String(code || "").toUpperCase().replace(/\s+/g, "");
  for (const course of s.catalog.courses.values()) if (String(course.code).toUpperCase().replace(/\s+/g, "") === target) return course;
  return null;
}

// ------------------------------------------------------ saved / window / auto
export async function loadSaved(termId = state.termId) {
  setState((s) => ({ saved: { ...s.saved, loading: true } }));
  const res = await api.saved(termId);
  if (String(state.termId) !== String(termId)) return;
  if (res.ok) setState({ saved: { items: res.items || [], authoritative: !!res.authoritative, checkedAt: res.checkedAt || new Date().toISOString(), loaded: true, loading: false, error: "" } });
  else setState((s) => ({ saved: { ...s.saved, loaded: true, loading: false, error: res.message || "" } }));
}

export async function loadWindow(termId = state.termId, { quiet = false } = {}) {
  const res = await api.window(termId);
  if (String(state.termId) !== String(termId)) return;
  if (res.ok) setState({ window: { ...res, loaded: true } });
  else if (!quiet) setState((s) => ({ window: { ...s.window, loaded: true, error: res.message } }));
}

async function loadAuto(termId) {
  const res = await api.autoJob(termId);
  if (String(state.termId) !== String(termId)) return;
  setState({ auto: { armed: !!res.armed, job: res.job || null, loaded: true } });
}

let lastPhase = "";
function onAutoJob(job) {
  if (!job || String(job.termId) !== String(state.termId)) return;
  setState({ auto: { armed: isActivePhase(job.phase), job, loaded: true } });
  if (job.message) addLog(job.phase === "failed" ? "error" : job.phase === "done" ? "success" : "info", job.message);
  if (job.phase === lastPhase) return;
  lastPhase = job.phase;
  if (job.phase === "done") {
    toast({ title: "Saved to Archers Hub", message: "Review your classes and press Final Submit there yourself.", tone: "success", timeout: 0, action: { label: "Open Archers Hub", run: () => api.openPortal("enlistment") } });
    notifyDiscord(`ArcherPlan saved your classes for ${targetLabel()}. Open Archers Hub to review and Final Submit.`);
    loadSaved();
  }
  if (job.phase === "failed") {
    toast({ title: "Auto-enlist stopped", message: job.message || "Archers Hub didn't accept the save.", tone: "error", timeout: 0 });
    notifyDiscord(`ArcherPlan couldn't finish auto-enlist for ${targetLabel()}: ${job.message || "unknown error"}`);
  }
}

/** Effective opening time: portal first, then the date the student typed. */
export function opensAt(s = state) {
  return s.window.opensAt || s.termState?.window?.opensAt || "";
}

export function enlistItems(s = state) {
  const ts = s.termState;
  if (!ts) return [];
  const plan = ts.plans.find((p) => p.id === ts.enlistPlanId) || ts.plans.find((p) => p.id === ts.activePlanId);
  const savedIds = new Set((s.saved.items || []).map((o) => String(o.courseCreationId)));
  const savedCodes = new Set((s.saved.items || []).map((o) => String(o.code).toUpperCase()));
  return toEnlistItems(plan, savedIds).filter((i) => !savedCodes.has(String(i.code).toUpperCase()));
}

export async function arm() {
  const items = enlistItems();
  if (!items.length) { toast({ title: "Nothing to enlist yet", message: "Place at least one class in your plan first.", tone: "warn" }); return false; }
  const res = await api.arm(state.termId, items, opensAt() || undefined, state.window.closesAt || state.termState?.window?.closesAt || undefined);
  if (!res.ok) { toast({ title: "Couldn't arm auto-enlist", message: res.message, tone: "error" }); return false; }
  setState({ auto: { armed: true, job: res.job, loaded: true } });
  addLog("info", `Auto-enlist armed with ${items.length} class(es).`);
  return true;
}

export async function disarm() {
  const res = await api.disarm(state.termId);
  if (!res.ok) { toast({ title: "Couldn't stop auto-enlist", message: res.message, tone: "error" }); return; }
  setState((s) => ({ auto: { ...s.auto, armed: false, job: s.auto.job ? { ...s.auto.job, phase: "disarmed" } : null } }));
  addLog("info", "Auto-enlist turned off.");
}

// --------------------------------------------------------------------- plan
export function activePlan(s = state) {
  const ts = s.termState;
  return ts ? ts.plans.find((p) => p.id === ts.activePlanId) || ts.plans[0] : null;
}

export function mutateTerm(fn, { record = true } = {}) {
  if (!state.accountId || !state.termId || !state.termState) return;
  if (record) history.push(state.termState);
  const next = storage.updateTermState(state.accountId, state.termId, fn);
  setState({ termState: next, canUndo: history.canUndo, canRedo: history.canRedo });
}

export function mutatePlan(fn) {
  mutateTerm((ts) => ({ ...ts, plans: ts.plans.map((p) => (p.id === ts.activePlanId ? fn(p) : p)) }));
}

export function undo() {
  const previous = history.undo(state.termState);
  if (!previous) return;
  const next = storage.updateTermState(state.accountId, state.termId, () => previous);
  setState({ termState: next, canUndo: history.canUndo, canRedo: history.canRedo });
}
export function redo() {
  const following = history.redo(state.termState);
  if (!following) return;
  const next = storage.updateTermState(state.accountId, state.termId, () => following);
  setState({ termState: next, canUndo: history.canUndo, canRedo: history.canRedo });
}

export function addPlan(copyFrom) {
  mutateTerm((ts) => {
    const letter = String.fromCharCode(65 + Math.min(25, ts.plans.length));
    const plan = { ...createPlan(`Plan ${letter}`), items: copyFrom ? structuredClone(copyFrom.items) : [] };
    return { ...ts, plans: [...ts.plans, plan], activePlanId: plan.id };
  });
}
export function deletePlan(id) {
  mutateTerm((ts) => {
    const plans = ts.plans.filter((p) => p.id !== id);
    if (!plans.length) plans.push(createPlan("Plan A"));
    const activePlanId = ts.activePlanId === id ? plans[0].id : ts.activePlanId;
    const enlistPlanId = ts.enlistPlanId === id ? activePlanId : ts.enlistPlanId;
    return { ...ts, plans, activePlanId, enlistPlanId };
  });
}
export const renamePlan = (id, name) => mutateTerm((ts) => ({ ...ts, plans: ts.plans.map((p) => (p.id === id ? { ...p, name: name.trim().slice(0, 40) || p.name } : p)) }));
export const selectPlan = (id) => mutateTerm((ts) => ({ ...ts, activePlanId: id }), { record: false });
export const setEnlistPlan = (id) => mutateTerm((ts) => ({ ...ts, enlistPlanId: id }));
export const setManualWindow = (opens, closes = "") => mutateTerm((ts) => ({ ...ts, window: { opensAt: opens, closesAt: closes } }), { record: false });

/** Other terms with a saved plan for this account (for "copy from"). */
export function otherTermPlans() {
  if (!state.accountId) return [];
  return storage.termIds(state.accountId).filter((id) => String(id) !== String(state.termId)).map((id) => {
    const ts = storage.getTermState(state.accountId, id);
    const plan = ts.plans.find((p) => p.id === ts.activePlanId) || ts.plans[0];
    const term = state.terms?.available?.find((t) => String(t.id) === String(id));
    return { termId: id, term, plan, count: plan?.items.length || 0 };
  }).filter((x) => x.count > 0);
}

export function copyCoursesFrom(plan) {
  mutatePlan((p) => {
    const items = [...p.items];
    for (const item of plan.items) {
      const course = courseInfo(item.courseCreationId) || findCourseByCode(item.code);
      const id = String(course?.courseCreationId || item.courseCreationId);
      if (items.some((i) => i.courseCreationId === id || String(i.code).toUpperCase() === String(item.code).toUpperCase())) continue;
      items.push({ courseCreationId: id, code: course?.code || item.code, name: course?.name || item.name || "", sectionCreationId: "", section: "", backups: [] });
    }
    return { ...p, items, updatedAt: new Date().toISOString() };
  });
}

let viewMemo = { key: [], value: null };
/** Everything the planner needs, memoized on its inputs. */
export function planView(s = state) {
  const key = [s.termState, s.catalog.version, s.catalog.termId, s.saved, s.settings.maxUnits];
  if (viewMemo.value && key.every((k, i) => k === viewMemo.key[i])) return viewMemo.value;
  const plan = activePlan(s);
  if (!plan) return null;
  const { offerings, missing } = resolvePlan(plan, s.catalog.byId, s.catalog.byCourse);
  const saved = s.saved.items || [];
  const savedCourseIds = new Set(saved.map((o) => String(o.courseCreationId)));
  const savedCodes = new Set(saved.map((o) => String(o.code).toUpperCase()));
  const isSaved = (x) => savedCourseIds.has(String(x.courseCreationId)) || savedCodes.has(String(x.code).toUpperCase());
  const planOfferings = offerings.filter((o) => !isSaved(o));
  const validation = validatePlan(planOfferings, saved, { maxUnits: Number(s.settings.maxUnits) || 0 });
  const colors = new Map(plan.items.map((item, i) => [String(item.courseCreationId), i % 8]));
  const conflictIds = new Set(validation.conflicts.flatMap((c) => [c.a, c.b]));
  const offeringByCourse = new Map(offerings.map((o) => [String(o.courseCreationId), o]));
  const value = { plan, offerings: planOfferings, allOfferings: offerings, offeringByCourse, missing, saved, isSaved, validation, colors, conflictIds };
  viewMemo = { key, value };
  return value;
}

// ----------------------------------------------------------------- settings
export function updateSettings(patch) {
  if (!state.accountId) return;
  const next = storage.updateSettings(state.accountId, (s) => ({ ...s, ...patch }));
  const settings = { theme: "system", watchEveryMin: 5, ...next };
  setState({ settings });
  applyAppearance(settings);
  if ("notifyWatches" in patch || "watchEveryMin" in patch) scheduleWatchChecks();
}

// ---------------------------------------------------------------- curriculum
export async function loadCurriculum(force = false) {
  if (state.curriculum.loading || (state.curriculum.data && !force)) return;
  setState({ curriculum: { ...state.curriculum, loading: true, error: "" } });
  const res = await api.curriculum(force);
  setState({ curriculum: res.ok ? { loading: false, data: res, error: "" } : { loading: false, data: state.curriculum.data, error: res.message || "Couldn't load your curriculum." } });
}

// ------------------------------------------------------------------ watches
let watchSnapshot = null;
let watchTimer = null;

export function scheduleWatchChecks() {
  clearInterval(watchTimer);
  const minutes = Math.max(2, Number(state.settings.watchEveryMin) || 5);
  if (!state.settings.notifyWatches || !state.termState?.watches?.length) return;
  watchTimer = setInterval(() => { if (state.session.connected) checkWatches(); }, minutes * 60000);
}

export function addWatch(watch) {
  mutateTerm((ts) => (ts.watches.some((w) => w.id === watch.id) ? ts : { ...ts, watches: [...ts.watches, watch] }), { record: false });
  scheduleWatchChecks();
}
export function removeWatch(id) {
  mutateTerm((ts) => ({ ...ts, watches: ts.watches.filter((w) => w.id !== id) }), { record: false });
  scheduleWatchChecks();
}

export async function checkWatches() {
  const watches = state.termState?.watches || [];
  if (!watches.length || state.watchState.checking) return;
  setState((s) => ({ watchState: { ...s.watchState, checking: true } }));
  const ids = new Set();
  for (const w of watches) {
    const id = w.courseCreationId || findCourseByCode(w.code)?.courseCreationId;
    if (id) ids.add(String(id));
  }
  const fresh = [];
  for (const id of ids) {
    const res = await api.course(state.termId, id, true);
    if (res.ok) { fresh.push(...(res.offerings || [])); replaceCourseOfferings(state.catalog, id, res.offerings || []); }
  }
  reindex();
  const snap = snapshot(fresh, watches);
  const changes = diffSnapshots(watchSnapshot, snap, watches);
  watchSnapshot = snap;
  const checkedAt = new Date().toISOString();
  const recent = [...changes.map((c) => ({ ...c, at: checkedAt })), ...state.watchState.recent].slice(0, 40);
  setState({ watchState: { checking: false, checkedAt, recent } });
  mutateTerm((ts) => ({ ...ts, watchState: { snapshot: snap, checkedAt, recent } }), { record: false });
  if (changes.length) {
    const important = changes.filter((c) => c.kind === "slots-opened" || c.kind === "new-section");
    if (important.length) toast({ title: important.length === 1 ? describeChange(important[0]) : `${important.length} watched classes changed`, message: important.length > 1 ? important.slice(0, 3).map(describeChange).join(" · ") : "", tone: "success", timeout: 9000 });
    for (const c of changes) addLog("info", describeChange(c));
    if (state.settings.discordWebhook) api.discordNotify({ webhookUrl: state.settings.discordWebhook, ...discordPayload(changes, { userId: state.settings.discordUserId, termName: targetLabel() }) });
  }
}

function notifyDiscord(content) {
  const { discordWebhook, discordUserId } = state.settings;
  if (!discordWebhook) return;
  const valid = /^\d{6,20}$/.test(String(discordUserId || ""));
  api.discordNotify({ webhookUrl: discordWebhook, content: `${valid ? `<@${discordUserId}> ` : ""}${content}`, allowed_mentions: valid ? { users: [String(discordUserId)] } : { parse: [] } });
}

// ------------------------------------------------------------- ArcherEye
const profCache = new Map();
export function profInfo(name) {
  const key = String(name || "").trim().toUpperCase();
  if (!key || key === "TBA") return null;
  if (profCache.has(key)) return profCache.get(key);
  profCache.set(key, null);
  api.archerEye(name).then((res) => { if (res && res.live) { profCache.set(key, res); setState((s) => ({ profCache: s.profCache + 1 })); } });
  return null;
}

// ----------------------------------------------------------------- session
export async function signIn() {
  setState((s) => ({ session: { ...s.session, signingIn: true } }));
  const res = await api.signIn();
  if (!res.ok) { setState((s) => ({ session: { ...s.session, signingIn: false } })); toast({ title: "Couldn't open Archers Hub", message: res.message, tone: "error" }); }
}
export async function addAccount() { const res = await api.addAccount(); if (!res.ok) toast({ title: "Couldn't add an account", message: res.message, tone: "error" }); }
export async function selectAccount(profileKey) { storage.flush(); const res = await api.selectAccount(profileKey); if (!res.ok) toast({ title: "Couldn't switch accounts", message: res.message, tone: "error" }); }
export async function signOut() { storage.flush(); await api.signOut(); await refreshSession(); }
export async function forgetAccount(profileKey) { const res = await api.forgetAccount(profileKey); if (res.ok) setState((s) => ({ session: { ...s.session, profiles: res.profiles || s.session.profiles.filter((p) => p.profileKey !== profileKey) } })); }

const VIEW_NAMES = ["plan", "enlist", "courses", "watch", "progress", "settings"];
export function navigate(view) {
  if (!VIEW_NAMES.includes(view) || state.view === view) return;
  setState({ view });
  try { history.replaceState(null, "", `#${view}`); } catch { }
  if (view === "progress") loadCurriculum();
}
export function initialView() {
  const hash = typeof location !== "undefined" ? location.hash.slice(1) : "";
  return VIEW_NAMES.includes(hash) ? hash : "plan";
}
