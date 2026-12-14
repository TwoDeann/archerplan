// Versioned local storage, scoped per Archers Hub account and per term.
// Key layout (never one giant blob):
//   archerplan:v2:index                      { accounts: [id], lastAccount }
//   archerplan:v2:<account>:settings         Settings
//   archerplan:v2:<account>:term:<termId>    TermState
import { createPlan } from "./plan.mjs";

const PREFIX = "archerplan:v2:";

export function localStorageAdapter(storage = globalThis.localStorage) {
  return {
    get: (key) => { try { return storage.getItem(key); } catch { return null; } },
    set: (key, value) => { storage.setItem(key, value); },
    remove: (key) => { try { storage.removeItem(key); } catch { } },
    keys: () => { try { return Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter(Boolean); } catch { return []; } }
  };
}

export function memoryAdapter(seed = {}) {
  const map = new Map(Object.entries(seed));
  return { get: (k) => (map.has(k) ? map.get(k) : null), set: (k, v) => { map.set(k, String(v)); }, remove: (k) => { map.delete(k); }, keys: () => [...map.keys()], dump: () => Object.fromEntries(map) };
}

export const DEFAULT_SETTINGS = Object.freeze({ motion: "system", timeStyle: "12h", maxUnits: 0, targetTermId: "", discordWebhook: "", discordUserId: "", notifyWatches: true, hideSunday: true });

export function defaultTermState() {
  const plan = createPlan("Plan A");
  return { version: 2, plans: [plan], activePlanId: plan.id, enlistPlanId: plan.id, watches: [], window: { opensAt: "", closesAt: "" }, preferences: {}, updatedAt: new Date().toISOString() };
}

export function createStore(kv = localStorageAdapter(), { debounceMs = 250 } = {}) {
  const cache = new Map();
  const dirty = new Set();
  const listeners = new Set();
  let timer = null;

  const emit = (event) => { for (const fn of listeners) { try { fn(event); } catch { } } };

  const read = (key, fallback) => {
    if (cache.has(key)) return cache.get(key);
    const raw = kv.get(key);
    let value = fallback();
    if (raw !== null && raw !== undefined && raw !== "") {
      try { value = JSON.parse(raw); }
      catch {
        try { kv.set(key + ".corrupt", raw); } catch { }
        emit({ type: "corrupt", key });
      }
    }
    cache.set(key, value);
    return value;
  };

  const schedule = () => {
    if (timer) return;
    timer = setTimeout(() => { timer = null; flush(); }, debounceMs);
  };

  function flush() {
    if (timer) { clearTimeout(timer); timer = null; }
    for (const key of [...dirty]) {
      try { kv.set(key, JSON.stringify(cache.get(key))); dirty.delete(key); }
      catch (error) { emit({ type: "quota", key, message: String(error?.message || error) }); }
    }
  }

  const write = (key, value) => { cache.set(key, value); dirty.add(key); schedule(); emit({ type: "change", key }); return value; };

  const indexKey = PREFIX + "index";
  const settingsKey = (account) => `${PREFIX}${account}:settings`;
  const termKey = (account, termId) => `${PREFIX}${account}:term:${termId}`;

  function registerAccount(accountId) {
    const index = read(indexKey, () => ({ accounts: [], lastAccount: "" }));
    if (!index.accounts.includes(accountId) || index.lastAccount !== accountId) write(indexKey, { accounts: [...new Set([accountId, ...index.accounts])], lastAccount: accountId });
  }

  return {
    flush,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    registerAccount,
    getIndex: () => read(indexKey, () => ({ accounts: [], lastAccount: "" })),
    getSettings: (account) => ({ ...DEFAULT_SETTINGS, ...read(settingsKey(account), () => ({})) }),
    updateSettings(account, fn) { const next = fn({ ...DEFAULT_SETTINGS, ...read(settingsKey(account), () => ({})) }); return write(settingsKey(account), next); },
    getTermState(account, termId) {
      const state = read(termKey(account, termId), defaultTermState);
      if (!Array.isArray(state.plans) || !state.plans.length) { const fresh = defaultTermState(); return write(termKey(account, termId), { ...fresh, ...state, plans: fresh.plans, activePlanId: fresh.activePlanId, enlistPlanId: fresh.enlistPlanId }); }
      return state;
    },
    updateTermState(account, termId, fn) {
      const next = fn(structuredCloneSafe(this.getTermState(account, termId)));
      next.updatedAt = new Date().toISOString();
      return write(termKey(account, termId), next);
    },
    termIds(account) { return kv.keys().filter((k) => k.startsWith(`${PREFIX}${account}:term:`) && !k.endsWith(".corrupt")).map((k) => k.slice(`${PREFIX}${account}:term:`.length)); },
    clearAccount(account) { for (const key of kv.keys().filter((k) => k.startsWith(`${PREFIX}${account}:`))) { kv.remove(key); cache.delete(key); dirty.delete(key); } }
  };
}

function structuredCloneSafe(value) {
  try { return structuredClone(value); } catch { return JSON.parse(JSON.stringify(value)); }
}

/**
 * Import a v0.19 plan for one account into the v2 layout, once. The old app
 * stored `archerplan.account.<id>.<field>` keys. Registered/baseline lists are
 * NOT imported as plan items (they were classes already saved in the portal).
 */
export function migrateV019(kv, store, { accountId, targetTermId }) {
  if (!accountId || !targetTermId) return { migrated: false, summary: "missing account or term" };
  const doneKey = `${PREFIX}${accountId}:migratedV019`;
  if (kv.get(doneKey)) return { migrated: false, summary: "already migrated" };
  const old = (field) => { const raw = kv.get(`archerplan.account.${accountId}.${field}`); if (raw === null) return null; try { return JSON.parse(raw); } catch { return raw; } };
  const plan = old("plan");
  const offerings = old("courseOfferings");
  const registered = old("registeredClasses");
  const found = [plan, offerings, old("windowStart"), old("discordWebhook"), old("watchCourses")].some((v) => v !== null);
  if (!found) { kv.set(doneKey, "1"); return { migrated: false, summary: "no v0.19 data" }; }
  const byId = new Map((Array.isArray(offerings) ? offerings : []).map((o) => [String(o.id), o]));
  const registeredKeys = new Set((Array.isArray(registered) ? registered : []).map((o) => `${String(o.code).toUpperCase()}|${String(o.section).toUpperCase()}`));
  const classIds = [...new Set((Array.isArray(plan?.occurrences) ? plan.occurrences : []).map((e) => String(e.classId)))];
  const items = [];
  for (const id of classIds) {
    const offering = byId.get(id);
    if (!offering?.courseCreationId) continue;
    if (registeredKeys.has(`${String(offering.code).toUpperCase()}|${String(offering.section).toUpperCase()}`)) continue;
    if (items.some((i) => i.courseCreationId === String(offering.courseCreationId))) continue;
    items.push({ courseCreationId: String(offering.courseCreationId), code: offering.code, name: offering.name || "", sectionCreationId: String(offering.sectionCreationId || ""), section: offering.section || "", backups: [] });
  }
  if (items.length) {
    store.updateTermState(accountId, targetTermId, (state) => {
      const imported = { ...createPlan("Imported from v0.19"), items };
      return { ...state, plans: [...state.plans.filter((p) => p.items.length), imported], activePlanId: imported.id, enlistPlanId: imported.id };
    });
  }
  const watchCodes = Array.isArray(old("watchCourses")) ? old("watchCourses") : [];
  if (watchCodes.length) store.updateTermState(accountId, targetTermId, (state) => ({ ...state, watches: [...state.watches, ...watchCodes.map((code) => ({ id: `course:${code}`, kind: "course", code: String(code).toUpperCase(), label: String(code).toUpperCase() }))] }));
  store.updateSettings(accountId, (s) => ({ ...s, discordWebhook: s.discordWebhook || (typeof old("discordWebhook") === "string" ? old("discordWebhook") : ""), discordUserId: s.discordUserId || (typeof old("discordUserId") === "string" ? old("discordUserId") : "") }));
  store.flush();
  kv.set(doneKey, "1");
  return { migrated: true, summary: `${items.length} planned class(es), ${watchCodes.length} watch(es)`, items: items.length };
}
