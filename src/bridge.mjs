// Bridge client for the native host API (docs/rework/BRIDGE_API.md).
// HTTP JSON for requests, Server-Sent Events for pushes. The per-launch token
// is injected into index.html by the host.

const tokenMeta = typeof document !== "undefined" ? document.querySelector('meta[name="archerplan-token"]') : null;
let token = tokenMeta?.getAttribute("content") || "";

export function setToken(value) { token = value; }

export class BridgeError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export async function request(path, { method = "GET", body, timeoutMs = 30000, signal, keepalive = false } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException("timeout", "TimeoutError")), timeoutMs);
  const onAbort = () => controller.abort(signal.reason);
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    const response = await fetch(path, {
      method,
      headers: { "Content-Type": "application/json", "X-ArcherPlan-Token": token },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
      keepalive,
      signal: controller.signal
    });
    const text = await response.text();
    let data;
    try { data = text ? JSON.parse(text) : {}; } catch { data = { ok: false, status: "bad-response", message: "ArcherPlan's helper sent an unreadable answer." }; }
    if (!response.ok && data.ok === undefined) data = { ok: false, status: `http-${response.status}`, message: data.message || `Request failed (${response.status})` };
    return data;
  } catch (error) {
    if (controller.signal.aborted && !signal?.aborted) return { ok: false, status: "timeout", message: "ArcherPlan's helper took too long to answer." };
    if (signal?.aborted) return { ok: false, status: "aborted", message: "Cancelled." };
    return { ok: false, status: "offline", message: "Can't reach ArcherPlan's helper. Restart ArcherPlan if this keeps happening." };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

const q = (params) => {
  const usp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") usp.set(k, String(v));
  const s = usp.toString();
  return s ? `?${s}` : "";
};

export const api = {
  health: () => request("/api/health", { timeoutMs: 5000 }),
  loadState: () => request("/api/storage", { timeoutMs: 8000 }),
  saveState: (state, { keepalive = false } = {}) => request("/api/storage", { method: "POST", body: state, keepalive, timeoutMs: 15000 }),
  session: () => request("/api/session", { timeoutMs: 20000 }),
  signIn: () => request("/api/session/sign-in", { method: "POST", body: {} }),
  addAccount: () => request("/api/session/add-account", { method: "POST", body: {} }),
  selectAccount: (profileKey) => request("/api/session/select", { method: "POST", body: { profileKey } }),
  signOut: () => request("/api/session/sign-out", { method: "POST", body: {} }),
  forgetAccount: (profileKey) => request("/api/session/forget", { method: "POST", body: { profileKey } }),
  openPortal: (page = "dashboard") => request("/api/portal/open", { method: "POST", body: { page } }),
  terms: (force = false) => request(`/api/terms${q({ force: force ? 1 : "" })}`, { timeoutMs: 40000 }),
  curriculum: (force = false) => request(`/api/curriculum${q({ force: force ? 1 : "" })}`, { timeoutMs: 60000 }),
  catalog: (term) => request(`/api/catalog${q({ term })}`, { timeoutMs: 60000 }),
  indexCatalog: (term, { courseIds, priority, force } = {}) => request("/api/catalog/index", { method: "POST", body: { term, courseIds, priority, force } }),
  course: (term, course, fresh = false) => request(`/api/catalog/course${q({ term, course, fresh: fresh ? 1 : "" })}`, { timeoutMs: 60000 }),
  clearCache: () => request("/api/cache/clear", { method: "POST", body: {} }),
  window: (term) => request(`/api/enlistment/window${q({ term })}`, { timeoutMs: 20000 }),
  saved: (term) => request(`/api/enlistment/saved${q({ term })}`, { timeoutMs: 20000 }),
  preview: (term, items) => request("/api/enlistment/preview", { method: "POST", body: { term, items }, timeoutMs: 90000 }),
  // change = { remove: [courseCreationId], expect: [enlisted classes the student reviewed] }
  save: (term, items, change) => request("/api/enlistment/save", { method: "POST", body: { term, items, confirm: true, ...(change || {}) }, timeoutMs: 180000 }),
  autoJob: (term) => request(`/api/enlistment/auto${q({ term })}`),
  arm: (term, items, opensAt, closesAt) => request("/api/enlistment/auto/arm", { method: "POST", body: { term, items, opensAt: opensAt || undefined, closesAt: closesAt || undefined } }),
  disarm: (term) => request("/api/enlistment/auto/disarm", { method: "POST", body: { term } }),
  archerEye: (refresh = false) => request(`/api/archereye${q({ refresh: refresh ? 1 : "" })}`, { timeoutMs: 60000 }),
  refreshCourses: (term, courseIds) => request("/api/catalog/refresh", { method: "POST", body: { term, courseIds }, timeoutMs: 150000 }),
  archerBot: (messages, context) => request("/api/archerbot", { method: "POST", body: { mode: "command", messages, context }, timeoutMs: 35000 }),
  archerBotSearch: (queries) => request("/api/archerbot", { method: "POST", body: { mode: "search", queries }, timeoutMs: 20000 }),
  archerBotAnswer: (question, chunkIds) => request("/api/archerbot", { method: "POST", body: { mode: "answer", question, chunkIds }, timeoutMs: 35000 }),
  notify: (title, message) => request("/api/notify", { method: "POST", body: { title, message }, timeoutMs: 5000 }),
  update: () => request("/api/update", { timeoutMs: 5000 }),
  checkUpdate: () => request("/api/update/check", { method: "POST", body: {}, timeoutMs: 20000 }),
  installUpdate: () => request("/api/update/install", { method: "POST", body: {}, timeoutMs: 10000 }),
  discordTest: (webhookUrl, content, allowed_mentions) => request("/api/discord/test", { method: "POST", body: { webhookUrl, content, allowed_mentions } }),
  discordNotify: (payload) => request("/api/discord/notify", { method: "POST", body: payload }),
  parseFlowchart: (fileName, contentType, data) => request("/api/flowchart/parse", { method: "POST", body: { fileName, contentType, data }, timeoutMs: 120000 })
};

/**
 * Server-Sent Events with automatic reconnect (capped exponential backoff).
 * `EventSourceImpl` is injectable for tests.
 */
export function connectEvents({ EventSourceImpl = globalThis.EventSource, onStatus = () => {}, baseDelay = 500, maxDelay = 10000 } = {}) {
  const handlers = new Map();
  let source = null;
  let attempts = 0;
  let closed = false;
  let timer = null;
  const types = () => [...handlers.keys()];
  const dispatch = (type, raw) => {
    let data = raw;
    try { data = JSON.parse(raw); } catch { }
    for (const fn of handlers.get(type) || []) { try { fn(data); } catch (error) { console.error(error); } }
  };
  const bound = new Set();
  const bind = (type) => {
    if (!source || bound.has(type)) return;
    bound.add(type);
    source.addEventListener(type, (event) => dispatch(type, event.data));
  };
  const open = () => {
    if (closed || !EventSourceImpl) return;
    bound.clear();
    source = new EventSourceImpl(`/api/events?token=${encodeURIComponent(token)}`);
    source.addEventListener("hello", () => { attempts = 0; onStatus("open"); });
    for (const type of types()) bind(type);
    source.onerror = () => {
      onStatus("reconnecting");
      source?.close();
      source = null;
      if (closed) return;
      const delay = Math.min(maxDelay, baseDelay * 2 ** attempts++);
      timer = setTimeout(open, delay);
    };
  };
  open();
  return {
    on(type, fn) {
      if (!handlers.has(type)) handlers.set(type, new Set());
      handlers.get(type).add(fn);
      bind(type);
      return () => handlers.get(type)?.delete(fn);
    },
    close() { closed = true; clearTimeout(timer); source?.close(); },
    get attempts() { return attempts; }
  };
}
