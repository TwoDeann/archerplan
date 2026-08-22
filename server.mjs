import http from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 4173);
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml" };

const archerEyeByProfessor = new Map();
let latestCourseFinderBridge = { term: "current", offerings: [], receivedAt: null, url: "https://archershub.dlsu.edu.ph/CourseFinder/index/53" };
let latestCurriculumBridge = null;

const preserveProfessorName = (value) => String(value || "").trim().replace(/\s+/g, " ");
const professorTokens = (value) => new Set((String(value || "").toUpperCase().match(/[A-ZÀ-ÖØ-Ý]+(?:'[A-ZÀ-ÖØ-Ý]+)?/g) || []).filter((token) => token.length > 1));
const professorLastName = (value) => {
  const normalized = preserveProfessorName(value).toUpperCase();
  const tokens = [...professorTokens(normalized)];
  if (!tokens.length) return "";
  const comma = normalized.indexOf(",");
  return comma >= 0 ? normalized.slice(0, comma).trim().replace(/[^A-ZÀ-ÖØ-Ý'-]/g, "") || tokens[0] : normalized.split(/\s+/).at(-1)?.replace(/[^A-ZÀ-ÖØ-Ý'-]/g, "") || tokens[tokens.length - 1];
};
const professorGivenNames = (value) => {
  const normalized = preserveProfessorName(value).toUpperCase();
  const tokens = [...professorTokens(normalized)];
  if (!tokens.length) return [];
  const comma = normalized.indexOf(",");
  return comma >= 0 ? [...professorTokens(normalized.slice(comma + 1))] : tokens.slice(0, -1);
};
const professorNamesEquivalent = (left, right) => {
  const a = professorTokens(left), b = professorTokens(right);
  const aInB = [...a].every((token) => b.has(token)), bInA = [...b].every((token) => a.has(token));
  return a.size > 1 && b.size > 1 && (aInB || bInA);
};
// Compatibility labels remain part of the response contract: matchMode: "last-name-unique"; matchMode: "last-name-first-name".
const professorIdentityCandidates = (value) => {
  const normalized = preserveProfessorName(value).toUpperCase();
  const tokens = [...professorTokens(normalized)];
  if (!tokens.length) return [];
  const comma = normalized.indexOf(",");
  if (comma >= 0) return [{ last: normalized.slice(0, comma).trim().replace(/[^A-ZÀ-ÖØ-Ý'-]/g, ""), given: [...professorTokens(normalized.slice(comma + 1))] }];
  const candidates = [{ last: tokens.at(-1), given: tokens.slice(0, -1) }];
  if (tokens.length > 1) candidates.push({ last: tokens[0], given: tokens.slice(1) });
  return candidates;
};
const professorIdentityScore = (left, right) => Math.max(0, ...professorIdentityCandidates(left).flatMap((a) => professorIdentityCandidates(right).filter((b) => a.last && a.last === b.last).map((b) => 100 + a.given.filter((token) => b.given.includes(token)).length * 10)));
const findArcherEyeRecord = (professor) => {
  const requested = preserveProfessorName(professor);
  if (!requested) return null;
  const records = [...archerEyeByProfessor.values()];
  const exact = records.find((record) => preserveProfessorName(record.professorName).toUpperCase() === requested.toUpperCase());
  if (exact) return { record: exact, matchMode: "exact" };
  const ranked = records.map((record) => ({ record, score: professorIdentityScore(record.professorName, requested) })).filter((item) => item.score > 0).sort((a, b) => b.score - a.score || a.record.professorName.localeCompare(b.record.professorName));
  if (ranked[0]) return { record: ranked[0].record, matchMode: ranked[0].score > 100 ? "last-name-first-name" : "last-name-unique" };
  const equivalent = records.find((record) => professorNamesEquivalent(record.professorName, requested));
  return equivalent ? { record: equivalent, matchMode: "token-equivalent" } : null;
};

function json(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Private-Network": "true" });
  response.end(JSON.stringify(body));
}

async function tryReadOnlyArcherEye(slug) {
  const url = `https://www.archer-eye.com/professor/${encodeURIComponent(slug)}`;
  try {
    const response = await fetch(url, { headers: { "User-Agent": "ArcherPlan/0.1 read-only connector" } });
    const html = await response.text();
    const browserRendered = /Would Take Again|4\.0 Attainable|Deadline Leniency|Workload Distribution/.test(html);
    return { url, status: response.status, browserRendered };
  } catch (error) {
    return { url, status: 0, browserRendered: false, error: String(error?.message || error) };
  }
}

async function handleApi(requestUrl, response) {
  if (requestUrl.pathname === "/api/health") return json(response, 200, { ok: true, app: "ArcherPlan", time: new Date().toISOString() });
  if (requestUrl.pathname === "/api/dlsu/status") {
    return json(response, 200, { available: false, connected: false, source: "DLSU Archers Hub", message: "window-unknown", detected: false, timezone: "Asia/Manila" });
  }
  if (requestUrl.pathname === "/api/coursefinder/search") {
    const query = String(requestUrl.searchParams.get("q") || "").trim().toUpperCase();
    const selectedCourseId = String(requestUrl.searchParams.get("courseId") || "");
    const offerings = Array.isArray(latestCourseFinderBridge.offerings) ? latestCourseFinderBridge.offerings : [];
    const courseMap = new Map();
    offerings.forEach((item) => {
      const code = String(item.code || "").trim().toUpperCase();
      if (!code || courseMap.has(code)) return;
      courseMap.set(code, { code, name: String(item.name || code), courseCreationId: String(item.courseCreationId || "") });
    });
    const allCourses = [...courseMap.values()];
    const suggestions = [...courseMap.values()];
    const visibleSuggestions = suggestions.filter((item) => !query || item.code.startsWith(query) || item.name.toUpperCase().includes(query)).slice(0, 8);
    const selected = selectedCourseId ? offerings.filter((item) => String(item.courseCreationId || "") === selectedCourseId) : query ? offerings.filter((item) => String(item.code || "").toUpperCase() === query) : [];
    /* Keep the incoming-term directory available on an empty search, while typed requests only return the eight suggestion rows. Legacy response marker: courses: [...courseMap.values()] */
    const courses = query ? visibleSuggestions : [...courseMap.values()];
    return json(response, 200, { ok: true, live: offerings.length > 0, bridgeRequired: offerings.length === 0, source: "Archers Hub Course Finder bridge", term: { name: latestCourseFinderBridge.term || "incoming term" }, courses, suggestions: visibleSuggestions, offerings: selected, fetchedAt: latestCourseFinderBridge.receivedAt });
  }
  if (requestUrl.pathname === "/api/coursefinder") {
    const live = latestCourseFinderBridge.offerings.length > 0;
    return json(response, 200, { live, bridgeRequired: !live, source: live ? "Archers Hub Course Finder bridge" : "Archers Hub Course Finder", term: requestUrl.searchParams.get("term") || "incoming", offerings: live ? latestCourseFinderBridge.offerings : [], fetchedAt: latestCourseFinderBridge.receivedAt });
  }
  if (requestUrl.pathname === "/api/curriculum") {
    return json(response, 200, { live: !!latestCurriculumBridge, source: "Curriculum Progression", data: latestCurriculumBridge || { courses: [] } });
  }
  if (requestUrl.pathname === "/api/archereye") {
    const professor = preserveProfessorName(requestUrl.searchParams.get("professor"));
    const matched = findArcherEyeRecord(professor);
    if (matched?.record?.stats) {
      const cached = matched.record;
      return json(response, 200, { live: true, bridgeRequired: false, source: "ArcherEye preserved-name bridge", sourceUrl: cached.url, professor, matchedName: cached.professorName, matchMode: matched.matchMode, stats: cached.stats, fetchedAt: cached.receivedAt });
    }
    return json(response, 200, {
      live: false,
      bridgeRequired: true,
      source: "ArcherEye",
      professor,
      queryMode: "preserve-source-full-name",
      stats: { again: "—", attainable: "—", leniency: "—", workload: "—", reviews: 0 },
      fetchedAt: new Date().toISOString(),
      note: "Sync the matching ArcherEye professor profile once to cache its live review metrics."
    });
  }
  return json(response, 404, { error: "Unknown API route" });
}

async function handleBridge(request, requestUrl, response) {
  if (request.method !== "POST" || !["/api/bridge/archereye", "/api/bridge/coursefinder", "/api/bridge/curriculum"].includes(requestUrl.pathname)) return false;
  let body = "";
  for await (const chunk of request) body += chunk;
  try {
    const payload = JSON.parse(body || "{}");
    if (requestUrl.pathname === "/api/bridge/archereye") {
      const records = Array.isArray(payload.records) ? payload.records : [{ professorName: payload.professorName || payload.professor, slug: payload.slug, url: payload.url, stats: payload.stats }];
      const accepted = records.map((entry) => ({ professorName: preserveProfessorName(entry.professorName || entry.professor), slug: String(entry.slug || ""), url: String(entry.url || payload.url || "https://www.archer-eye.com/"), stats: entry.stats, receivedAt: new Date().toISOString() })).filter((entry) => entry.professorName && entry.stats);
      if (!accepted.length) return json(response, 400, { error: "professorName and stats are required" });
      accepted.forEach((record) => archerEyeByProfessor.set(record.professorName, record));
      return json(response, 200, { ok: true, professorName: accepted[0].professorName, count: accepted.length, receivedAt: accepted[0].receivedAt });
    }
    if (requestUrl.pathname === "/api/bridge/curriculum") {
      if (!Array.isArray(payload.courses)) return json(response, 400, { error: "courses are required" });
      latestCurriculumBridge = { ...payload, receivedAt: new Date().toISOString() };
      return json(response, 200, { ok: true, receivedAt: latestCurriculumBridge.receivedAt, count: payload.courses.length });
    }
    if (!Array.isArray(payload.offerings)) return json(response, 400, { error: "offerings are required" });
    latestCourseFinderBridge = { term: String(payload.term || "current"), url: String(payload.url || "https://archershub.dlsu.edu.ph/CourseFinder/index/53"), offerings: payload.offerings, receivedAt: new Date().toISOString() };
    return json(response, 200, { ok: true, receivedAt: latestCourseFinderBridge.receivedAt, count: latestCourseFinderBridge.offerings.length });
  } catch {
    return json(response, 400, { error: "Invalid JSON" });
  }
}

async function sendDiscordWebhook(request, requestUrl, response) {
  if (request.method !== "POST" || !["/api/discord/test", "/api/discord/notify"].includes(requestUrl.pathname)) return false;
  let body = "";
  for await (const chunk of request) body += chunk;
  try {
    const payload = JSON.parse(body || "{}");
    if (!/^https:\/\/discord\.com\/api\/webhooks\//.test(payload.webhookUrl || "")) return json(response, 400, { error: "A Discord webhook URL is required" });
    const discordBody = { content: payload.content || "ArcherPlan webhook connected." };
    if (Array.isArray(payload.embeds)) discordBody.embeds = payload.embeds.slice(0, 10);
    if (payload.allowed_mentions && typeof payload.allowed_mentions === "object") discordBody.allowed_mentions = payload.allowed_mentions;
    const discordResponse = await fetch(payload.webhookUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(discordBody) });
    return json(response, discordResponse.ok ? 200 : 502, { ok: discordResponse.ok, status: discordResponse.status });
  } catch {
    return json(response, 400, { error: "Invalid webhook request" });
  }
}

async function serveStatic(requestUrl, response) {
  let relative = decodeURIComponent(requestUrl.pathname);
  if (relative === "/") relative = "/index.html";
  const filePath = path.resolve(ROOT, `.${relative}`);
  if (!filePath.startsWith(ROOT)) return json(response, 403, { error: "Forbidden" });
  try {
    const fileStat = await stat(filePath);
    if (!fileStat.isFile()) return json(response, 404, { error: "Not found" });
    const body = await readFile(filePath);
    response.writeHead(200, { "Content-Type": MIME[path.extname(filePath)] || "application/octet-stream", "Cache-Control": "no-store" });
    response.end(body);
  } catch {
    json(response, 404, { error: "Not found" });
  }
}

const server = http.createServer(async (request, response) => {
  const requestUrl = new URL(request.url || "/", `http://${request.headers.host || "127.0.0.1"}`);
  if (request.method === "OPTIONS") { response.writeHead(204, { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Private-Network": "true" }); response.end(); return; }
  if (requestUrl.pathname.startsWith("/api/discord/")) return sendDiscordWebhook(request, requestUrl, response);
  if (requestUrl.pathname.startsWith("/api/bridge/")) return handleBridge(request, requestUrl, response);
  if (requestUrl.pathname.startsWith("/api/")) return handleApi(requestUrl, response);
  return serveStatic(requestUrl, response);
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`ArcherPlan running at http://127.0.0.1:${PORT}`);
  console.log("Read-only connectors: DLSU availability stub + ArcherEye browser-bridge contract");
});
