// Share codes: a whole plan in one pasteable line, no server involved.
// "AP1-" + base64url(deflate-raw(JSON)). The code carries course and section
// ids for one term plus their labels, so a friend's ArcherPlan can rebuild
// the plan against its own catalog (or fall back to codes in another term).

const PREFIX = "AP1-";
const CODE_RE = /AP1-[A-Za-z0-9_-]{16,8000}/;
export const MAX_ITEMS = 40;

const str = (value, max) => String(value ?? "").replace(/[\u0000-\u001f]/g, "").trim().slice(0, max);

/** Compact payload for a plan (plus classes already saved in Archers Hub, if given). */
export function sharePayload(plan, { termId = "", termName = "", from = "", saved = [] } = {}) {
  const items = [];
  const seen = new Set();
  const push = (cid, code, sid, section, backups = []) => {
    const key = String(cid || code).toUpperCase();
    if (!key || seen.has(key) || items.length >= MAX_ITEMS) return;
    seen.add(key);
    const row = [String(cid || ""), String(code || ""), String(sid || ""), String(section || "")];
    if (backups.length) row.push(backups.slice(0, 5).map((b) => [String(b.sectionCreationId), String(b.section || "")]));
    items.push(row);
  };
  for (const o of saved) push(o.courseCreationId, o.code, o.sectionCreationId, o.section);
  for (const i of plan.items || []) push(i.courseCreationId, i.code, i.sectionCreationId, i.section, i.backups || []);
  return { v: 1, t: String(termId), tn: str(termName, 60), n: str(plan.name, 40), f: str(from, 30), i: items };
}

function toBase64Url(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function fromBase64Url(text) {
  const b64 = text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
async function pipe(bytes, stream) {
  const res = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await res.arrayBuffer());
}

export async function encodeShare(payload) {
  const json = new TextEncoder().encode(JSON.stringify(payload));
  return PREFIX + toBase64Url(await pipe(json, new CompressionStream("deflate-raw")));
}

/** First share code inside any text (a Discord message, a sentence…), or "". */
export const findShareCode = (text) => (String(text || "").match(CODE_RE) || [""])[0];

/** Decodes and validates a share code; throws a readable Error when it isn't one. */
export async function decodeShare(text) {
  const code = findShareCode(text);
  if (!code) throw new Error("That isn't an ArcherPlan share code.");
  let data;
  try {
    const bytes = await pipe(fromBase64Url(code.slice(PREFIX.length)), new DecompressionStream("deflate-raw"));
    if (bytes.length > 200000) throw new Error("too big");
    data = JSON.parse(new TextDecoder().decode(bytes));
  } catch { throw new Error("This share code is damaged. Ask for it again."); }
  if (!data || data.v !== 1 || !Array.isArray(data.i)) throw new Error("This share code is from a newer ArcherPlan. Update first.");
  const items = data.i.slice(0, MAX_ITEMS).filter(Array.isArray).map((row) => ({
    courseCreationId: str(row[0], 24),
    code: str(row[1], 20).toUpperCase(),
    sectionCreationId: str(row[2], 24),
    section: str(row[3], 12),
    backups: (Array.isArray(row[4]) ? row[4] : []).slice(0, 5).filter(Array.isArray).map((b) => ({ sectionCreationId: str(b[0], 24), section: str(b[1], 12) }))
  })).filter((i) => i.courseCreationId || i.code);
  return { termId: str(data.t, 24), termName: str(data.tn, 60), name: str(data.n, 40), from: str(data.f, 30), items };
}

/**
 * Matches shared items against the local catalog.
 * sameTerm: keep section picks; otherwise only the courses carry over (sections differ per term).
 * Returns [{ item, offering, status: "placed" | "course-only" | "section-gone" | "not-offered" }].
 */
export function resolveShared(shared, { sameTerm = true, courseById, courseByCode, byId, byCourse } = {}) {
  return shared.items.map((s) => {
    const course = courseById?.(s.courseCreationId) || courseByCode?.(s.code) || null;
    const cid = String(course?.courseCreationId || s.courseCreationId);
    const base = { courseCreationId: cid, code: course?.code || s.code, name: course?.name || "", sectionCreationId: "", section: "", backups: [] };
    if (!course) return { item: sameTerm ? { ...base, sectionCreationId: s.sectionCreationId, section: s.section, backups: s.backups } : base, offering: null, status: "not-offered" };
    if (!sameTerm || (!s.sectionCreationId && !s.section)) return { item: base, offering: null, status: "course-only" };
    const list = byCourse?.(cid) || [];
    const offering = byId?.(`${cid}-${s.sectionCreationId}`) || list.find((o) => String(o.section).toUpperCase() === s.section.toUpperCase()) || null;
    if (!offering) return { item: base, offering: null, status: "section-gone" };
    const backups = s.backups.filter((b) => list.some((o) => String(o.sectionCreationId) === b.sectionCreationId || String(o.section).toUpperCase() === b.section.toUpperCase()));
    return { item: { ...base, sectionCreationId: String(offering.sectionCreationId), section: offering.section, backups }, offering, status: "placed" };
  });
}

/** "DELA CRUZ, JUAN MIGUEL" / "Juan Dela Cruz" -> "Juan" (first name only goes into a code). */
export function firstName(full) {
  const text = String(full || "").trim();
  if (!text) return "";
  const given = text.includes(",") ? text.split(",")[1] : text;
  const word = given.trim().split(/\s+/)[0] || "";
  return word ? word[0].toUpperCase() + word.slice(1).toLowerCase() : "";
}
