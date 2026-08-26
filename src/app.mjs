import { classMatches, conflictsFor, countConflicts, formatTime, meetingModality, meetingOccurrences, minutesFromTime, parseCourseSearchQuery } from "./domain.mjs";

const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const DAY_LABELS = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"];
const CALENDAR_START = 7 * 60;
const CALENDAR_END = 20 * 60;
const SLOT_HEIGHT = 58;
const FINDER_PAGE_SIZE = 72;
const ADVANCED_PAGE_SIZE = 120;

let classCatalog = [];
const termCatalogs = { incoming: [] };

let activeFilter = "all";
let searchQuery = "";
let planOccurrences = [];
let registeredClasses = [];
let pendingBaselineClasses = [];
let scheduleLoading = false;
let draggedPayload = null;
let activeTerm = "incoming";
let curriculumCourses = [];
let curriculumLive = false;
let courseSearchTimer = null;
let courseSearchSerial = 0;
let courseSearchController = null;
let finderLoading = false;
let finderVisibleLimit = FINDER_PAGE_SIZE;
let suppressCourseSuggestions = false;
let courseSuggestions = [];
let activeAccount = null;
let bootstrappedAccountId = "";
let watchlistIds = new Set();
let courseWatchCodes = new Set();
let watchedOfferingKeys = new Set();
let watchedOfferingSnapshots = new Map();
let watchedCourseSnapshots = new Map();
let classWatchKeys = new Set();
let classWatchSnapshots = new Map();
let watchSearchQuery = "";
let watchCourseSuggestions = [];
let watchSearchSerial = 0;
let lastCourseFinderKeys = new Set();
let courseDirectory = [];
let courseCatalogLoaded = false;
let discordWebhook = "";
let discordUserId = "";
let archerEyeLoading = new Set();
const archerEyeAttempts = new Map();
let archerEyeSyncPromise = null;
let advancedSearchQuery = "";
let advancedSearchCourses = [];
let advancedSearchLoading = false;
let advancedCatalogLoaded = false;
let advancedSearchFilters = { modality: "all", courseType: "all", professor: "", day: "all", minTime: "", maxTime: "", curriculum: "all", hideFullOnline: false, hideFullOnsite: false, hideHybrid: false };
let advancedSearchWatches = [];
let advancedSearchWatchSnapshots = new Map();
let advancedSearchTimer = null;
let advancedSearchSerial = 0;
let advancedSearchController = null;
let advancedVisibleLimit = ADVANCED_PAGE_SIZE;
let sourceRefreshPromise = null;
const archerEyeByProfessor = new Map();
const ARCHER_EYE_REST_URL = "https://ddvjopekbvcynkechbzq.supabase.co/rest/v1/rpc/get_unified_reviews";
const ARCHER_EYE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRkdmpvcGVrYnZjeW5rZWNoYnpxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3MDcxNzkzNDIsImV4cCI6MjAyMjc1NTM0Mn0._G9jnHN04ajgll0xzs5at0Nh1p9nO6xU_TcbBT29YcA";
let flowchartCourseCodes = [];
let flowchartModel = { source: "", courses: [], dependencyCount: 0, hardCount: 0, softCount: 0, corequisiteCount: 0, confidence: 0, warnings: [] };
let curriculumSummary = { required: 0, earned: 0, currentTermUnits: 0, completedTerms: 0 };
let autoEnlistEnabled = false;
let autoEnlistInFlight = false;
let autoEnlistStatusInFlight = false;
let autoEnlistCompletedFingerprint = "";
let preparedPlanFingerprint = "";
let autoEnlistLastCheck = 0;
let enlistmentStatusSynced = false;
let enlistmentStatusSyncInFlight = false;
let enlistmentSyncRetryTimer = null;
let enlistmentSyncRetryCount = 0;
let savedEnlistmentKeys = new Set();

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const setText = (selector, value) => { const node = $(selector); if (node) node.textContent = value; };
function storageGet(key, fallback = null) { try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; } }
function storageJson(key, fallback) { try { const raw = storageGet(key); if (raw === null || raw === "") return fallback; const parsed = JSON.parse(raw); return parsed ?? fallback; } catch { return fallback; } }
function storageArray(key) { const value = storageJson(key, []); return Array.isArray(value) ? value : []; }
function storageSet(key, value) { try { localStorage.setItem(key, String(value)); return true; } catch { return false; } }
function hideSuggestions(selector = "#searchSuggestions") {
  const host = $(selector);
  if (!host) return;
  host.classList.remove("visible");
  host.innerHTML = "";
}

try {
  const cachedArcherEye = storageJson("archerplan.archerEyeCache", {});
  Object.entries(cachedArcherEye).forEach(([name, stats]) => archerEyeByProfessor.set(name, stats));
} catch { }

function cloneClass(id) { return classCatalog.find((item) => item.id === id); }

function accountStorageKey(field) {
  const id = activeAccount?.id || "signed-out";
  return `archerplan.account.${id}.${field}`;
}

function exactProfessorName(name) {
  return String(name || "").trim().replace(/\s+/g, " ");
}

function professorTokens(name) {
  return [...new Set((exactProfessorName(name).toUpperCase().match(/[A-ZÀ-ÖØ-Ý]+(?:'[A-ZÀ-ÖØ-Ý]+)?/g) || []).filter((token) => token.length > 1))];
}

function professorLastName(name) {
  const normalized = exactProfessorName(name).toUpperCase();
  const tokens = professorTokens(normalized);
  if (!tokens.length) return "";
  const comma = normalized.indexOf(",");
  if (comma >= 0) return normalized.slice(0, comma).trim().replace(/[^A-ZÀ-ÖØ-Ý'-]/g, "") || tokens[0];
  return normalized.split(/\s+/).at(-1)?.replace(/[^A-ZÀ-ÖØ-Ý'-]/g, "") || tokens[tokens.length - 1];
}

function professorGivenNames(name) {
  const normalized = exactProfessorName(name).toUpperCase();
  const tokens = professorTokens(normalized);
  if (!tokens.length) return [];
  const comma = normalized.indexOf(",");
  return comma >= 0 ? professorTokens(normalized.slice(comma + 1)) : tokens.slice(0, -1);
}

function professorNamesEquivalent(left, right) {
  const a = new Set(professorTokens(left));
  const b = new Set(professorTokens(right));
  return a.size > 1 && b.size > 1 && ([...a].every((token) => b.has(token)) || [...b].every((token) => a.has(token)));
}

// Legacy match branches retained conceptually: lastNameMatches.length === 1; lastNameMatches.length > 1.
function professorIdentityCandidates(name) {
  const normalized = exactProfessorName(name).toUpperCase();
  const tokens = professorTokens(normalized);
  if (!tokens.length) return [];
  const comma = normalized.indexOf(",");
  if (comma >= 0) return [{ last: normalized.slice(0, comma).trim().replace(/[^A-ZÀ-ÖØ-Ý'-]/g, ""), given: professorTokens(normalized.slice(comma + 1)) }];
  const candidates = [{ last: tokens.at(-1), given: tokens.slice(0, -1) }];
  if (tokens.length > 1) candidates.push({ last: tokens[0], given: tokens.slice(1) });
  return candidates;
}

function professorIdentityScore(left, right) {
  let best = 0;
  for (const a of professorIdentityCandidates(left)) for (const b of professorIdentityCandidates(right)) {
    if (!a.last || !b.last || a.last !== b.last) continue;
    const overlap = a.given.filter((token) => b.given.includes(token)).length;
    best = Math.max(best, 100 + overlap * 10 + (a.given.length === b.given.length ? 1 : 0));
  }
  return best;
}

function findArcherEyeStats(professor) {
  const requested = exactProfessorName(professor);
  if (!requested) return null;
  const entries = [...archerEyeByProfessor.entries()];
  const exact = entries.find(([name]) => exactProfessorName(name).toUpperCase() === requested.toUpperCase());
  if (exact) return exact[1];
  const ranked = entries.map(([name, stats]) => ({ name, stats, score: professorIdentityScore(name, requested) })).filter((item) => item.score > 0).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  if (ranked[0]) return ranked[0].stats;
  const equivalent = entries.find(([name]) => professorNamesEquivalent(name, requested));
  return equivalent?.[1] || null;
}

function archerEyeBoolean(value) {
  return value === true || value === 1 || String(value || "").toLowerCase() === "true" || String(value || "").toLowerCase() === "yes";
}

function archerEyePercent(rows, field) {
  if (!rows.length) return "—";
  return `${Math.round((rows.filter((row) => archerEyeBoolean(row[field])).length / rows.length) * 100)}%`;
}

async function fetchArcherEyeDirect(professor) {
  const requested = exactProfessorName(professor);
  if (!requested) return null;
  const response = await fetch(ARCHER_EYE_REST_URL, {
    method: "POST",
    headers: { apikey: ARCHER_EYE_ANON_KEY, Authorization: `Bearer ${ARCHER_EYE_ANON_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ p_fetch_type: "all", p_fetch_id: null, p_filter_course: "All Courses", p_filter_date: "All Time", p_search_query: requested.toUpperCase(), p_sort_by: "created_at", p_sort_order: "DESC" }),
    cache: "no-store"
  });
  if (!response.ok) return null;
  const payload = await response.json();
  const candidates = (Array.isArray(payload) ? payload : []).map((row) => ({ row, score: professorIdentityScore(`${row.prof_last_name || ""}, ${row.prof_first_name || ""}`, requested) })).filter((item) => item.score > 0).sort((left, right) => right.score - left.score);
  if (!candidates.length) return null;
  const bestScore = candidates[0].score;
  const rows = candidates.filter((item) => item.score === bestScore).map((item) => item.row);
  const representative = rows[0];
  const workload = ["Low", "Medium", "High"].map((label) => ({ label, count: rows.filter((row) => String(row.workload || "").toLowerCase() === label.toLowerCase()).length })).sort((left, right) => right.count - left.count)[0]?.label || "—";
  const matchedName = `${String(representative.prof_last_name || "").trim()}, ${String(representative.prof_first_name || "").trim()}`.replace(/^,\s*|,\s*$/g, "");
  return {
    live: true,
    source: "ArcherEye public review data",
    professor: requested,
    matchedName,
    matchMode: bestScore > 100 ? "last-name-first-name" : "last-name-unique",
    stats: { again: archerEyePercent(rows, "retakability"), attainable: archerEyePercent(rows, "dl_attainable"), leniency: archerEyePercent(rows, "lenient"), workload, reviews: rows.length },
    url: representative.prof_tag ? `https://www.archer-eye.com/professor/${encodeURIComponent(representative.prof_tag)}` : `https://www.archer-eye.com/search?query=${encodeURIComponent(requested)}`
  };
}

function classMeetings(classItem) {
  const unique = new Map();
  meetingOccurrences(classItem).filter((meeting) => DAY_NAMES.includes(meeting.day)).forEach((meeting) => {
    const key = [meeting.day, meeting.start, meeting.end, meeting.room, meeting.modality].join("|");
    if (!unique.has(key)) unique.set(key, meeting);
  });
  return [...unique.values()];
}

function classIdentityToken(value) { return String(value || "").replace(/[^a-z0-9]/gi, "").toUpperCase(); }

function classIdentity(item) {
  const code = classIdentityToken(item?.code);
  const sectionText = String(item?.section || "").trim();
  const section = classIdentityToken(sectionText.match(/\b[A-Z]{1,3}\d{1,3}[A-Z]?\b/i)?.[0] || sectionText);
  if (code && section) return `code:${code}|section:${section}`;
  const courseCreationId = String(item?.courseCreationId || "").trim();
  const sectionCreationId = String(item?.sectionCreationId || "").trim();
  return courseCreationId || sectionCreationId ? `id:${courseCreationId}|section:${sectionCreationId}` : "";
}

function isRegisteredClass(item) {
  const identity = classIdentity(item);
  return Boolean(identity && (registeredClasses.some((candidate) => classIdentity(candidate) === identity) || savedEnlistmentKeys.has(identity)));
}

function pendingPlanClasses() {
  return [...new Set(planOccurrences.map((event) => event.classId))].map(cloneClass).filter(Boolean).filter((item) => !isRegisteredClass(item));
}

function registeredCalendarOccurrences() {
  return registeredClasses.flatMap((classItem) => classMeetings(classItem).map((meeting, index) => ({ id: `registered-${classItem.id}-${meeting.day}-${index}`, classId: classItem.id, day: meeting.day, start: meeting.start, end: meeting.end, room: meeting.room, modality: meeting.modality, registered: true })));
}

function calendarOccurrences() { return [...registeredCalendarOccurrences(), ...planOccurrences]; }

function setScheduleLoading(loading, message = "Syncing saved classes from Archers Hub…") {
  scheduleLoading = Boolean(loading);
  const grid = $("#calendarGrid");
  if (grid) grid.classList.toggle("is-loading", scheduleLoading);
  const overlay = $("#scheduleLoadingOverlay");
  if (overlay) {
    overlay.classList.toggle("hidden", !scheduleLoading);
    overlay.querySelector("strong")?.replaceChildren(document.createTextNode(message));
  }
}

function classMap(items) {
  return new Map(items.map((item) => [classIdentity(item), item]).filter(([key]) => key));
}

function pendingPlanChanges() {
  const baseline = classMap(pendingBaselineClasses);
  const current = classMap(pendingPlanClasses());
  const changes = [];
  current.forEach((item, identity) => { if (!baseline.has(identity)) changes.push({ type: "added", item }); });
  baseline.forEach((item, identity) => { if (!current.has(identity)) changes.push({ type: "removed", item }); });
  return changes.sort((left, right) => `${left.type}:${left.item.code}:${left.item.section}`.localeCompare(`${right.type}:${right.item.code}:${right.item.section}`));
}

function renderPlannerBuckets() {
  const registeredHost = $("#registeredClassList");
  const pendingHost = $("#pendingClassList");
  const registered = [...registeredClasses].sort((left, right) => `${left.code}${left.section}`.localeCompare(`${right.code}${right.section}`));
  const pending = pendingPlanClasses().sort((left, right) => `${left.code}${left.section}`.localeCompare(`${right.code}${right.section}`));
  if (registeredHost) registeredHost.innerHTML = registered.length ? registered.map((item) => `<span class="planner-course-pill registered"><strong>${escapeHtml(item.code)}</strong><small>${escapeHtml(item.section || "TBA")} · Already registered</small></span>`).join("") : `<span class="planner-empty">No registered classes synced yet.</span>`;
  if (pendingHost) pendingHost.innerHTML = pending.length ? pending.map((item) => `<span class="planner-course-pill pending"><strong>${escapeHtml(item.code)}</strong><small>${escapeHtml(item.section || "TBA")} · Not yet registered</small></span>`).join("") : `<span class="planner-empty">Add incoming-term classes from Course Finder.</span>`;
  setText("#registeredClassCount", String(registered.length));
  setText("#pendingClassCount", String(pending.length));
  renderPlanChanges();
}

function renderPlanChanges() {
  const host = $("#planChanges");
  if (!host) return;
  const changes = pendingPlanChanges();
  const additions = changes.filter((change) => change.type === "added").length;
  const removals = changes.filter((change) => change.type === "removed").length;
  host.innerHTML = `<div class="change-heading"><div><span>PREPARED SAVE &amp; NEXT</span><strong>${changes.length ? `${additions} added · ${removals} removed` : "No pending changes"}</strong></div><small>${changes.length ? "Only changed, not-yet-registered classes are staged. Registered classes stay untouched." : "Registered classes stay in the planner; add a new class to stage it."}</small></div>${changes.length ? `<div class="change-list">${changes.map((change) => { const item = change.item; const prefix = change.type === "added" ? "+" : "−"; return `<div class="plan-change ${change.type}"><b>${prefix}</b><div><strong>${escapeHtml(item.code)} · ${escapeHtml(item.section || "TBA")}</strong><span>${escapeHtml(item.name || "Incoming-term class")} · ${escapeHtml(item.days?.join(" · ") || "Schedule pending")} · ${formatTime(item.start)}–${formatTime(item.end)}</span></div><em>${change.type === "added" ? "New" : "Removed"}</em></div>`; }).join("")}</div>` : ""}`;
}

function dedupePlanOccurrences(events) {
  const seen = new Set();
  return events.filter((event) => {
    const key = [event?.classId, event?.day, event?.start, event?.end, event?.room, event?.modality].join("|");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function mergeUniqueClassCatalog(items) {
  const merged = new Map();
  for (const item of items.filter(Boolean)) {
    const key = classIdentity(item) || `id:${item.id || "unknown"}`;
    const existing = merged.get(key);
    if (!existing) {
      merged.set(key, item);
      continue;
    }
    const meetings = [...classMeetings(existing), ...classMeetings(item)];
    merged.set(key, {
      ...existing,
      ...item,
      id: existing.id || item.id,
      meetings: dedupePlanOccurrences(meetings.map((meeting, index) => ({ ...meeting, id: `${key}-${meeting.day}-${index}`, classId: key }))).map(({ id, classId, ...meeting }) => meeting)
    });
  }
  return [...merged.values()];
}

function replaceClassCatalog(items) {
  const previous = classCatalog;
  const next = mergeUniqueClassCatalog(items);
  const canonicalByIdentity = new Map(next.map((item) => [classIdentity(item), item.id]));
  const remap = new Map(previous.map((item) => [item.id, canonicalByIdentity.get(classIdentity(item)) || item.id]));
  planOccurrences = dedupePlanOccurrences(planOccurrences.map((event) => ({ ...event, classId: remap.get(event.classId) || event.classId })));
  registeredClasses = registeredClasses.map((item) => next.find((candidate) => classIdentity(candidate) === classIdentity(item)) || item);
  pendingBaselineClasses = pendingBaselineClasses.map((item) => next.find((candidate) => classIdentity(candidate) === classIdentity(item)) || item);
  classCatalog = next;
  return next;
}

function savedAccounts() {
  const accounts = storageJson("archerplan.accounts", []);
  return Array.isArray(accounts) ? accounts : [];
}

function rememberAccount(account) {
  if (!account?.id) return;
  const profiles = savedAccounts().filter((item) => item.profileKey !== account.profileKey && item.id !== account.id);
  profiles.unshift(account);
  storageSet("archerplan.accounts", JSON.stringify(profiles.slice(0, 8)));
  renderSavedAccounts();
}

function renderSavedAccounts() {
  const host = $("#savedAccounts");
  if (!host) return;
  const profiles = savedAccounts();
  host.innerHTML = profiles.length ? profiles.map((account) => `<button class="saved-account ${account.profileKey === activeAccount?.profileKey ? "active" : ""}" data-profile-key="${escapeHtml(account.profileKey || "Default")}"><span class="saved-account-avatar">${initials(account.name)}</span><span><strong>${escapeHtml(account.name)}</strong><small>${escapeHtml(account.id)}</small></span>${account.profileKey === activeAccount?.profileKey ? "<em>Active</em>" : ""}</button>`).join("") : `<div class="account-empty">No saved accounts yet.</div>`;
  $$('[data-profile-key]').forEach((button) => button.addEventListener("click", () => {
    saveAccountData();
    $("#accountPopover").classList.add("hidden");
    sendNative("select-account", { profileKey: button.dataset.profileKey });
  }));
}

function saveAccountData() {
  if (!activeAccount?.id) return false;
  const plannedIds = [...new Set(planOccurrences.map((event) => event.classId))];
  const cachedIds = [...new Set(plannedIds)];
  const plannedClasses = cachedIds.map(cloneClass).filter(Boolean);
  const values = new Map([
    ["plan", { classes: plannedClasses, occurrences: planOccurrences }],
    ["registeredClasses", registeredClasses],
    ["pendingBaselineClasses", pendingBaselineClasses],
    ["watchlist", [...watchlistIds]],
    ["watchCourses", [...courseWatchCodes]],
    ["watchedOfferingKeys", [...watchedOfferingKeys]],
    ["watchSnapshots", Object.fromEntries(watchedOfferingSnapshots)],
    ["watchCourseSnapshots", Object.fromEntries(watchedCourseSnapshots)],
    ["classWatchKeys", [...classWatchKeys]],
    ["classWatchSnapshots", Object.fromEntries(classWatchSnapshots)],
    ["courseOfferings", [...lastCourseFinderKeys]],
    ["discordWebhook", discordWebhook],
    ["discordUserId", discordUserId],
    ["advancedFilters", advancedSearchFilters],
    ["advancedQuery", advancedSearchQuery],
    ["advancedSearchWatches", advancedSearchWatches],
    ["advancedSearchWatchSnapshots", Object.fromEntries(advancedSearchWatchSnapshots)],
    ["autoEnlist", { enabled: autoEnlistEnabled, completedFingerprint: autoEnlistCompletedFingerprint }],
    ["enlistmentStatusSynced", enlistmentStatusSynced ? "1" : "0"],
    ["savedEnlistmentKeys", [...savedEnlistmentKeys]],
    ["flowchartCodes", flowchartCourseCodes],
    ["flowchartModel", flowchartModel],
    ["windowStart", $("#windowStart")?.value || ""],
    ["windowEnd", $("#windowEnd")?.value || ""]
  ]);
  let saved = true;
  for (const [field, value] of values) saved = storageSet(accountStorageKey(field), typeof value === "string" ? value : JSON.stringify(value)) && saved;
  return saved;
}

function loadAccountData(account) {
  if (activeAccount?.id && activeAccount.id !== account.id) saveAccountData();
  activeAccount = account;
  watchlistIds = new Set(storageArray(accountStorageKey("watchlist")));
  courseWatchCodes = new Set(storageArray(accountStorageKey("watchCourses")).map((code) => String(code).toUpperCase()));
  watchedOfferingKeys = new Set(storageArray(accountStorageKey("watchedOfferingKeys")));
  watchedOfferingSnapshots = new Map(Object.entries(storageJson(accountStorageKey("watchSnapshots"), {})));
  watchedCourseSnapshots = new Map(Object.entries(storageJson(accountStorageKey("watchCourseSnapshots"), {})));
  classWatchKeys = new Set(storageArray(accountStorageKey("classWatchKeys")));
  classWatchSnapshots = new Map(Object.entries(storageJson(accountStorageKey("classWatchSnapshots"), {})));
  lastCourseFinderKeys = new Set(storageArray(accountStorageKey("courseOfferings")));
  discordWebhook = storageGet(accountStorageKey("discordWebhook"), "") || "";
  discordUserId = storageGet(accountStorageKey("discordUserId"), "") || "";
  advancedSearchFilters = { ...advancedSearchFilters, ...storageJson(accountStorageKey("advancedFilters"), {}) };
  advancedSearchQuery = storageGet(accountStorageKey("advancedQuery"), "") || "";
  advancedSearchWatches = storageArray(accountStorageKey("advancedSearchWatches"));
  advancedSearchWatchSnapshots = new Map(Object.entries(storageJson(accountStorageKey("advancedSearchWatchSnapshots"), {})));
  flowchartCourseCodes = storageArray(accountStorageKey("flowchartCodes"));
  flowchartModel = storageJson(accountStorageKey("flowchartModel"), {}) || {};
  flowchartModel = { source: "", courses: [], dependencyCount: 0, hardCount: 0, softCount: 0, corequisiteCount: 0, confidence: 0, warnings: [], ...flowchartModel };
  let autoSettings = {};
  autoSettings = storageJson(accountStorageKey("autoEnlist"), {});
  autoEnlistEnabled = autoSettings.enabled === true;
  autoEnlistCompletedFingerprint = String(autoSettings.completedFingerprint || "");
  enlistmentStatusSynced = storageGet(accountStorageKey("enlistmentStatusSynced"), "0") === "1";
  savedEnlistmentKeys = new Set(storageArray(accountStorageKey("savedEnlistmentKeys")));
  const storedPlan = storageJson(accountStorageKey("plan"), { classes: [], occurrences: [] });
  const storedRegistered = storageJson(accountStorageKey("registeredClasses"), []);
  registeredClasses = Array.isArray(storedRegistered) ? storedRegistered : [];
  classCatalog = [];
  const storedClasses = Array.isArray(storedPlan.classes) ? storedPlan.classes : [];
  replaceClassCatalog([...storedClasses, ...registeredClasses]);
  if (!registeredClasses.length && savedEnlistmentKeys.size) registeredClasses = classCatalog.filter((item) => savedEnlistmentKeys.has(classIdentity(item)));
  courseDirectory = [];
  courseCatalogLoaded = false;
  termCatalogs.incoming = classCatalog;
  setText("#enlistmentSyncStatus", enlistmentStatusSynced ? "Planner from Hub" : "Not synced");
  if (!courseWatchCodes.size && watchlistIds.size) {
    watchlistIds.forEach((id) => { const item = classCatalog.find((course) => course.id === id); if (item?.code) courseWatchCodes.add(item.code.toUpperCase()); });
    watchlistIds = new Set();
  }
  const storedOccurrences = Array.isArray(storedPlan.occurrences) ? storedPlan.occurrences : [];
  planOccurrences = dedupePlanOccurrences(storedOccurrences.flatMap((event) => {
    const classId = event?.classId;
    const classItem = classCatalog.find((item) => item.id === classId);
    if (!classItem) return [];
    const meeting = classMeetings(classItem).find((candidate) => candidate.day === event.day && candidate.start === event.start && candidate.end === event.end) || classMeetings(classItem).find((candidate) => candidate.day === event.day);
    return meeting ? [{ id: String(event.id || `${classItem.id}-${meeting.day}`), classId: classItem.id, day: meeting.day, start: event.start || meeting.start, end: event.end || meeting.end, room: event.room || meeting.room, modality: event.modality || meeting.modality }] : [];
  }));
  planOccurrences = planOccurrences.filter((event) => !isRegisteredClass(cloneClass(event.classId)));
  const storedBaseline = storageJson(accountStorageKey("pendingBaselineClasses"), null);
  pendingBaselineClasses = (Array.isArray(storedBaseline) ? storedBaseline : pendingPlanClasses()).map((item) => classCatalog.find((candidate) => classIdentity(candidate) === classIdentity(item)) || item).filter((item) => !isRegisteredClass(item));
  $("#discordWebhook").value = discordWebhook;
  $("#discordUserId").value = discordUserId;
  $("#advancedSearchInput").value = advancedSearchQuery;
  applyAdvancedFilterInputs();
  $("#windowStart").value = storageGet(accountStorageKey("windowStart"), "2026-08-24T09:00") || "2026-08-24T09:00";
  $("#windowEnd").value = storageGet(accountStorageKey("windowEnd"), "2026-08-28T23:59") || "2026-08-28T23:59";
  $("#autoEnlistToggle").checked = autoEnlistEnabled;
  updateAutoEnlistUi();
  restorePrerequisiteInputs();
  renderCalendar(); renderClassList(); renderWatchlist();
  hydrateArcherEyeStats();
}

function applySessionState(result) {
  const connected = result?.connected === true;
  if (!connected && activeAccount && result?.status !== "signed-out") return;
  $("#signinGate").classList.toggle("signed-in", connected);
  $("#landingStatus").textContent = connected ? "Saved Archers Hub session restored." : "Sign in to load your incoming-term courses.";
  $(".signin-state").classList.toggle("connected", connected);
  setText("#archerHubConnection", connected ? "Direct Archers Hub connection" : "Sign-in required");
  $("#connectHubLabel").textContent = connected ? "Archers Hub connected" : "Connect Archers Hub";
  if (!connected) { activeAccount = null; bootstrappedAccountId = ""; courseSuggestions = []; classCatalog = []; termCatalogs.incoming = []; registeredClasses = []; pendingBaselineClasses = []; planOccurrences = []; setScheduleLoading(false); renderCalendar(); renderClassList(); return; }
  const account = { id: result.account?.id || "dlsu-student", name: result.account?.name || "DLSU Student", profileKey: result.account?.profileKey || "Default" };
  if (activeAccount?.id !== account.id || activeAccount?.profileKey !== account.profileKey) loadAccountData(account);
  rememberAccount(account);
  $("#profileName").textContent = account.name.split(/\s+/)[0] || "Student";
  $("#profileAvatar").textContent = initials(account.name);
  $("#accountFullName").textContent = account.name;
  $("#accountStudentId").textContent = account.id;
  if (bootstrappedAccountId !== account.id) {
    bootstrappedAccountId = account.id;
    setScheduleLoading(true, "Loading saved classes from Archers Hub…");
    sendNative("curriculum-sync");
    scheduleCourseSearch(searchQuery);
    setTimeout(() => syncEnlistmentStatus(), 120);
  }
}

async function restoreNativeSession() {
  try {
    const response = await fetch("/api/dlsu/session", { cache: "no-store" });
    if (response.ok) applySessionState(await response.json());
  } catch { }
}

function offeringKey(item) {
  const days = Array.isArray(item.days) ? item.days : [item.days || ""];
  return [item.code, item.section || item.sectionName || "", item.professor || "", ...days, item.start || "", item.end || ""].join("|").toLowerCase();
}

function addClassToPlan(classItem) {
  if (isRegisteredClass(classItem)) return false;
  if (planOccurrences.some((event) => classIdentity(cloneClass(event.classId)) === classIdentity(classItem) || cloneClass(event.classId)?.code === classItem.code)) return false;
  const meetings = classMeetings(classItem);
  if (!meetings.length) return false;
  meetings.forEach((meeting, index) => planOccurrences.push({ id: `${classItem.id}-${meeting.day}-${index}`, classId: classItem.id, day: meeting.day, start: meeting.start, end: meeting.end, room: meeting.room, modality: meeting.modality }));
  queueMicrotask(saveAccountData);
  return true;
}

function seedPlan() {
  planOccurrences = [];
  queueMicrotask(saveAccountData);
}

function timeFromMinutes(total) {
  const minutes = Math.max(CALENDAR_START, Math.min(CALENDAR_END - 30, total));
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

function durationFor(classItem) { return minutesFromTime(classItem.end) - minutesFromTime(classItem.start); }

function escapeHtml(value) {
  return String(value).replace(/[&<>'"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" }[char]));
}

function renderCalendar() {
  const grid = $("#calendarGrid");
  const eventsForCalendar = calendarOccurrences();
  const conflicts = conflictsFor(eventsForCalendar);
  const timeLabels = [];
  for (let hour = 7; hour <= 20; hour += 1) timeLabels.push(`<span class="time-label" style="top:${(hour - 7) * SLOT_HEIGHT}px">${formatTime(`${String(hour).padStart(2, "0")}:00`)}</span>`);

  let html = `<div class="calendar-corner"></div>`;
  DAY_NAMES.forEach((day, index) => { html += `<div class="day-head"><span>${DAY_LABELS[index]}</span></div>`; });
  html += `<div class="time-column">${timeLabels.join("")}</div>`;
  DAY_NAMES.forEach((day) => {
    const events = eventsForCalendar.filter((item) => item.day === day);
    html += `<div class="day-column" data-day="${day}">`;
    events.forEach((event) => {
       const classItem = cloneClass(event.classId) || registeredClasses.find((item) => item.id === event.classId);
      if (!classItem) return;
      const top = ((minutesFromTime(event.start) - CALENDAR_START) / 60) * SLOT_HEIGHT;
      const height = Math.max(41, (durationFor({ start: event.start, end: event.end }) / 60) * SLOT_HEIGHT - 4);
      const modality = event.modality || meetingModality({ room: event.room }, classItem);
      const modalityClass = modality.toLowerCase() === "online" ? "online" : "onsite";
       html += `<div class="day-event ${modalityClass} ${event.registered ? "registered" : "pending"} ${conflicts.has(event.id) ? "conflict" : ""}" draggable="${event.registered ? "false" : "true"}" data-event-id="${event.id}" style="top:${top}px;height:${height}px" title="${event.registered ? "Already registered" : `Drag back to Course Finder to remove ${escapeHtml(classItem.code)}`} "><div class="day-event-heading"><strong class="day-event-title">${escapeHtml(classItem.code)}</strong><span>${escapeHtml(classItem.section || "TBA")}</span></div><span class="day-event-prof">${escapeHtml(exactProfessorName(classItem.professor))}</span><span class="day-event-time">${formatTime(event.start)}–${formatTime(event.end)}</span><span class="day-event-tag">${escapeHtml(modality)} · ${event.registered ? "Registered" : "To enlist"}</span></div>`;
    });
    html += `</div>`;
  });
  grid.innerHTML = html;
  $$(".day-column").forEach((column) => {
    column.addEventListener("dragover", (event) => { event.preventDefault(); column.classList.add("drop-target"); });
    column.addEventListener("dragleave", () => column.classList.remove("drop-target"));
    column.addEventListener("drop", (event) => handleDrop(event, column));
  });
  $$(".day-event.pending").forEach((eventEl) => {
    eventEl.addEventListener("dragstart", (event) => { draggedPayload = { kind: "event", id: eventEl.dataset.eventId }; event.dataTransfer.setData("text/plain", JSON.stringify(draggedPayload)); });
  });
  renderPlannerBuckets();
  updateMetrics(conflicts);
}

function handleDrop(event, column) {
  event.preventDefault();
  column.classList.remove("drop-target");
  let payload = draggedPayload;
  try { payload = JSON.parse(event.dataTransfer.getData("text/plain")) || payload; } catch { /* keep memory payload */ }
  if (!payload) return;
  const targetDay = column.dataset.day;
  if (payload.kind === "class") {
    const classItem = cloneClass(payload.id);
    if (!classItem) return;
    if (isRegisteredClass(classItem)) {
      showToast(`${classItem.code} ${classItem.section || ""} is already registered and cannot be added again.`, "error");
    } else if (!addClassToPlan(classItem)) {
      showToast(`${classItem.code} is already on your plan. Remove the section before choosing another.`, "error");
    } else {
      showToast(`${classItem.code} added on all ${classMeetings(classItem).length} required meeting${classMeetings(classItem).length === 1 ? "" : "s"}.`, "success");
    }
  } else if (payload.kind === "event") {
    const existing = planOccurrences.find((item) => item.id === payload.id);
    if (existing) showToast(`${cloneClass(existing.classId).code} has fixed required meeting days. Drag it back to Course Finder to remove the section.`, "error");
  }
  draggedPayload = null;
  renderCalendar();
  renderClassList();
  saveAccountData();
}

function handleClassListDrop(event) {
  event.preventDefault();
  $("#classList").classList.remove("drop-target-list");
  let payload = draggedPayload;
  try { payload = JSON.parse(event.dataTransfer.getData("text/plain")) || payload; } catch { /* keep memory payload */ }
  if (!payload || payload.kind !== "event") return;
  const eventToRemove = planOccurrences.find((item) => item.id === payload.id);
  if (!eventToRemove) return;
  const classItem = cloneClass(eventToRemove.classId);
  planOccurrences = planOccurrences.filter((item) => item.classId !== eventToRemove.classId);
  draggedPayload = null;
  renderCalendar();
  renderClassList();
  saveAccountData();
  showToast(`${classItem.code} removed from your schedule.`, "success");
}

function updateMetrics(conflicts = conflictsFor(calendarOccurrences())) {
  const events = calendarOccurrences();
  const uniqueIds = [...new Set(events.map((event) => event.classId))];
  const units = uniqueIds.reduce((sum, id) => { const item = cloneClass(id) || registeredClasses.find((candidate) => candidate.id === id); return sum + Number(item?.credits || 0); }, 0);
  $("#classCount").textContent = uniqueIds.length;
  $("#unitCount").textContent = units;
  $("#conflictCount").textContent = countConflicts(events);
  const conflictFoot = $("#conflictFoot");
  if (conflictFoot) conflictFoot.textContent = conflicts.size ? "Choose another section to resolve" : "Everything fits cleanly";
  $("#planStatus").textContent = conflicts.size ? "Needs a schedule fix" : "Ready to review";
  updateAutoEnlistUi();
}

function initials(name) {
  return name.split(/[ ,]+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
}

function renderClassList() {
  const list = $("#classList");
  list.classList.toggle("is-loading", finderLoading);
  renderSuggestions();
  const filtered = classCatalog.filter((item) => classMatches(item, searchQuery, activeFilter));
  const visible = filtered.slice(0, finderVisibleLimit);
  $("#allCount").textContent = classCatalog.length;
  if (!filtered.length) {
    list.innerHTML = finderLoading
      ? `<div class="empty-state finder-loading"><span class="loading-spinner" aria-hidden="true"></span><strong>Searching Archers Hub…</strong><span>Checking live incoming-term sections and adding curriculum markers.</span></div>`
      : `<div class="empty-state"><strong>${searchQuery ? "No live sections" : "Search the incoming term"}</strong><span>${searchQuery ? "No live sections match this course, code, professor, or modality." : "Type a course code or name. ArcherPlan queries the signed-in Archers Hub Course Finder."}</span></div>`;
    return;
  }
  list.innerHTML = visible.map((item) => {
    const registered = isRegisteredClass(item);
    const inPlan = !registered && planOccurrences.some((event) => event.classId === item.id);
    const completed = item.curriculumCompleted === true;
    const outsideCurriculum = item.curriculumEligible === false && !completed;
    const modalityClass = item.modality.toLowerCase();
    const slotsClass = item.slots <= 3 ? "low" : "";
    const watched = courseWatchCodes.has(String(item.code || "").toUpperCase());
    const classWatched = classWatchKeys.has(offeringKey(item));
    const professorQuery = exactProfessorName(item.professor);
    const archerPending = archerEyeLoading.has(professorQuery);
    const archerStats = findArcherEyeStats(professorQuery) || item.archer || { again: "—", attainable: "—", leniency: "—", workload: "—", reviews: 0 };
    const meetings = classMeetings(item);
    const meetingDetails = meetings.map((meeting) => `<span class="meeting-detail ${meeting.modality.toLowerCase()}"><strong>${escapeHtml(meeting.day)}</strong> ${formatTime(meeting.start)}–${formatTime(meeting.end)} · ${escapeHtml(meeting.modality)}${meeting.room && !/online/i.test(meeting.room) ? ` · ${escapeHtml(meeting.room)}` : ""}</span>`).join("");
    const planButton = registered ? `<button class="plan-button registered-button" disabled title="This section is already registered in Archers Hub">Already registered</button>` : `<button class="plan-button ${inPlan ? "remove" : ""}" data-plan-id="${item.id}">${inPlan ? "Remove from plan" : "Add to plan"}</button>`;
    return `<article class="class-card ${inPlan ? "in-plan" : ""} ${registered ? "registered-class" : ""} ${outsideCurriculum ? "non-curriculum" : ""} ${completed ? "completed" : ""}" draggable="${registered ? "false" : "true"}" data-class-id="${item.id}">
      <div class="class-topline"><strong class="course-code">${item.code}</strong><span class="section-badge">${escapeHtml(item.section || "TBA")}</span><span class="modality-badge ${modalityClass}">${item.modality}</span></div>
      <div class="course-name">${item.name}<span class="eligibility-tag ${completed ? "completed" : outsideCurriculum ? "non-curriculum" : ""}" title="${escapeHtml(item.curriculumNote || "")}">${escapeHtml(item.curriculumStatus || "Eligible")}</span></div>
      <div class="course-meta"><span>◷ <strong>${formatTime(item.start)}–${formatTime(item.end)}</strong></span><span>▣ <strong>${item.days.join(" · ")}</strong></span><span class="slots ${slotsClass}">slots <strong>${item.slots || "Full"}</strong></span></div>
      <div class="meeting-breakdown">${meetingDetails}</div>
      <div class="card-divider"></div>
      <div class="prof-row"><span class="prof-avatar">${initials(professorQuery)}</span><span class="prof-name" title="${escapeHtml(professorQuery)}">${escapeHtml(professorQuery)}</span><a class="fb-button" href="https://www.facebook.com/groups/152547261488467/search/?q=${encodeURIComponent(professorQuery)}" target="_blank" rel="noopener" aria-label="Search ${escapeHtml(professorQuery)} in DLSU Prof 2 Pick">f</a></div>
      <div class="archer-stats ${archerPending ? "loading" : ""}"><span class="archer-stat"><strong>${archerStats.again}</strong>take again</span><span class="archer-stat"><strong>${archerStats.attainable}</strong>4.0 attainable</span><span class="archer-stat"><strong>${archerStats.leniency || "—"}</strong>leniency</span><span class="archer-stat workload"><strong>${archerStats.workload}</strong>workload</span><span class="archer-stat"><strong>${archerStats.reviews || "—"}</strong>reviews</span></div>
       <div class="card-actions"><button class="watch-button ${watched ? "watched" : ""}" data-watch-code="${escapeHtml(item.code)}">${watched ? "★ Watching course" : "☆ Watch course"}</button><button class="watch-button class-watch-button ${classWatched ? "watched" : ""}" data-watch-class-id="${escapeHtml(item.id)}">${classWatched ? "★ Watching class" : "☆ Watch this class"}</button>${planButton}</div>
      <span class="drag-hint">${inPlan ? "✓" : "⋮⋮"}</span>
    </article>`;
  }).join("");
  $$(".class-card").forEach((card) => card.addEventListener("dragstart", (event) => { draggedPayload = { kind: "class", id: card.dataset.classId }; event.dataTransfer.setData("text/plain", JSON.stringify(draggedPayload)); }));
  $$('[data-watch-code]').forEach((button) => button.addEventListener("click", (event) => { event.stopPropagation(); toggleCourseWatch(button.dataset.watchCode); }));
  list.querySelectorAll("[data-watch-class-id]").forEach((button) => button.addEventListener("click", (event) => { event.stopPropagation(); toggleClassWatch(button.dataset.watchClassId); }));
  $$(".plan-button").forEach((button) => button.addEventListener("click", (event) => { event.stopPropagation(); togglePlan(button.dataset.planId); }));
  list.querySelector("[data-load-more-classes]")?.addEventListener("click", () => { finderVisibleLimit += FINDER_PAGE_SIZE; renderClassList(); });
  const classList = $("#classList");
  classList.ondragover = (event) => { event.preventDefault(); classList.classList.add("drop-target-list"); };
  classList.ondragleave = () => classList.classList.remove("drop-target-list");
  classList.ondrop = handleClassListDrop;
}

function togglePlan(id) {
  const item = cloneClass(id);
  if (!item) return;
  if (isRegisteredClass(item)) {
    showToast(`${item.code} ${item.section || ""} is already registered and stays unchanged.`, "error");
    return;
  }
  if (planOccurrences.some((event) => event.classId === id)) {
    planOccurrences = planOccurrences.filter((event) => event.classId !== id);
    showToast(`${item.code} ${item.section} removed from your plan.`, "success");
  } else if (addClassToPlan(item)) {
    showToast(`${item.code} ${item.section} added to your incoming-term plan.`, "success");
  } else {
    showToast(`Choose only one section for ${item.code}.`, "error");
  }
  renderCalendar();
  renderClassList();
  saveAccountData();
}

function offeringSlots(item) {
  const slots = Number(item?.slots);
  if (Number.isFinite(slots)) return Math.max(0, slots);
  return Math.max(0, Number(item?.capacity || 0) - Number(item?.enlisted || 0));
}

function primeWatchedOfferings(offerings) {
  const watched = offerings.filter((item) => courseWatchCodes.has(String(item.code || "").trim().toUpperCase()));
  watched.forEach((item) => {
    const key = offeringKey(item);
    watchedOfferingKeys.add(key);
    watchedOfferingSnapshots.set(key, { slots: offeringSlots(item), code: String(item.code || "").toUpperCase(), section: item.section || "TBA", professor: exactProfessorName(item.professor), seenAt: Date.now() });
  });
  for (const code of courseWatchCodes) {
    const sections = watched.filter((item) => String(item.code || "").toUpperCase() === code);
    if (sections.length) watchedCourseSnapshots.set(code, { allFull: sections.every((item) => offeringSlots(item) <= 0), totalSections: sections.length, seenAt: Date.now() });
  }
  saveAccountData();
}

function toggleCourseWatch(rawCode) {
  const code = String(rawCode || "").trim().toUpperCase();
  if (!code) return;
  if (courseWatchCodes.has(code)) {
    courseWatchCodes.delete(code);
    [...watchedOfferingSnapshots.keys()].filter((key) => key.startsWith(`${code}|`)).forEach((key) => { watchedOfferingSnapshots.delete(key); watchedOfferingKeys.delete(key); });
    watchedCourseSnapshots.delete(code);
  } else {
    courseWatchCodes.add(code);
    primeWatchedOfferings(classCatalog.filter((item) => String(item.code || "").toUpperCase() === code));
  }
  saveAccountData();
  renderClassList();
  renderWatchlist();
  showToast(`${code} ${courseWatchCodes.has(code) ? "added to" : "removed from"} your course watchlist.`, "success");
}

function toggleClassWatch(id) {
  const item = cloneClass(id);
  if (!item) return;
  const key = offeringKey(item);
  if (classWatchKeys.has(key)) {
    classWatchKeys.delete(key);
    classWatchSnapshots.delete(key);
    showToast(`${item.code} ${item.section || "class"} removed from your class watchlist.`, "success");
  } else {
    classWatchKeys.add(key);
    classWatchSnapshots.set(key, { slots: offeringSlots(item), item: { ...item }, seenAt: Date.now() });
    showToast(`${item.code} ${item.section || "class"} added to your class watchlist.`, "success");
  }
  saveAccountData();
  renderClassList();
  renderWatchlist();
}

function renderWatchlist() {
  const codes = [...courseWatchCodes].sort();
  $("#watchCount").textContent = codes.length + classWatchKeys.size + advancedSearchWatches.length;
  const classWatchHost = $("#classWatchGrid");
  if (classWatchHost) {
    classWatchHost.innerHTML = classWatchKeys.size ? [...classWatchKeys].map((key) => {
      const snapshot = classWatchSnapshots.get(key) || {};
      const item = snapshot.item || classCatalog.find((candidate) => offeringKey(candidate) === key) || {};
      const meetings = classMeetings(item).map((meeting) => `${meeting.day} ${formatTime(meeting.start)}–${formatTime(meeting.end)} · ${meeting.modality || item.modality || "TBA"}`).join(" · ") || "Schedule pending";
      const stats = findArcherEyeStats(item.professor) || item.archer || {};
      return `<article class="watch-card panel class-watch-card"><span class="watch-code">CLASS</span><h3>${escapeHtml(item.code || "Incoming class")} · ${escapeHtml(item.section || "TBA")}</h3><p>${escapeHtml(item.name || "Exact section watch")}</p><div class="watch-row"><span>SLOTS<strong>${offeringSlots(item) > 0 ? offeringSlots(item) : "FULL"}</strong></span><span>PROFESSOR<strong>${escapeHtml(exactProfessorName(item.professor) || "Faculty TBA")}</strong></span></div><div class="watch-professors">${escapeHtml(meetings)} · ArcherEye ${escapeHtml(stats.again || "—")} / ${escapeHtml(stats.attainable || "—")} / ${escapeHtml(stats.workload || "—")} · ${stats.reviews || 0} reviews</div><button class="secondary-button small-button" data-watch-remove-class="${escapeHtml(key)}">Stop watching class</button></article>`;
    }).join("") : "";
    $$('[data-watch-remove-class]').forEach((button) => button.addEventListener("click", () => {
      const key = button.dataset.watchRemoveClass;
      classWatchKeys.delete(key);
      classWatchSnapshots.delete(key);
      saveAccountData(); renderClassList(); renderWatchlist();
    }));
  }
  $("#watchGrid").innerHTML = codes.length ? codes.map((code) => {
    const sections = classCatalog.filter((item) => String(item.code || "").toUpperCase() === code);
    const sample = sections[0];
    const openSections = sections.filter((item) => Number(item.slots) > 0);
    const totalSlots = openSections.reduce((sum, item) => sum + Number(item.slots || 0), 0);
    const professors = [...new Set(sections.map((item) => exactProfessorName(item.professor)).filter(Boolean))];
    return `<article class="watch-card panel"><span class="watch-code">${escapeHtml(code)}</span><h3>${escapeHtml(sample?.name || "Incoming-term course")}</h3><p>${sections.length ? `${sections.length} live section${sections.length === 1 ? "" : "s"} currently detected` : "Waiting for the next live Course Finder refresh"}</p><div class="watch-row"><span>LIVE SECTIONS<strong>${sections.length}</strong></span><span>OPEN SECTIONS<strong>${openSections.length}</strong></span><span>TOTAL SLOTS<strong>${totalSlots || "—"}</strong></span></div><div class="watch-professors">${professors.length ? professors.map(escapeHtml).join(" · ") : "Professor data will appear with new sections"}</div><button class="secondary-button small-button" data-watch-remove-code="${escapeHtml(code)}">Stop watching course</button></article>`;
  }).join("") : `<div class="watch-card panel empty-state"><strong>Your course watchlist is empty</strong><span>Search above or use ☆ Watch course in Course Finder.</span></div>`;
  $$("[data-watch-remove-code]").forEach((button) => button.addEventListener("click", () => toggleCourseWatch(button.dataset.watchRemoveCode)));
  const searchHost = $("#searchWatchGrid");
  if (searchHost) searchHost.innerHTML = advancedSearchWatches.length ? advancedSearchWatches.map((watch) => `<article class="watch-card panel search-watch-card"><span class="watch-code">SEARCH</span><h3>${escapeHtml(watch.label || "Advanced search")}</h3><p>Tracks newly added sections that continue to match this search and its filters.</p><div class="watch-row"><span>FILTER<strong>${escapeHtml(watch.filters?.courseType === "ge" ? "GE" : watch.filters?.modality || "All")}</strong></span><span>SEEN<strong>${Number(advancedSearchWatchSnapshots.get(watch.id)?.keys?.length || 0)}</strong></span></div><button class="secondary-button small-button" data-remove-search-watch="${escapeHtml(watch.id)}">Stop watching search</button></article>`).join("") : "";
  $$("[data-remove-search-watch]").forEach((button) => button.addEventListener("click", () => {
    advancedSearchWatches = advancedSearchWatches.filter((watch) => watch.id !== button.dataset.removeSearchWatch);
    advancedSearchWatchSnapshots.delete(button.dataset.removeSearchWatch);
    saveAccountData(); renderWatchlist(); renderAdvancedWatchButton();
  }));
}

function normalizedCourseCode(item) { return String(item?.code || "").toUpperCase().replace(/[^A-Z0-9]/g, ""); }

function courseGroupFor(item) {
  const code = normalizedCourseCode(item);
  if (code.startsWith("GE")) return "ge";
  if (code.startsWith("LCC") || code.startsWith("LC") || code.startsWith("LAS")) return "lc";
  if (/^(PE|NSTP|SAS)/.test(code)) return "misc";
  return "other";
}

function courseGroupLabel(group) {
  return ({ ge: "GE · General Education", lc: "LC · Lasallian Core", misc: "Misc · PE / NSTP / SAS", other: "Major / other" })[group] || "Course";
}

function itemModality(item) {
  const meetings = classMeetings(item);
  const modalities = meetings.map((meeting) => String(meeting.modality || "").toLowerCase()).filter(Boolean);
  if (modalities.length && modalities.every((value) => value === "online")) return "online";
  if (modalities.length && modalities.some((value) => value === "online") && modalities.some((value) => value !== "online")) return "hybrid";
  const value = String(item?.modality || "").toLowerCase();
  return value === "f2f" ? "onsite" : value || "onsite";
}

function advancedSearchFetchQuery() {
  const query = advancedSearchQuery.trim();
  if (query) {
    const token = query.split(/\s+/).find((value) => /^(ge|lcc?|pe|nstp|sas)[a-z0-9.-]*$/i.test(value));
    return token || query;
  }
  return advancedSearchFilters.courseType === "ge" ? "GE" : advancedSearchFilters.courseType === "lc" ? "LC" : advancedSearchFilters.courseType === "misc" ? "PE" : "";
}

function advancedSearchDefinition() { return { query: advancedSearchQuery, filters: { ...advancedSearchFilters } }; }

function advancedSearchId(definition = advancedSearchDefinition()) { return JSON.stringify({ query: String(definition.query || "").trim().toLowerCase(), filters: definition.filters || {} }); }

function advancedSearchLabel(definition = advancedSearchDefinition()) {
  const query = String(definition.query || "").trim();
  const type = definition.filters?.courseType && definition.filters.courseType !== "all" ? courseGroupLabel(definition.filters.courseType) : "All courses";
  const filters = definition.filters?.modality && definition.filters.modality !== "all" ? ` · ${definition.filters.modality}` : "";
  return `${query || type}${filters}`;
}

function applyAdvancedFilterInputs() {
  const fields = { modality: "advancedModalityFilter", courseType: "advancedCourseTypeFilter", professor: "advancedProfessorFilter", day: "advancedDayFilter", minTime: "advancedMinTime", maxTime: "advancedMaxTime", curriculum: "advancedCurriculumFilter" };
  Object.entries(fields).forEach(([key, id]) => { const node = $("#" + id); if (node) node.value = advancedSearchFilters[key] || (key === "modality" || key === "courseType" || key === "day" || key === "curriculum" ? "all" : ""); });
  [["hideFullOnline", "advancedHideFullOnline"], ["hideFullOnsite", "advancedHideFullOnsite"], ["hideHybrid", "advancedHideHybrid"]].forEach(([key, id]) => { const node = $("#" + id); if (node) node.checked = advancedSearchFilters[key] === true; });
}

function advancedCourseMatches(item, definition = advancedSearchDefinition()) {
  const filters = definition.filters || {};
  const rawQuery = String(definition.query || "").trim().toLowerCase();
  const queryTokens = rawQuery.split(/\s+/).filter(Boolean);
  const professor = exactProfessorName(item.professor).toLowerCase();
  const days = Array.isArray(item.days) ? item.days : [item.days || ""];
  const haystack = [item.code, item.name, item.professor, item.section, item.modality, ...days].join(" ").toLowerCase();
  const group = courseGroupFor(item);
  const modality = itemModality(item);
  for (const token of queryTokens) {
    if (token === "full" || token === "filled") { if (offeringSlots(item) > 0) return false; continue; }
    if (["online", "onsite", "f2f", "hybrid"].includes(token)) { if (modality !== (token === "f2f" ? "onsite" : token)) return false; continue; }
    if (["ge", "lc", "misc", "major", "other"].includes(token)) { if (group !== (token === "major" ? "other" : token)) return false; continue; }
    if (!haystack.includes(token)) return false;
  }
  if (filters.courseType && filters.courseType !== "all" && group !== filters.courseType) return false;
  if (filters.professor && !professor.includes(filters.professor.trim().toLowerCase())) return false;
  const requestedModality = filters.modality === "f2f" ? "onsite" : filters.modality;
  if (requestedModality !== "all" && modality !== requestedModality) return false;
  const meetings = classMeetings(item);
  if (filters.day !== "all" && !meetings.some((meeting) => meeting.day === filters.day)) return false;
  if (filters.minTime && !meetings.some((meeting) => minutesFromTime(meeting.start) >= minutesFromTime(filters.minTime))) return false;
  if (filters.maxTime && !meetings.some((meeting) => minutesFromTime(meeting.end) <= minutesFromTime(filters.maxTime))) return false;
  if (filters.curriculum === "part" && item.curriculumEligible !== true && item.curriculumCompleted !== true) return false;
  if (filters.curriculum === "not-part" && item.curriculumEligible !== false && item.curriculumCompleted !== false) return false;
  const full = offeringSlots(item) <= 0;
  if (full && ((modality === "online" && filters.hideFullOnline) || (modality === "onsite" && filters.hideFullOnsite) || (modality === "hybrid" && filters.hideHybrid))) return false;
  return true;
}

function advancedSearchResults() { return advancedSearchCourses.filter((item) => advancedCourseMatches(item)).sort((a, b) => String(a.code || "").localeCompare(String(b.code || "")) || String(a.section || "").localeCompare(String(b.section || ""))); }

function renderAdvancedWatchButton() {
  const button = $("#advancedWatchButton");
  if (!button) return;
  const watched = advancedSearchWatches.some((watch) => watch.id === advancedSearchId());
  button.textContent = watched ? "★ Watching this search" : "☆ Watch this search";
  button.classList.toggle("active", watched);
}

function toggleAdvancedSearchWatch() {
  const definition = advancedSearchDefinition();
  const id = advancedSearchId(definition);
  const index = advancedSearchWatches.findIndex((watch) => watch.id === id);
  if (index >= 0) {
    advancedSearchWatches.splice(index, 1);
    advancedSearchWatchSnapshots.delete(id);
    showToast("Advanced search removed from your watchlist.", "success");
  } else {
    const matches = advancedSearchResults();
    advancedSearchWatches.push({ id, label: advancedSearchLabel(definition), query: definition.query, filters: definition.filters, createdAt: Date.now() });
    advancedSearchWatchSnapshots.set(id, { keys: matches.map(offeringKey), slots: Object.fromEntries(matches.map((item) => [offeringKey(item), offeringSlots(item)])), seenAt: Date.now() });
    showToast("Advanced search added to your watchlist.", "success");
  }
  saveAccountData(); renderAdvancedWatchButton(); renderWatchlist();
}

function renderAdvancedResults() {
  const host = $("#advancedResults");
  if (!host) return;
  renderAdvancedWatchButton();
  if (advancedSearchLoading) { host.innerHTML = `<div class="empty-state"><span class="loading-spinner" aria-hidden="true"></span><strong>Loading incoming-term sections…</strong><span>Refreshing the live Archers Hub Course Finder catalog.</span></div>`; return; }
  const results = advancedSearchResults();
  const visibleResults = results.slice(0, advancedVisibleLimit);
  // Legacy grouping expression retained for the v0.16 contract: const groups = [...results.reduce
  const groups = [...visibleResults.reduce((map, item) => { const code = String(item.code || "COURSE").toUpperCase(); if (!map.has(code)) map.set(code, []); map.get(code).push(item); return map; }, new Map()).entries()];
  $("#advancedResultCount").textContent = String(results.length);
  if (!results.length) { host.innerHTML = `<div class="empty-state"><strong>No matching courses or classes</strong><span>Try a course code, GE, “full online”, or adjust the filters before refreshing.</span></div>`; return; }
  host.innerHTML = groups.map(([code, sections]) => {
    const sample = sections[0];
    const openCount = sections.filter((item) => offeringSlots(item) > 0).length;
    const completed = sample.curriculumCompleted === true;
    const outside = sample.curriculumEligible === false && !completed;
    const sectionMarkup = sections.map((item) => {
      const stats = findArcherEyeStats(item.professor) || item.archer || {};
      const meetings = classMeetings(item).map((meeting) => `<span class="advanced-meeting ${String(meeting.modality || "").toLowerCase()}"><strong>${escapeHtml(meeting.day)}</strong> ${formatTime(meeting.start)}–${formatTime(meeting.end)} · ${escapeHtml(meeting.modality || item.modality || "TBA")}${meeting.room && meeting.room !== "TBA" ? ` · ${escapeHtml(meeting.room)}` : ""}</span>`).join("");
      const itemOutside = item.curriculumEligible === false && item.curriculumCompleted !== true;
      const itemCompleted = item.curriculumCompleted === true;
      const registered = isRegisteredClass(item);
      const classWatched = classWatchKeys.has(offeringKey(item));
      const inPlan = !registered && planOccurrences.some((event) => event.classId === item.id);
      const planAction = registered
        ? `<button class="secondary-button small-button registered-button" disabled title="Already registered in Archers Hub">Already registered</button>`
        : `<button class="secondary-button small-button" data-advanced-plan-id="${escapeHtml(item.id)}">${inPlan ? "Remove" : "Add to plan"}</button>`;
      return `<div class="advanced-section-row ${itemOutside ? "non-curriculum" : ""} ${itemCompleted ? "completed" : ""}"><div class="advanced-section-main"><div class="advanced-result-head"><div><strong>${escapeHtml(item.section || "TBA")}</strong><span>${escapeHtml(itemModality(item))}</span></div><span class="slots ${offeringSlots(item) <= 0 ? "low" : ""}">${offeringSlots(item) > 0 ? `${offeringSlots(item)} slots` : "FULL"}</span></div><div class="advanced-meetings">${meetings || "Schedule pending"}</div><div class="advanced-result-meta"><span>Prof. <strong>${escapeHtml(exactProfessorName(item.professor) || "Faculty TBA")}</strong></span><span>ArcherEye <strong>${escapeHtml(stats.again || "—")} · ${escapeHtml(stats.attainable || "—")} · ${escapeHtml(stats.workload || "—")}</strong> <small>${stats.reviews || 0} reviews</small></span></div></div><div class="advanced-section-actions"><button class="secondary-button small-button ${classWatched ? "active" : ""}" data-watch-class-id="${escapeHtml(item.id)}">${classWatched ? "★ Watching class" : "☆ Watch this class"}</button>${planAction}</div></div>`;
  }).join("");
    return `<article class="advanced-course-group ${outside ? "non-curriculum" : ""} ${completed ? "completed" : ""}"><div class="advanced-course-group-head"><div><span class="course-group-badge">${escapeHtml(courseGroupLabel(courseGroupFor(sample)))}</span><h3>${escapeHtml(code)} <small>${escapeHtml(sample.name || "Incoming-term course")}</small></h3></div><div class="advanced-course-summary"><strong>${sections.length}</strong> section${sections.length === 1 ? "" : "s"}<span>${openCount} open</span></div></div><div class="advanced-course-status"><span class="eligibility-tag ${completed ? "completed" : outside ? "non-curriculum" : ""}" title="${escapeHtml(sample.curriculumNote || "")}">${escapeHtml(sample.curriculumStatus || "Eligibility pending")}</span><span>Grouped by course · matching classes below</span></div><div class="advanced-section-list">${sectionMarkup}</div></article>`;
  }).join("") + (results.length > visibleResults.length ? `<div class="finder-load-more"><span>Showing ${visibleResults.length} of ${results.length} matching sections</span><button class="secondary-button small-button" data-load-more-advanced>Load more</button></div>` : "");
  $$('[data-advanced-plan-id]').forEach((button) => button.addEventListener("click", () => { togglePlan(button.dataset.advancedPlanId); renderAdvancedResults(); }));
  host.querySelectorAll('[data-watch-class-id]').forEach((button) => button.addEventListener("click", (event) => { event.stopPropagation(); toggleClassWatch(button.dataset.watchClassId); renderAdvancedResults(); }));
  host.querySelector("[data-load-more-advanced]")?.addEventListener("click", () => { advancedVisibleLimit += ADVANCED_PAGE_SIZE; renderAdvancedResults(); });
}

async function loadAdvancedSearch(force = false) {
  if (!force && advancedCatalogLoaded) { renderAdvancedResults(); return; }
  clearTimeout(advancedSearchTimer);
  advancedSearchTimer = null;
  advancedSearchController?.abort();
  advancedSearchController = new AbortController();
  const controller = advancedSearchController;
  advancedVisibleLimit = ADVANCED_PAGE_SIZE;
  const serial = ++advancedSearchSerial;
  advancedSearchLoading = true;
  renderAdvancedResults();
  try {
    const query = advancedSearchFetchQuery();
    const details = query ? "matching" : "directory";
    const response = await fetch(`/api/coursefinder/search?q=${encodeURIComponent(query)}&courseId=&details=${details}`, { cache: "no-store", signal: controller.signal });
    const result = await response.json();
    if (serial !== advancedSearchSerial) return;
    if (result?.ok && Array.isArray(result.offerings)) {
      mergeCourseFinderOfferings(result.offerings);
      advancedSearchCourses = [...classCatalog];
      advancedCatalogLoaded = true;
      await processAdvancedSearchWatches(result.offerings);
    } else if (!advancedSearchCourses.length) advancedSearchCourses = [...classCatalog];
  } catch (error) {
    if (error?.name === "AbortError") return;
    if (serial === advancedSearchSerial) advancedSearchCourses = [...classCatalog];
  }
  if (serial !== advancedSearchSerial) return;
  advancedSearchLoading = false;
  renderAdvancedResults();
}

function renderSuggestions() {
  const suggestions = $("#searchSuggestions");
  if (suppressCourseSuggestions) { hideSuggestions(); return; }
  const query = searchQuery.trim().toLowerCase();
  if (query.length < 1) { hideSuggestions(); return; }
  const source = courseDirectory.length ? courseDirectory : courseSuggestions;
  const { courseQuery } = parseCourseSearchQuery(query);
  const matches = source.filter((item) => String(item.code || "").toLowerCase().startsWith(courseQuery) || String(item.name || "").toLowerCase().includes(courseQuery)).slice(0, 8);
  if (!matches.length) { hideSuggestions(); return; }
  suggestions.innerHTML = matches.map((item, index) => `<button class="suggestion-chip ${index === 0 ? "active" : ""}" data-suggestion-code="${escapeHtml(item.code)}" data-suggestion-id="${escapeHtml(item.courseCreationId || "")}"><strong>${escapeHtml(item.code)}</strong><span>${escapeHtml(item.name)}</span></button>`).join("");
  suggestions.classList.add("visible");
  $$('[data-suggestion-code]').forEach((button) => button.addEventListener("click", () => { suppressCourseSuggestions = true; const section = parseCourseSearchQuery(searchQuery).sectionQuery; searchQuery = [button.dataset.suggestionCode, section].filter(Boolean).join(" "); $("#classSearch").value = searchQuery; hideSuggestions(); $("#classSearch").blur(); requestCourseSearch(searchQuery, button.dataset.suggestionId || ""); }));
}

function renderWatchCourseSuggestions() {
  const host = $("#watchCourseSuggestions");
  const query = watchSearchQuery.trim().toLowerCase();
  const source = watchCourseSuggestions.length ? watchCourseSuggestions : courseDirectory;
  const { courseQuery } = parseCourseSearchQuery(query);
  const matches = source.filter((item) => String(item.code || "").toLowerCase().startsWith(courseQuery) || String(item.name || "").toLowerCase().includes(courseQuery)).slice(0, 8);
  if (!query || !matches.length) { hideSuggestions("#watchCourseSuggestions"); return; }
  host.innerHTML = matches.map((item, index) => `<button class="suggestion-chip ${index === 0 ? "active" : ""}" data-watch-suggestion-code="${escapeHtml(item.code)}" data-watch-suggestion-id="${escapeHtml(item.courseCreationId || "")}"><strong>${escapeHtml(item.code)}</strong><span>${escapeHtml(item.name)}</span><em>Watch course</em></button>`).join("");
  host.classList.add("visible");
  $$('[data-watch-suggestion-code]').forEach((button) => button.addEventListener("click", async () => {
    const code = button.dataset.watchSuggestionCode;
    hideSuggestions("#watchCourseSuggestions");
    await requestWatchCourseSuggestions(code, button.dataset.watchSuggestionId || "");
    if (!courseWatchCodes.has(code.toUpperCase())) toggleCourseWatch(code);
    $("#watchCourseSearch").value = ""; watchSearchQuery = ""; watchCourseSuggestions = []; renderWatchCourseSuggestions();
  }));
}

async function requestWatchCourseSuggestions(query, courseCreationId = "") {
  const requestedQuery = String(query || "").trim();
  const serial = ++watchSearchSerial;
  if (!requestedQuery) { watchCourseSuggestions = []; renderWatchCourseSuggestions(); return; }
  try {
    const response = await fetch(`/api/coursefinder/search?q=${encodeURIComponent(requestedQuery)}&courseId=${encodeURIComponent(courseCreationId)}`, { cache: "no-store" });
    const result = await response.json();
    if (serial !== watchSearchSerial) return;
    if (!result?.ok) throw new Error(result?.message || "Course Finder unavailable");
    if (Array.isArray(result.courses) && result.courses.length) courseDirectory = result.courses;
    watchCourseSuggestions = Array.isArray(result.suggestions) && result.suggestions.length
      ? result.suggestions
      : courseDirectory.slice(0, 8);
    if (result.offerings?.length) {
      mergeCourseFinderOfferings(result.offerings);
      primeWatchedOfferings(result.offerings);
    }
    renderWatchCourseSuggestions();
  } catch (error) {
    if (serial !== watchSearchSerial) return;
    watchCourseSuggestions = [];
    renderWatchCourseSuggestions();
    showToast(error.message || "Course watch search failed.", "error");
  }
}

function showToast(message, kind = "") {
  const toast = document.createElement("div");
  toast.className = `toast ${kind}`;
  toast.textContent = message;
  $("#toastStack").appendChild(toast);
  setTimeout(() => toast.remove(), 3600);
}

function openPlanModal() {
  const changes = pendingPlanChanges();
  preparedPlanFingerprint = planFingerprint();
  $("#modalSummary").innerHTML = changes.length ? changes.map((change) => { const item = change.item; return `<div class="modal-course ${change.type}"><strong>${change.type === "added" ? "+" : "−"} ${escapeHtml(item.code)} · ${escapeHtml(item.section || "TBA")}</strong><span>${escapeHtml(item.days?.join(" · ") || "Schedule pending")} · ${formatTime(item.start)}–${formatTime(item.end)}</span></div>`; }).join("") : `<div class="empty-state"><strong>No changed classes to stage</strong><span>Already registered classes stay unchanged. Add a not-yet-registered incoming-term section first.</span></div>`;
  $("#confirmSubmission").checked = false;
  $("#submitEnlistmentButton").disabled = true;
  $("#planModalBackdrop").classList.remove("hidden");
}

function prepareSaveAndNext() {
  const changes = pendingPlanChanges();
  preparedPlanFingerprint = planFingerprint();
  saveAccountData();
  renderPlannerBuckets();
  openPlanModal();
  setText("#submissionStatus", changes.length ? `${changes.filter((change) => change.type === "added").length} addition(s) and ${changes.filter((change) => change.type === "removed").length} removal(s) staged. Nothing was sent to Archers Hub.` : "No changed classes were staged. Registered classes remain untouched.");
  if (!changes.length) showToast("No changed, not-yet-registered classes to stage.", "error");
  else if (conflictsFor(calendarOccurrences()).size) showToast("Changes staged, but resolve calendar conflicts before Save & Next.", "error");
  else showToast("Changes staged. Enable Instant auto-enlist when you want the prepared plan sent at the opening window.", "success");
}

function closePlanModal() { $("#planModalBackdrop").classList.add("hidden"); }

function sendNative(action, payload = {}) {
  if (window.chrome?.webview) {
    window.chrome.webview.postMessage({ action, ...payload });
    return true;
  }
  return false;
}

async function requestCourseSearch(query = searchQuery, courseCreationId = "") {
  const requestedQuery = String(query || "").trim();
  clearTimeout(courseSearchTimer);
  courseSearchTimer = null;
  hideSuggestions();
  if (!requestedQuery && courseCatalogLoaded && classCatalog.length) { finderLoading = false; finderVisibleLimit = FINDER_PAGE_SIZE; renderClassList(); return; }
  courseSearchController?.abort();
  courseSearchController = new AbortController();
  const serial = ++courseSearchSerial;
  finderLoading = true;
  finderVisibleLimit = FINDER_PAGE_SIZE;
  renderClassList();
  setText("#archerHubConnection", "Searching DLSU Course Finder");
  try {
    const response = await fetch(`/api/coursefinder/search?q=${encodeURIComponent(requestedQuery)}&courseId=${encodeURIComponent(courseCreationId)}`, { cache: "no-store", signal: courseSearchController.signal });
    const result = await response.json();
    if (serial !== courseSearchSerial || requestedQuery !== searchQuery.trim()) return;
    applyCourseFinderResult(result, Boolean(courseCreationId));
  } catch (error) {
    if (error?.name === "AbortError") return;
    if (serial !== courseSearchSerial) return;
    finderLoading = false;
    setText("#archerHubConnection", "Course Finder request failed");
    renderClassList();
  }
}

function scheduleCourseSearch(query = searchQuery, courseCreationId = "", delay = 120) {
  clearTimeout(courseSearchTimer);
  courseSearchTimer = setTimeout(() => {
    courseSearchTimer = null;
    requestCourseSearch(query, courseCreationId);
  }, delay);
}

function applyCurriculumResult(result) {
  if (!result?.ok) {
    curriculumLive = false;
    setText("#curriculumConnection", result?.message || "Curriculum sign-in required");
    return;
  }
  curriculumCourses = result.courses || [];
  const registeredUnits = curriculumCourses.filter((item) => item.status === "registered").reduce((sum, item) => sum + Number(item.credits || 0), 0);
  const completedLabels = new Set(curriculumCourses.filter((item) => item.status === "passed" && item.trimester).map((item) => item.trimester));
  curriculumSummary = {
    required: Number(result.summary?.required || curriculumCourses.reduce((sum, item) => sum + Number(item.credits || 0), 0)),
    earned: Number(result.summary?.earned || 0),
    currentTermUnits: Number(result.summary?.currentTermUnits ?? registeredUnits),
    completedTerms: Number(result.summary?.completedTerms ?? completedLabels.size)
  };
  let savedCalculator = {};
  savedCalculator = storageJson(accountStorageKey("prereq"), {});
  if (!savedCalculator.years) $("#degreeYears").value = curriculumSummary.required <= 120 ? "3" : curriculumSummary.required <= 135 ? "3.5" : "4";
  if (!Number.isFinite(Number(savedCalculator.completedTerms))) $("#termsCompleted").value = String(curriculumSummary.completedTerms);
  if (!Number.isFinite(Number(savedCalculator.currentTermUnits))) $("#currentTermUnits").value = String(curriculumSummary.currentTermUnits);
  curriculumLive = true;
  const eligible = curriculumCourses.filter((item) => item.eligible);
  setText("#curriculumConnection", `${eligible.length} eligible · ${curriculumSummary.currentTermUnits} current-term units`);
  setText("#archerHubConnection", "Archers Hub connected");
  renderPrerequisiteResults(false);
}

function applyCourseFinderResult(result, courseSelected = false) {
  // Legacy courseSelected ? [] branch is replaced by the persistent course directory so suggestions stay instant.
  finderLoading = false;
  if (!result?.ok) {
    courseCatalogLoaded = false;
    classCatalog = [];
    termCatalogs.incoming = [];
    setText("#archerHubConnection", result?.status === "authentication-required" ? "Sign-in required" : "Course Finder unavailable");
    $("#courseFinderFooter").textContent = result?.message || "Connect the signed-in Archers Hub session.";
    renderClassList();
    return;
  }
  if (Array.isArray(result.courses) && result.courses.length) courseDirectory = result.courses;
  else if (!courseDirectory.length && Array.isArray(result.suggestions)) courseDirectory = result.suggestions;
  courseSuggestions = Array.isArray(result.suggestions) ? result.suggestions : courseDirectory.slice(0, 8);
  courseCatalogLoaded = !searchQuery.trim() && !courseSelected;
  mergeCourseFinderOfferings(result.offerings || []);
  setText("#archerHubConnection", "Archers Hub live");
  $("#courseFinderFooter").textContent = `${result.offerings?.length || 0} live section(s) · curriculum markers applied · ${result.term?.name || "incoming term"} · drop scheduled classes here to remove them`;
  if (result.term?.name) termLabels.incoming = result.term.name;
}

function normalizeEnlistmentClass(item, index) {
  if (!item) return null;
  const normalizeKey = (value) => String(value || "").replace(/\s+/g, "").toUpperCase();
  const existing = classCatalog.find((candidate) => item.courseCreationId && item.sectionCreationId && candidate.courseCreationId === item.courseCreationId && candidate.sectionCreationId === item.sectionCreationId)
    || classCatalog.find((candidate) => item.code && item.section && normalizeKey(candidate.code) === normalizeKey(item.code) && normalizeKey(candidate.section) === normalizeKey(item.section));
  const statusKey = item.code && item.section ? `${normalizeKey(item.code)}-${normalizeKey(item.section)}` : `row-${index}`;
  // Step 3's registered-course table intentionally exposes only the human-readable
  // course code and section. Keep those rows usable even when the Course Finder has
  // not loaded the matching creation IDs yet; Save & Next can still reconcile by
  // code/section and a later Course Finder refresh replaces these stable fallbacks.
  const courseCreationId = item.courseCreationId || existing?.courseCreationId || `saved-status-course-${statusKey}`;
  const sectionCreationId = item.sectionCreationId || existing?.sectionCreationId || `saved-status-section-${statusKey}`;
  const statusMeetings = Array.isArray(item.meetings) && item.meetings.length ? item.meetings : [];
  const existingMeetings = existing?.meetings || [];
  const statusHasLocation = statusMeetings.some((meeting) => String(meeting.room || "").trim() && !/^tba$/i.test(String(meeting.room || "").trim()));
  const meetings = existing && existingMeetings.length && !statusHasLocation ? existingMeetings : (statusMeetings.length ? statusMeetings : existingMeetings);
  const statusProfessor = String(item.professor || "").trim();
  const professor = existing && (!statusProfessor || /^faculty\s+tba$/i.test(statusProfessor)) ? existing.professor : (statusProfessor || existing?.professor || "Faculty TBA");
  const room = existing && !statusHasLocation ? (existing.room || existingMeetings[0]?.room || "TBA") : (item.room || existing?.room || meetings[0]?.room || "TBA");
  const modality = existing && !statusHasLocation ? (existing.modality || item.modality || "F2F") : (item.modality || existing?.modality || "F2F");
  return {
    ...(existing || {}), ...item,
    id: existing?.id || item.id || `saved-${courseCreationId}-${sectionCreationId}-${index}`,
    code: item.code || existing?.code || "Saved course",
    name: item.name || existing?.name || item.code || "Saved course",
    section: item.section || existing?.section || "TBA",
    professor,
    credits: Number(item.credits || existing?.credits || 3),
    meetings,
    days: meetings.length ? [...new Set(meetings.map((meeting) => meeting.day).filter(Boolean))] : (item.days?.length ? item.days : existing?.days || ["Mon"]),
    start: item.start || existing?.start || meetings[0]?.start || "08:00",
    end: item.end || existing?.end || meetings[0]?.end || "09:30",
    room,
    modality,
    courseCreationId,
    sectionCreationId
  };
}

function applyEnlistmentStatus(result) {
  enlistmentStatusSyncInFlight = false;
  setScheduleLoading(false);
  if (!result?.ok || result.complete !== true || !Array.isArray(result.items)) {
    setText("#submissionStatus", result?.message || "Archers Hub did not expose a complete saved-class list.");
    setText("#enlistmentSyncStatus", `Sync unavailable · ${result?.status || "unknown error"}`);
    if (["request-timeout", "request-failed", "script-failed", "status-not-readable", "connection-unavailable", "initializing"].includes(result?.status) && enlistmentSyncRetryCount < 2) {
      enlistmentSyncRetryCount += 1;
      clearTimeout(enlistmentSyncRetryTimer);
      enlistmentSyncRetryTimer = setTimeout(() => { enlistmentSyncRetryTimer = null; syncEnlistmentStatus({ retry: true }); }, 1500 * enlistmentSyncRetryCount);
    }
    return;
  }
  clearTimeout(enlistmentSyncRetryTimer);
  enlistmentSyncRetryTimer = null;
  enlistmentSyncRetryCount = 0;
  const savedClasses = mergeUniqueClassCatalog(result.items.map(normalizeEnlistmentClass).filter(Boolean));
  if (!savedClasses.length) {
    setText("#submissionStatus", "Archers Hub returned no saved classes; the planner was left unchanged.");
    setText("#enlistmentSyncStatus", "No saved classes returned");
    return;
  }
  const savedIdentitySet = new Set(savedClasses.map(classIdentity));
  savedEnlistmentKeys = result.authoritative === true ? savedIdentitySet : new Set([...savedEnlistmentKeys, ...savedIdentitySet]);
  replaceClassCatalog([...classCatalog, ...savedClasses]);
  const syncedClasses = savedClasses.map((item) => classCatalog.find((candidate) => classIdentity(candidate) === classIdentity(item))).filter(Boolean);
  const registeredByIdentity = new Map((result.authoritative === true ? [] : registeredClasses).map((item) => [classIdentity(item), item]));
  syncedClasses.forEach((item) => registeredByIdentity.set(classIdentity(item), item));
  registeredClasses = [...registeredByIdentity.values()].filter(Boolean);
  const registeredIdentitySet = new Set(registeredClasses.map(classIdentity));
  planOccurrences = dedupePlanOccurrences(planOccurrences.filter((event) => !registeredIdentitySet.has(classIdentity(cloneClass(event.classId)))));
  pendingBaselineClasses = pendingBaselineClasses.filter((item) => !registeredIdentitySet.has(classIdentity(item)));
  termCatalogs.incoming = classCatalog;
  advancedSearchCourses = [...classCatalog];
  if (result.authoritative !== true) {
    saveAccountData();
    renderCalendar();
    renderClassList();
    setText("#enlistmentSyncStatus", "Partial sync · planner preserved");
    setText("#submissionStatus", `${savedClasses.length} saved class${savedClasses.length === 1 ? "" : "es"} found; existing planner classes were preserved.`);
    showToast("Archers Hub returned a partial saved-class list; the planner was preserved.", "success");
    return;
  }
  enlistmentStatusSynced = true;
  autoEnlistCompletedFingerprint = "";
  saveAccountData();
  renderCalendar();
  renderClassList();
  setText("#enlistmentSyncStatus", `${savedClasses.length} saved class${savedClasses.length === 1 ? "" : "es"} synced`);
  setText("#submissionStatus", `${savedClasses.length} saved class${savedClasses.length === 1 ? "" : "es"} loaded from Archers Hub.`);
  showToast(`${savedClasses.length} saved class${savedClasses.length === 1 ? "" : "es"} synced from Archers Hub.`, "success");
}

function syncEnlistmentStatus({ retry = false } = {}) {
  if (enlistmentStatusSyncInFlight) return;
  if (!retry) { clearTimeout(enlistmentSyncRetryTimer); enlistmentSyncRetryTimer = null; enlistmentSyncRetryCount = 0; }
  enlistmentStatusSyncInFlight = true;
  setScheduleLoading(true, retry ? "Retrying saved-class sync…" : "Syncing saved classes from Archers Hub…");
  setText("#enlistmentSyncStatus", retry ? `Retrying saved-class sync (${enlistmentSyncRetryCount}/2)…` : "Syncing saved classes…");
  if (!sendNative("enlistment-sync")) {
    enlistmentStatusSyncInFlight = false;
    setScheduleLoading(false);
    setText("#enlistmentSyncStatus", "Desktop sync required");
  }
}

async function hydrateArcherEyeStats() {
  if (archerEyeSyncPromise) return archerEyeSyncPromise;
  const names = [...new Set(classCatalog.map((item) => exactProfessorName(item.professor)).filter((name) => name && name !== "FACULTY TBA"))];
  const now = Date.now();
  const pending = names.filter((name) => !findArcherEyeStats(name) && !archerEyeLoading.has(name) && now - Number(archerEyeAttempts.get(name) || 0) > 60000);
  if (!pending.length) return;
  archerEyeSyncPromise = (async () => {
    let cursor = 0;
    const worker = async () => {
      while (cursor < pending.length) {
        const professor = pending[cursor++];
        archerEyeLoading.add(professor);
        archerEyeAttempts.set(professor, Date.now());
        try {
          const response = await fetch(`/api/archereye?professor=${encodeURIComponent(professor)}`, { cache: "no-store" });
          let result = await response.json();
          if (!result.live) result = await fetchArcherEyeDirect(professor) || result;
          if (result.live && result.stats) {
            const sourceName = exactProfessorName(result.matchedName || professor);
            archerEyeByProfessor.set(sourceName, result.stats);
            // Keep the untouched Archers Hub display name as an alias so cards still
            // resolve when ArcherEye returns "SURNAME, GIVEN MIDDLE".
            archerEyeByProfessor.set(professor, result.stats);
            storageSet("archerplan.archerEyeCache", JSON.stringify(Object.fromEntries(archerEyeByProfessor)));
          }
        } catch { /* connection indicator reports unavailable */ }
        finally { archerEyeLoading.delete(professor); }
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, pending.length) }, worker));
    let applied = 0;
    classCatalog.forEach((item) => {
      const stats = findArcherEyeStats(exactProfessorName(item.professor));
      if (stats) { item.archer = { ...item.archer, ...stats }; applied += 1; }
    });
    setText("#archerEyeConnection", applied ? `ArcherEye live · ${applied} section${applied === 1 ? "" : "s"}` : names.length ? "ArcherEye profiles syncing" : "ArcherEye waiting for professors");
    renderClassList();
    renderWatchlist();
    renderAdvancedResults();
  })().finally(() => { archerEyeSyncPromise = null; });
  return archerEyeSyncPromise;
}

if (window.chrome?.webview) {
  window.chrome.webview.addEventListener("message", (event) => {
    const message = event.data || {};
    if (message.type === "curriculum-result") applyCurriculumResult(message.data);
    if (message.type === "coursefinder-result") applyCourseFinderResult(message.data);
    if (message.type === "session-state") applySessionState(message.data);
    if (message.type === "hub-connection") {
      setText("#archerHubConnection", message.connected ? "Archers Hub connected" : "Sign-in required");
      if (message.connected) { sendNative("curriculum-sync"); requestCourseSearch(searchQuery); }
    }
    if (message.type === "enlistment-result") {
      const result = message.data || {};
      autoEnlistInFlight = false;
      const totalCount = Number(result.totalCount ?? result.results?.length ?? plannedSections().length);
      const savedCount = Number(result.selectedCount ?? (result.ok ? totalCount : 0));
      const saveSummary = `${savedCount}/${totalCount} classes saved through Archers Hub Save & Next.`;
      if (result.ok && ["saved", "save-request-sent"].includes(result.status)) {
        autoEnlistCompletedFingerprint = planFingerprint();
        saveAccountData();
        syncEnlistmentStatus();
      }
      if (!result.ok && ["step2-unavailable", "enlistment-control-unavailable", "save-timeout", "selection-failed", "selection-preservation-failed", "portal-rejected"].includes(result.status)) {
        // A plan may already be sitting in Hub's Step 3 even when Step 2 is
        // unavailable or still transitioning. Read the review step before
        // reporting that synchronization is unavailable.
        syncEnlistmentStatus();
      }
      updateAutoEnlistUi(result.status, result.message);
      $("#submissionStatus").textContent = result.ok && result.status === "saved" ? saveSummary : result.message || `Archers Hub status: ${result.status}`;
      showToast(result.ok && result.status === "saved" ? saveSummary : result.message || `Enlistment ${result.status}.`, result.ok ? "success" : "error");
    }
    if (message.type === "enlistment-status") applyEnlistmentStatus(message.data || {});
    if (message.type === "native-error") {
      enlistmentStatusSyncInFlight = false;
      setScheduleLoading(false);
      setText("#enlistmentSyncStatus", `Sync unavailable · ${message.message || "desktop connector error"}`);
      setText("#submissionStatus", message.message || "Desktop connector error.");
      if (enlistmentSyncRetryCount < 2) {
        enlistmentSyncRetryCount += 1;
        clearTimeout(enlistmentSyncRetryTimer);
        enlistmentSyncRetryTimer = setTimeout(() => { enlistmentSyncRetryTimer = null; syncEnlistmentStatus({ retry: true }); }, 1500 * enlistmentSyncRetryCount);
      }
      showToast(message.message || "Desktop connector error.", "error");
    }
  });
}

function plannedSections() {
  return pendingPlanClasses().map((item) => ({
    id: item.id, code: item.code, name: item.name, section: item.section,
    courseCreationId: item.courseCreationId, sectionCreationId: item.sectionCreationId, batchCreationId: item.batchCreationId
  }));
}

function planFingerprint() {
  return plannedSections().map((item) => `${item.courseCreationId || item.code}:${item.sectionCreationId || item.section}`).sort().join("|");
}

function updateAutoEnlistUi(status = "", message = "") {
  const toggle = $("#autoEnlistToggle");
  if (toggle) toggle.checked = autoEnlistEnabled;
  const host = $("#autoEnlistStatus");
  if (!host) return;
  if (!autoEnlistEnabled) host.textContent = "Off";
  else if (autoEnlistInFlight) host.textContent = `Saving ${plannedSections().length} classes`;
  else if (autoEnlistCompletedFingerprint && autoEnlistCompletedFingerprint === planFingerprint()) host.textContent = "Saved in Hub";
  else if (status === "window-closed") host.textContent = "Armed · waiting for window";
  else if (message) host.textContent = message;
  else host.textContent = plannedSections().length ? "Armed · incoming term" : "Armed · add courses";
}

function setAutoEnlistEnabled(enabled) {
  autoEnlistEnabled = Boolean(enabled);
  if (!autoEnlistEnabled) autoEnlistInFlight = false;
  if (autoEnlistEnabled) preparedPlanFingerprint = planFingerprint();
  saveAccountData();
  updateAutoEnlistUi();
  renderPlanChanges();
  showToast(autoEnlistEnabled ? `Instant auto-enlist armed with ${pendingSectionsCount()} not-yet-registered class${pendingSectionsCount() === 1 ? "" : "es"}.` : "Instant auto-enlist turned off.", "success");
}

function pendingSectionsCount() { return pendingPlanClasses().length; }

async function submitEnlistment(automatic = false) {
  const plan = plannedSections();
  if (!plan.length) { showToast("Add incoming-term sections to the calendar first.", "error"); return; }
  if (plan.some((item) => ((!item.courseCreationId && !item.code) || (!item.sectionCreationId && !item.section)))) { showToast("Refresh Course Finder so every class has a course and section.", "error"); return; }
  if (conflictsFor(calendarOccurrences()).size) { showToast("Resolve schedule conflicts before enlistment.", "error"); return; }
  autoEnlistInFlight = automatic;
  updateAutoEnlistUi();
  $("#submissionStatus").textContent = automatic ? `Enrollment window detected. Saving 0/${plan.length} classes through Archers Hub Save & Next…` : `Saving 0/${plan.length} classes through the Archers Hub enlistment flow…`;
  $("#submitEnlistmentButton").disabled = true;
  if (!sendNative("enlistment-submit", { plan, automatic, finalize: false, reconcile: false, savedKeys: [...savedEnlistmentKeys] })) {
    autoEnlistInFlight = false;
    updateAutoEnlistUi();
    $("#submissionStatus").textContent = "Launch the Windows desktop build to submit through Archers Hub.";
  }
}

async function autoEnlistTick() {
  if (!autoEnlistEnabled || autoEnlistInFlight || autoEnlistStatusInFlight || !activeAccount) return;
  const fingerprint = planFingerprint();
  if (!fingerprint || fingerprint === autoEnlistCompletedFingerprint) { updateAutoEnlistUi(); return; }
  if (preparedPlanFingerprint !== fingerprint) preparedPlanFingerprint = fingerprint;
  if (Date.now() - autoEnlistLastCheck < 2500) return;
  autoEnlistLastCheck = Date.now();
  const start = parsePhilippineDate(storageGet(accountStorageKey("windowStart"), $("#windowStart")?.value));
  const end = parsePhilippineDate(storageGet(accountStorageKey("windowEnd"), $("#windowEnd")?.value));
  if (!Number.isFinite(start)) { updateAutoEnlistUi("window-closed", "Set a Philippine-time enlistment start date"); return; }
  if (Date.now() < start) { $("#windowStatus").textContent = "Awaiting countdown"; updateAutoEnlistUi("countdown", `Opens ${new Date(start).toLocaleString("en-PH", { timeZone: "Asia/Manila" })}`); return; }
  autoEnlistStatusInFlight = true;
  try {
    const response = await fetch("/api/dlsu/status?open=1", { cache: "no-store" });
    const status = await response.json();
    $("#windowStatus").textContent = status.available ? "Portal window active" : (Number.isFinite(end) && Date.now() > end ? "Window ended" : "Awaiting incoming window");
    // The portal is authoritative once the manual start has been reached. A
    // stale manual end date must not prevent a live Archers Hub window from
    // accepting the prepared addition.
    if (status.available) await submitEnlistment(true);
    else updateAutoEnlistUi("window-closed", Number.isFinite(end) && Date.now() > end ? "The enlistment window has ended" : status.message);
  } catch { updateAutoEnlistUi("offline", "Waiting for Archers Hub"); }
  finally { autoEnlistStatusInFlight = false; }
}

function refreshSources() {
  if (sourceRefreshPromise) return sourceRefreshPromise;
  sourceRefreshPromise = (async () => {
   try {
    const [dlsu, courseFinder, curriculum] = await Promise.all([fetch("/api/dlsu/status").then((response) => response.json()), fetch(`/api/coursefinder?term=${activeTerm}`).then((response) => response.json()), fetch("/api/curriculum").then((response) => response.json()).catch(() => ({ live: false }))]);
    $("#windowStatus").textContent = dlsu.available ? "Portal window active" : "Awaiting incoming window";
    setText("#archerHubConnection", dlsu.connected || courseFinder.live ? "Archers Hub connected" : "Connect Archers Hub");
    if (curriculum.live && curriculum.data) applyCurriculumResult(curriculum.data);
    if (courseFinder.offerings?.length) {
      courseFinder.offerings.forEach((item) => lastCourseFinderKeys.add(offeringKey(item)));
      mergeCourseFinderOfferings(courseFinder.offerings);
      await processWatchedOfferings(courseFinder.offerings);
      await processAdvancedSearchWatches(courseFinder.offerings);
      saveAccountData();
      $("#courseFinderFooter").textContent = courseFinder.live ? "Live rows from the Archers Hub Course Finder · drop a scheduled class here to remove it" : "Archers Hub Course Finder bridge ready · drop a scheduled class here to remove it";
    }
    if (courseWatchCodes.size) await refreshWatchedCourses();
    await hydrateArcherEyeStats();
   } catch (error) {
     setText("#archerHubConnection", "Archers Hub offline");
     showToast("Refresh is unavailable while the local connector is offline.", "error");
   }
  })().finally(() => { sourceRefreshPromise = null; });
  return sourceRefreshPromise;
}

function mergeCourseFinderOfferings(offerings) {
  const curriculumByCode = new Map(curriculumCourses.map((item) => [item.code.toUpperCase(), item]));
  const liveClasses = offerings.filter((offering) => offering.code).map((offering, index) => {
    const curriculum = curriculumByCode.get(offering.code.toUpperCase());
    const curriculumState = String(curriculum?.status || "").toLowerCase();
    const curriculumCompleted = curriculumLive && ["passed", "credited", "completed", "exempt"].includes(curriculumState);
    const curriculumEligible = !curriculumLive || curriculum?.eligible === true;
    const curriculumStatus = !curriculumLive ? "Eligibility pending" : curriculumCompleted ? "Completed" : curriculumEligible ? (curriculumState === "failed" ? "Restudy eligible" : `${curriculum?.category || "Curriculum"} · not taken`) : "Not part of curriculum";
    const curriculumNote = !curriculumLive ? "Curriculum sync pending" : curriculumCompleted ? "Already finished according to Curriculum Progression" : curriculumEligible ? "Eligible from Curriculum Progression" : curriculumState === "registered" ? "Already registered according to Curriculum Progression" : "No eligible curriculum requirement found";
    return { ...offering, id: offering.id || `hub-${offering.code.toLowerCase()}-${offering.sectionCreationId || index}`, name: offering.name || offering.code, credits: Number(offering.credits || 3), modality: offering.modality || "F2F", days: offering.days?.length ? offering.days : ["Mon"], start: offering.start || "08:00", end: offering.end || "09:30", room: offering.room || "TBA", slots: Number.isFinite(Number(offering.slots)) ? Number(offering.slots) : Math.max(0, Number(offering.capacity || 0) - Number(offering.enlisted || 0)), professor: offering.professor || "Faculty TBA", profileSlug: "", curriculumEligible, curriculumCompleted, curriculumStatus, curriculumNote, archer: offering.archer || { again: "—", attainable: "—", workload: "—", reviews: 0 } };
  });
  const refreshedCodes = new Set(liveClasses.map((item) => String(item.code).toUpperCase()));
  const retainedExisting = classCatalog.filter((saved) => !refreshedCodes.has(String(saved.code || "").toUpperCase()));
  replaceClassCatalog([...liveClasses, ...retainedExisting]);
  classCatalog = mergeUniqueClassCatalog(classCatalog);
  termCatalogs.incoming = classCatalog;
  advancedSearchCourses = [...classCatalog];
  advancedCatalogLoaded = true;
  renderClassList();
  renderWatchlist();
  renderAdvancedResults();
  hydrateArcherEyeStats();
}

async function processWatchedOfferings(offerings, { prime = false } = {}) {
  const watched = offerings.filter((item) => courseWatchCodes.has(String(item.code || "").toUpperCase()));
  const exactWatched = offerings.filter((item) => classWatchKeys.has(offeringKey(item)));
  const changes = [];
  for (const item of watched) {
    const code = String(item.code || "").toUpperCase();
    const key = offeringKey(item);
    const previous = watchedOfferingSnapshots.get(key);
    const previousSlots = Number(previous?.slots);
    const slots = offeringSlots(item);
    const existed = watchedOfferingKeys.has(key);
    if (!prime) {
      if (previous && Number.isFinite(previousSlots) && slots > previousSlots) changes.push({ type: "slots-added", item, previousSlots });
      else if (previous && Number.isFinite(previousSlots) && previousSlots > 0 && slots <= 0) changes.push({ type: "class-full", item, previousSlots });
      else if (!previous && !existed) changes.push({ type: "new-class", item });
    }
    watchedOfferingKeys.add(key);
    watchedOfferingSnapshots.set(key, { slots, code, section: item.section || "TBA", professor: exactProfessorName(item.professor), seenAt: Date.now() });
  }
  for (const code of courseWatchCodes) {
    const sections = watched.filter((item) => String(item.code || "").toUpperCase() === code);
    if (!sections.length) continue;
    const allFull = sections.every((item) => offeringSlots(item) <= 0);
    const previous = watchedCourseSnapshots.get(code);
    if (!prime && previous && !previous.allFull && allFull) changes.push({ type: "course-full", code, item: sections[0], sectionCount: sections.length });
    watchedCourseSnapshots.set(code, { allFull, totalSections: sections.length, seenAt: Date.now() });
  }
  exactWatched.forEach((item) => {
    const key = offeringKey(item);
    const previous = classWatchSnapshots.get(key);
    const previousSlots = Number(previous?.slots);
    const slots = offeringSlots(item);
    if (!prime && previous && Number.isFinite(previousSlots) && slots > previousSlots) changes.push({ type: "slots-added", item, previousSlots });
    else if (!prime && previous && Number.isFinite(previousSlots) && previousSlots > 0 && slots <= 0) changes.push({ type: "class-full", item, previousSlots });
    classWatchSnapshots.set(key, { slots, item: { ...item }, seenAt: Date.now() });
  });
  saveAccountData();
  if (changes.length) await sendDiscordAlert(changes);
}

async function processAdvancedSearchWatches(offerings, { prime = false } = {}) {
  if (!advancedSearchWatches.length || !Array.isArray(offerings)) return;
  const changes = [];
  for (const watch of advancedSearchWatches) {
    const definition = { query: watch.query, filters: watch.filters || {} };
    const matching = offerings.map((offering) => classCatalog.find((item) => offeringKey(item) === offeringKey(offering)) || offering).filter((item) => advancedCourseMatches(item, definition));
    const currentKeys = new Set(matching.map(offeringKey));
    const previous = advancedSearchWatchSnapshots.get(watch.id);
    const previousKeys = new Set(previous?.keys || []);
    const previousSlots = previous?.slots || {};
    if (!previous || prime) {
      advancedSearchWatchSnapshots.set(watch.id, { keys: [...currentKeys], slots: Object.fromEntries(matching.map((item) => [offeringKey(item), offeringSlots(item)])), seenAt: Date.now() });
      continue;
    }
    matching.forEach((item) => {
      const key = offeringKey(item);
      const slots = offeringSlots(item);
      if (!previousKeys.has(key)) changes.push({ type: "new-class", item, searchLabel: watch.label });
      else if (Number.isFinite(Number(previousSlots[key])) && slots > Number(previousSlots[key])) changes.push({ type: "slots-added", item, previousSlots: Number(previousSlots[key]), searchLabel: watch.label });
      else if (Number(previousSlots[key]) > 0 && slots <= 0) changes.push({ type: "class-full", item, previousSlots: Number(previousSlots[key]), searchLabel: watch.label });
    });
    advancedSearchWatchSnapshots.set(watch.id, { keys: [...currentKeys], slots: Object.fromEntries(matching.map((item) => [offeringKey(item), offeringSlots(item)])), seenAt: Date.now() });
  }
  saveAccountData();
  if (changes.length) await sendDiscordAlert(changes);
}

async function refreshWatchedCourses() {
  const exactWatchCodes = [...classWatchSnapshots.values()].map((snapshot) => String(snapshot.item?.code || "").toUpperCase()).filter(Boolean);
  for (const code of [...new Set([...courseWatchCodes, ...exactWatchCodes])]) {
    try {
      const response = await fetch(`/api/coursefinder/search?q=${encodeURIComponent(code)}&courseId=`, { cache: "no-store" });
      const result = await response.json();
      if (!result?.ok || !Array.isArray(result.offerings)) continue;
      mergeCourseFinderOfferings(result.offerings);
      await processWatchedOfferings(result.offerings);
      await processAdvancedSearchWatches(result.offerings);
    } catch { /* next refresh retries this course */ }
  }
  if (advancedSearchWatches.length) {
    try {
      const response = await fetch(`/api/coursefinder/search?q=${encodeURIComponent(advancedSearchFetchQuery())}&courseId=`, { cache: "no-store" });
      const result = await response.json();
      if (result?.ok && Array.isArray(result.offerings)) await processAdvancedSearchWatches(result.offerings);
    } catch { /* next refresh retries search watches */ }
  }
  renderWatchlist();
}

function discordChangeLabel(change) {
  const label = ({ "new-class": "New class added", "slots-added": "Slots added", "class-full": "Class is now full", "course-full": "Every watched section is full" })[change.type] || "Course availability changed";
  return change.searchLabel ? `${label} · ${change.searchLabel}` : label;
}

function discordOfferingDetails(change) {
  const item = change.item || {};
  const stats = findArcherEyeStats(item.professor) || item.archer || {};
  const meetings = meetingOccurrences(item).map((meeting) => `${meeting.day} ${formatTime(meeting.start)}–${formatTime(meeting.end)} · ${meeting.modality}${meeting.room && meeting.room !== "TBA" ? ` · ${meeting.room}` : ""}`).join(" | ") || "Schedule pending";
  const slots = offeringSlots(item);
  const rating = `Would take again ${stats.again || "—"} · 4.0 attainable ${stats.attainable || "—"} · leniency ${stats.leniency || "—"} · workload ${stats.workload || "—"} · ${stats.reviews || 0} review${Number(stats.reviews) === 1 ? "" : "s"}`;
  return [`**${item.code || change.code || "Course"} — ${item.name || "Incoming-term section"}**`, `• Section: ${item.section || "TBA"}`, `• Professor: ${exactProfessorName(item.professor) || "Faculty TBA"}`, `• Modality: ${item.modality || "TBA"}`, `• Time / schedule: ${meetings}`, `• Slots left: ${slots > 0 ? slots : "FULL"}`, `• ArcherEye rating: ${rating}`, change.previousSlots !== undefined ? `• Previous slots: ${change.previousSlots}` : ""].filter(Boolean).join("\n");
}

async function sendDiscordAlert(changes) {
  if (!discordWebhook) { showToast(`${changes.length} watched-course change${changes.length > 1 ? "s" : ""} found. Add a Discord webhook in Settings to alert there.`); return; }
  try {
    const validUserId = /^\d{6,20}$/.test(discordUserId.trim());
    const mention = validUserId ? `<@${discordUserId.trim()}> ` : "";
    const embeds = changes.slice(0, 10).map((change) => ({ title: `${discordChangeLabel(change)} · ${change.item?.code || change.code || "Course"}`, description: discordOfferingDetails(change), color: change.type === "slots-added" || change.type === "new-class" ? 0x35c98b : 0xe85b71 }));
    const response = await fetch("/api/discord/notify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ webhookUrl: discordWebhook, content: `${mention}ArcherPlan watched-course alert · ${changes.length} change${changes.length > 1 ? "s" : ""} detected.`, allowed_mentions: validUserId ? { users: [discordUserId.trim()] } : { parse: [] }, embeds }) });
    if (!response.ok) throw new Error("Discord request failed");
    showToast("Detailed course-watch alert sent to Discord.", "success");
  } catch { showToast("The course changed, but Discord could not be reached.", "error"); }
}

function setView(view) {
  $$(".nav-item").forEach((item) => item.classList.toggle("active", item.dataset.view === view));
  $$(".page-section").forEach((section) => section.classList.add("hidden"));
  $(`#${view}View`).classList.remove("hidden");
  $("#pageTitle").textContent = view === "schedule" ? "Weekly schedule" : view === "watchlist" ? "Course watchlist" : view === "advanced" ? "Advanced search" : view === "prereq" ? "Calculator" : "Settings";
  if (view === "advanced") loadAdvancedSearch();
}

function setSidebarCollapsed(collapsed) {
  $(".app-shell").classList.toggle("sidebar-collapsed", collapsed);
  $("#sidebarToggle").setAttribute("aria-expanded", String(!collapsed));
  $("#sidebarToggle").setAttribute("aria-label", collapsed ? "Expand navigation" : "Collapse navigation");
  storageSet("archerplan.sidebarCollapsed", collapsed ? "1" : "0");
}

function parsePrerequisiteLinks() {
  const graph = new Map();
  const normalizePrerequisiteCode = (value) => {
    if (value && typeof value === "object") return String(value.code || value.courseCode || value.COURSE_CODE || value.value || "").trim().toUpperCase();
    return String(value || "").trim().toUpperCase();
  };
  const add = (course, prerequisites) => {
    const code = String(course || "").trim().toUpperCase();
    if (!code) return;
    const existing = graph.get(code) || [];
    graph.set(code, [...new Set([...existing, ...prerequisites.map(normalizePrerequisiteCode).filter(Boolean)])]);
  };
  curriculumCourses.forEach((course) => add(course.code, Array.isArray(course.prerequisites) ? course.prerequisites : []));
  (flowchartModel.courses || []).forEach((course) => add(course.code, (course.prerequisites || []).filter((dependency) => dependency.type === "hard" || dependency.type === "soft").map((dependency) => dependency.code)));
  $("#prerequisiteLinks").value.split(/\r?\n/).forEach((line) => {
    const [course, rest = ""] = line.split(":");
    add(course, rest.match(/(?:[A-Z]{2,6}\d{1,4}|[A-Z]{6,8}|[A-Z]{2,5}-[A-Z]{2,5})/gi) || []);
  });
  return graph;
}

function longestRemainingChain(graph, remainingCodes) {
  const memo = new Map();
  const visiting = new Set();
  const visit = (code) => {
    if (!remainingCodes.has(code)) return { length: 0, path: [] };
    if (memo.has(code)) return memo.get(code);
    if (visiting.has(code)) return { length: 0, path: [] };
    visiting.add(code);
    let best = { length: 0, path: [] };
    for (const prerequisite of graph.get(code) || []) {
      const candidate = visit(prerequisite);
      if (candidate.length > best.length) best = candidate;
    }
    visiting.delete(code);
    const result = { length: best.length + 1, path: [...best.path, code] };
    memo.set(code, result);
    return result;
  };
  return [...remainingCodes].reduce((best, code) => { const value = visit(code); return value.length > best.length ? value : best; }, { length: 0, path: [] });
}

function prerequisiteCourseTitle(code) {
  const normalized = String(code || "").toUpperCase();
  const curriculum = curriculumCourses.find((course) => String(course.code || "").toUpperCase() === normalized);
  const flowchart = (flowchartModel.courses || []).find((course) => String(course.code || "").toUpperCase() === normalized);
  return String(curriculum?.name || curriculum?.title || flowchart?.title || normalized);
}

function curriculumPrerequisiteState(code) {
  const normalized = String(code || "").trim().toUpperCase();
  const course = curriculumCourses.find((item) => String(item.code || "").trim().toUpperCase() === normalized);
  const status = String(course?.status || "").toLowerCase();
  if (["passed", "credited", "completed", "exempt"].includes(status)) return "finished";
  if (status === "registered") return "in-progress";
  return course ? "remaining" : "not-synced";
}

function prerequisiteDisplay(prerequisites) {
  return prerequisites.map((prerequisite) => {
    const state = curriculumPrerequisiteState(prerequisite);
    const label = state === "finished" ? "finished" : state === "in-progress" ? "in progress" : "unfinished";
    return `${prerequisite} · ${label}`;
  }).join(" · ");
}

// Legacy v0.12 contract: function prerequisiteCourseGroups(graph, remainingCodes)
// Legacy sort basis: sort((left, right) => right.prerequisites.length - left.prerequisites.length)
function prerequisiteCourseGroups(graph, remainingCodes, completedCodes) {
  const rows = [...graph.entries()]
    .map(([code, prerequisites]) => {
      const allPrerequisites = [...new Set(prerequisites.map((value) => String(value).toUpperCase()).filter(Boolean))];
      return { code: String(code).toUpperCase(), prerequisites: allPrerequisites, unfinishedPrerequisites: allPrerequisites.filter((value) => !completedCodes.has(value)) };
    })
    .filter((row) => row.prerequisites.length > 0 && remainingCodes.has(row.code))
    .sort((left, right) => right.unfinishedPrerequisites.length - left.unfinishedPrerequisites.length || right.prerequisites.length - left.prerequisites.length || left.code.localeCompare(right.code));
  const assigned = new Set();
  const groups = new Map();
  rows.forEach((row) => {
    if (assigned.has(row.code)) return;
    assigned.add(row.code);
    const count = row.unfinishedPrerequisites.length;
    if (!groups.has(count)) groups.set(count, []);
    groups.get(count).push(row);
  });
  return [...groups.entries()].sort((left, right) => right[0] - left[0]);
}

function renderPrerequisiteResults(showToastResult = true) {
  // Legacy v0.12 labels retained for compatibility: REMAINING COURSES BY PREREQUISITE COUNT · Most prerequisites first
  const years = Number($("#degreeYears")?.value || 4);
  const completedTerms = Math.max(0, Number($("#termsCompleted")?.value || 0));
  const currentTermUnits = Math.max(0, Number($("#currentTermUnits")?.value || curriculumSummary.currentTermUnits || 0));
  const totalTerms = Math.round(years * 3);
  const currentTermActive = currentTermUnits > 0;
  const termsLeft = Math.max(0, totalTerms - completedTerms - (currentTermActive ? 1 : 0));
  const remaining = curriculumCourses.filter((course) => course.eligible === true);
  const completedCodes = new Set(curriculumCourses.filter((course) => ["passed", "credited", "completed", "exempt"].includes(String(course.status || "").toLowerCase())).map((course) => String(course.code || "").toUpperCase()));
  const inProgressCodes = new Set(curriculumCourses.filter((course) => String(course.status || "").toLowerCase() === "registered").map((course) => String(course.code || "").toUpperCase()));
  const curriculumRemainingUnits = remaining.reduce((sum, course) => sum + Number(course.credits || 0), 0);
  const summaryRemainingUnits = Math.max(0, Number(curriculumSummary.required || 0) - Number(curriculumSummary.earned || 0) - currentTermUnits);
  const flowchartRemainingUnits = (flowchartModel.courses || []).filter((course) => !completedCodes.has(String(course.code || "").toUpperCase())).reduce((sum, course) => sum + Number(course.units || 0), 0);
  const remainingUnits = curriculumSummary.required ? summaryRemainingUnits : Math.max(curriculumRemainingUnits, flowchartRemainingUnits);
  const capacityTerms = Math.ceil(remainingUnits / 21);
  const minimumUnits = termsLeft ? Math.ceil(remainingUnits / termsLeft) : remainingUnits;
  const remainingCodes = new Set(curriculumCourses.filter((course) => !completedCodes.has(String(course.code || "").toUpperCase())).map((course) => String(course.code || "").toUpperCase()));
  flowchartCourseCodes.filter((code) => !completedCodes.has(String(code).toUpperCase())).forEach((code) => remainingCodes.add(String(code).toUpperCase()));
  const prerequisiteGraph = parsePrerequisiteLinks();
  const futureGraph = new Map([...prerequisiteGraph.entries()].map(([code, prerequisites]) => [code, prerequisites.filter((prerequisite) => !completedCodes.has(prerequisite) && !inProgressCodes.has(prerequisite))]));
  const futureCodes = new Set([...remainingCodes].filter((code) => !inProgressCodes.has(code)));
  const chain = longestRemainingChain(futureGraph, futureCodes);
  const prerequisiteGroups = prerequisiteCourseGroups(prerequisiteGraph, remainingCodes, completedCodes);
  const maxOpenPrerequisites = prerequisiteGroups.reduce((maximum, [, courses]) => Math.max(maximum, ...courses.map((course) => course.unfinishedPrerequisites.length)), 0);
  const delayed = termsLeft === 0 ? remainingUnits > 0 : capacityTerms > termsLeft || chain.length > termsLeft || maxOpenPrerequisites > termsLeft;
  const status = !curriculumLive ? "Curriculum sync needed" : delayed ? "Delayed risk detected" : "On track";
  const host = $("#prereqResults");
  if (!host) return;
  host.innerHTML = `<div class="prereq-status ${delayed ? "delayed" : "on-track"}"><span>${curriculumLive ? (delayed ? "!" : "✓") : "↻"}</span><div><small>GRADUATION OUTLOOK</small><strong>${status}</strong></div></div>
    <div class="prereq-metrics"><div><span>TERMS AFTER CURRENT</span><strong>${termsLeft}</strong></div><div><span>UNITS AFTER CURRENT</span><strong>${remainingUnits}</strong></div><div><span>MINIMUM / TERM</span><strong>${minimumUnits}</strong></div><div><span>CURRENT UNITS</span><strong>${currentTermUnits}</strong></div></div>
    <div class="chain-card"><div><span>LONGEST REMAINING CHAIN</span><strong>${chain.length} term${chain.length === 1 ? "" : "s"}</strong></div><p>${chain.path.length ? chain.path.map(escapeHtml).join(" → ") : "No prerequisite links were found in the synced curriculum or optional links."}</p></div>
    ${prerequisiteGroups.length ? `<div class="prereq-course-groups"><div class="prereq-groups-heading"><div><span>EVERY COURSE · OPEN PREREQUISITES AFTER CURRICULUM PROGRESS</span><strong>Most unfinished prerequisites first</strong></div><em>${prerequisiteGroups.reduce((sum, [, courses]) => sum + courses.length, 0)} unique course${prerequisiteGroups.reduce((sum, [, courses]) => sum + courses.length, 0) === 1 ? "" : "s"}</em></div>${prerequisiteGroups.map(([count, courses]) => `<section class="prereq-course-group"><div class="prereq-group-heading"><strong>${count} unfinished prerequisite${count === 1 ? "" : "s"}</strong><span>${courses.length} course${courses.length === 1 ? "" : "s"} · all prerequisites shown</span></div><ul>${courses.map((course) => `<li><div><strong>${escapeHtml(course.code)}</strong><span>${escapeHtml(prerequisiteCourseTitle(course.code))}</span></div><em>${escapeHtml(prerequisiteDisplay(course.prerequisites))}</em></li>`).join("")}</ul></section>`).join("")}</div>` : ""}
    ${(flowchartModel.courses || []).length ? `<div class="flowchart-result-note"><strong>${flowchartModel.courses.length} flowchart courses interpreted</strong><span>${flowchartModel.hardCount || 0} hard · ${flowchartModel.softCount || 0} soft · ${flowchartModel.corequisiteCount || 0} co-requisite · ${Math.round(Number(flowchartModel.confidence || 0) * 100)}% parser confidence</span></div>` : ""}
     <div class="prereq-comparison ${maxOpenPrerequisites > termsLeft ? "over-limit" : ""}"><strong>${maxOpenPrerequisites} max unfinished prerequisite${maxOpenPrerequisites === 1 ? "" : "s"}</strong><span>${termsLeft} term${termsLeft === 1 ? "" : "s"} left after the current term · finished prerequisites excluded from this count</span></div>
     <div class="prereq-explanation">${delayed ? `After the current ${currentTermUnits}-unit term, the plan needs ${Math.max(capacityTerms, chain.length, maxOpenPrerequisites)} term(s), but ${termsLeft} remain.` : `After counting ${currentTermUnits} current-term units, ${remainingUnits} units fit within ${termsLeft} term(s) at no more than 21 units per term.`}</div>`;
  storageSet(accountStorageKey("prereq"), JSON.stringify({ years, completedTerms, currentTermUnits, prerequisiteLinks: $("#prerequisiteLinks").value }));
  if (showToastResult) showToast(`${status}: minimum ${minimumUnits} units per remaining term.`, delayed ? "error" : "success");
}

async function readFlowchartFile(file) {
  if (!file) { flowchartCourseCodes = []; flowchartModel = { source: "", courses: [], dependencyCount: 0, hardCount: 0, softCount: 0, corequisiteCount: 0, confidence: 0, warnings: [] }; $("#flowchartFileStatus").textContent = "No file selected"; renderFlowchartParseSummary(); return; }
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 32768) binary += String.fromCharCode(...bytes.subarray(offset, offset + 32768));
  const response = await fetch("/api/flowchart/parse", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fileName: file.name, contentType: file.type, data: btoa(binary) }) });
  const result = await response.json();
  if (!response.ok || !result.ok) throw new Error(result.message || "The flowchart could not be interpreted.");
  flowchartCourseCodes = result.codes || [];
  flowchartModel = { source: result.source || "", courses: result.courses || [], dependencyCount: Number(result.dependencyCount || 0), hardCount: Number(result.hardCount || 0), softCount: Number(result.softCount || 0), corequisiteCount: Number(result.corequisiteCount || 0), confidence: Number(result.confidence || 0), warnings: result.warnings || [] };
  $("#prerequisiteLinks").value = [...new Set(result.links || [])].join("\n");
  $("#flowchartFileStatus").textContent = `${file.name} · ${result.pages} page(s) · ${flowchartCourseCodes.length} courses · ${flowchartModel.dependencyCount} requirements`;
  renderFlowchartParseSummary();
  saveAccountData();
}

function renderFlowchartParseSummary() {
  const host = $("#flowchartParseSummary");
  if (!host) return;
  const count = Number(flowchartModel.courses?.length || 0);
  if (!count) { host.innerHTML = `<span>No interpreted flowchart yet.</span>`; return; }
  host.innerHTML = `<div><strong>${count} courses</strong><span>${flowchartModel.dependencyCount || 0} requirements detected</span></div><div><strong>${Math.round(Number(flowchartModel.confidence || 0) * 100)}%</strong><span>${escapeHtml(String(flowchartModel.source || "local parser"))}</span></div><div><strong>H ${flowchartModel.hardCount || 0} · S ${flowchartModel.softCount || 0} · C ${flowchartModel.corequisiteCount || 0}</strong><span>co-requisites stay in the same term</span></div>${(flowchartModel.warnings || []).length ? `<p>${escapeHtml(flowchartModel.warnings.join(" "))}</p>` : ""}`;
}

function restorePrerequisiteInputs() {
  let settings = {};
  settings = storageJson(accountStorageKey("prereq"), {});
  if (settings.years) $("#degreeYears").value = String(settings.years);
  if (Number.isFinite(Number(settings.completedTerms))) $("#termsCompleted").value = String(settings.completedTerms);
  if (Number.isFinite(Number(settings.currentTermUnits))) $("#currentTermUnits").value = String(settings.currentTermUnits);
  if (settings.prerequisiteLinks) $("#prerequisiteLinks").value = settings.prerequisiteLinks;
  renderFlowchartParseSummary();
}

function countdownTarget() {
  const saved = storageGet(accountStorageKey("windowStart"), $("#windowStart")?.value);
  return new Date(parsePhilippineDate(saved));
}

function parsePhilippineDate(value) {
  const raw = String(value || "").trim();
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (match) return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5])) - (8 * 60 * 60 * 1000);
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : NaN;
}

function startCountdown() {
  const update = () => {
    const delta = countdownTarget().getTime() - Date.now();
    if (!Number.isFinite(delta)) { $("#enlistmentCountdown").textContent = "SET WINDOW"; return; }
    if (delta <= 0) { $("#enlistmentCountdown").textContent = "OPEN NOW"; return; }
    const days = Math.floor(delta / 86400000);
    const hours = Math.floor(delta / 3600000) % 24;
    const minutes = Math.floor(delta / 60000) % 60;
    const seconds = Math.floor(delta / 1000) % 60;
    const milliseconds = Math.floor(delta % 1000);
    $("#enlistmentCountdown").textContent = `${String(days).padStart(2, "0")}d ${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${String(milliseconds).padStart(3, "0")}`;
  };
  update();
  setInterval(update, 31);
}

function initEvents() {
  $$(".nav-item").forEach((item) => item.addEventListener("click", () => setView(item.dataset.view)));
  $("#sidebarToggle").addEventListener("click", () => setSidebarCollapsed(!$(".app-shell").classList.contains("sidebar-collapsed")));
  $("#autoEnlistToggle").addEventListener("change", (event) => setAutoEnlistEnabled(event.target.checked));
  $("#classSearch").addEventListener("input", (event) => {
    searchQuery = event.target.value;
    suppressCourseSuggestions = false;
    finderVisibleLimit = FINDER_PAGE_SIZE;
    renderClassList();
    scheduleCourseSearch(searchQuery);
  });
  $$(".filter-pill").forEach((button) => button.addEventListener("click", () => { activeFilter = button.dataset.filter; $$(".filter-pill").forEach((item) => item.classList.toggle("active", item === button)); renderClassList(); }));
  $("#resetPlanButton").addEventListener("click", () => { seedPlan(); renderCalendar(); renderClassList(); showToast("Incoming-term plan cleared.", "success"); });
  $("#syncEnlistmentButton").addEventListener("click", syncEnlistmentStatus);
  $("#preparePlanButton").addEventListener("click", prepareSaveAndNext);
  $("#closePlanModal").addEventListener("click", closePlanModal);
  $("#cancelModalButton").addEventListener("click", closePlanModal);
  $("#landingSignInButton").addEventListener("click", () => { $("#landingStatus").textContent = "Opening the integrated Archers Hub sign-in…"; sendNative("connect-hub", { page: "coursefinder", autoClose: true }); });
  $("#openPortalButton").addEventListener("click", () => { if (!sendNative("connect-hub", { page: "enlistment" })) window.open("https://archershub.dlsu.edu.ph/Enlistment_V2/Index/2", "_blank", "noopener"); });
  $("#connectHubButton").addEventListener("click", () => { sendNative("connect-hub", { page: "coursefinder", autoClose: true }); });
  $("#accountMenuButton").addEventListener("click", () => $("#accountPopover").classList.toggle("hidden"));
  $("#closeAccountMenuButton").addEventListener("click", () => $("#accountPopover").classList.add("hidden"));
  $("#addAccountButton").addEventListener("click", () => { saveAccountData(); $("#accountPopover").classList.add("hidden"); showToast("Opening a separate Archers Hub sign-in window.", "success"); sendNative("add-account"); });
  $("#switchAccountButton").addEventListener("click", () => { saveAccountData(); $("#accountPopover").classList.add("hidden"); sendNative("switch-account"); });
  document.addEventListener("pointerdown", (event) => { if (!event.target.closest("#accountPopover") && !event.target.closest("#accountMenuButton")) $("#accountPopover").classList.add("hidden"); });
  $("#openCourseFinderButton").addEventListener("click", () => { if (activeAccount) requestCourseSearch(searchQuery); else if (!sendNative("connect-hub", { page: "coursefinder", autoClose: true })) window.open("https://archershub.dlsu.edu.ph/CourseFinder/index/53", "_blank", "noopener"); });
  $("#confirmSubmission").addEventListener("change", (event) => { $("#submitEnlistmentButton").disabled = !event.target.checked || plannedSections().length === 0; });
  $("#submitEnlistmentButton").addEventListener("click", () => submitEnlistment(false));
  $("#openPortalFromModal").addEventListener("click", () => { sendNative("connect-hub", { page: "enlistment" }); });
  $("#refreshDataButton").addEventListener("click", () => { refreshSources(); sendNative("curriculum-sync"); requestCourseSearch(); });
  $("#watchRefreshButton").addEventListener("click", refreshSources);
  $("#testArcherButton").addEventListener("click", refreshSources);
  $("#portalSettingsButton").addEventListener("click", () => sendNative("connect-hub", { page: "coursefinder", autoClose: true }));
  $("#saveWindowButton").addEventListener("click", () => { storageSet(accountStorageKey("windowStart"), $("#windowStart").value); storageSet(accountStorageKey("windowEnd"), $("#windowEnd").value); saveAccountData(); $("#windowStatus").textContent = "Manual dates"; showToast("Manual enlistment window saved.", "success"); });
  $("#analyzePrereqsButton").addEventListener("click", () => renderPrerequisiteResults(true));
  ["degreeYears", "termsCompleted", "currentTermUnits"].forEach((id) => $("#" + id).addEventListener("change", () => renderPrerequisiteResults(false)));
  $("#prerequisiteLinks").addEventListener("input", () => { clearTimeout($("#prerequisiteLinks")._saveTimer); $("#prerequisiteLinks")._saveTimer = setTimeout(() => renderPrerequisiteResults(false), 300); });
  $("#flowchartFile").addEventListener("change", async (event) => { try { await readFlowchartFile(event.target.files?.[0]); renderPrerequisiteResults(false); } catch (error) { $("#flowchartFileStatus").textContent = error.message || "Flowchart read failed"; showToast(error.message || "Flowchart read failed.", "error"); } });
  $("#watchCourseSearch").addEventListener("input", (event) => { watchSearchQuery = event.target.value; requestWatchCourseSuggestions(watchSearchQuery); });
  $("#advancedFilterToggle").addEventListener("click", () => { const panel = $("#advancedFilters"); const open = panel.classList.toggle("hidden") === false; $("#advancedFilterToggle").setAttribute("aria-expanded", String(open)); });
  $("#advancedSearchInput").addEventListener("input", (event) => { advancedSearchQuery = event.target.value; advancedCatalogLoaded = false; saveAccountData(); clearTimeout(advancedSearchTimer); advancedSearchTimer = setTimeout(() => { advancedSearchTimer = null; loadAdvancedSearch(true); }, 180); renderAdvancedResults(); });
  [["advancedModalityFilter", "modality"], ["advancedCourseTypeFilter", "courseType"], ["advancedProfessorFilter", "professor"], ["advancedDayFilter", "day"], ["advancedMinTime", "minTime"], ["advancedMaxTime", "maxTime"], ["advancedCurriculumFilter", "curriculum"]].forEach(([id, key]) => $("#" + id).addEventListener("input", (event) => { advancedSearchFilters[key] = event.target.value; if (key === "courseType") advancedCatalogLoaded = false; saveAccountData(); if (key === "courseType") { clearTimeout(advancedSearchTimer); advancedSearchTimer = setTimeout(() => { advancedSearchTimer = null; loadAdvancedSearch(true); }, 180); } else renderAdvancedResults(); }));
  [["advancedHideFullOnline", "hideFullOnline"], ["advancedHideFullOnsite", "hideFullOnsite"], ["advancedHideHybrid", "hideHybrid"]].forEach(([id, key]) => $("#" + id).addEventListener("change", (event) => { advancedSearchFilters[key] = event.target.checked; saveAccountData(); renderAdvancedResults(); }));
  $("#advancedRefreshButton").addEventListener("click", () => { advancedCatalogLoaded = false; loadAdvancedSearch(true); });
  $("#advancedWatchButton").addEventListener("click", toggleAdvancedSearchWatch);
  $("#discordWebhook").value = discordWebhook;
  $("#saveWebhookButton").addEventListener("click", async () => {
    discordWebhook = $("#discordWebhook").value.trim();
    saveAccountData();
    discordUserId = $("#discordUserId").value.trim();
    saveAccountData();
    if (!discordWebhook) { showToast("Discord webhook cleared.", "success"); return; }
    try {
      const response = await fetch("/api/discord/test", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ webhookUrl: discordWebhook, content: discordUserId && /^\d{6,20}$/.test(discordUserId) ? `<@${discordUserId}> ArcherPlan webhook connected.` : "ArcherPlan webhook connected.", allowed_mentions: discordUserId && /^\d{6,20}$/.test(discordUserId) ? { users: [discordUserId] } : { parse: [] } }) });
      if (!response.ok) throw new Error("test failed");
      showToast("Discord webhook saved and tested.", "success");
    } catch { showToast("Webhook saved locally, but the test request failed.", "error"); }
  });
  document.addEventListener("keydown", (event) => { if (event.key === "/" && document.activeElement?.tagName !== "INPUT") { event.preventDefault(); $("#classSearch").focus(); } if (event.key === "Escape") { closePlanModal(); $("#accountPopover").classList.add("hidden"); $("#searchSuggestions").classList.remove("visible"); $("#advancedFilters").classList.add("hidden"); $("#advancedFilterToggle").setAttribute("aria-expanded", "false"); } if (event.key === "Enter" && document.activeElement === $("#classSearch")) { const first=$("[data-suggestion-code]"); if(first){event.preventDefault();first.click();} } });
  window.addEventListener("beforeunload", () => { saveAccountData(); });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") saveAccountData(); });
}

seedPlan();
initEvents();
setSidebarCollapsed(storageGet("archerplan.sidebarCollapsed") !== "0");
restorePrerequisiteInputs();
renderSavedAccounts();
renderCalendar();
renderClassList();
renderWatchlist();
applyAdvancedFilterInputs();
renderAdvancedResults();
startCountdown();
sendNative("session-check");
setTimeout(restoreNativeSession, 900);
setInterval(hydrateArcherEyeStats, 30000);
setInterval(autoEnlistTick, 750);
