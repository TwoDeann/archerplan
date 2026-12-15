// Watches: say when a watched class gains slots or a new section appears.
// Watch = { id, kind: "course"|"courses"|"search", label, createdAt,
//           courseCreationId?, code?                  (course)
//           courses?: [{ courseCreationId, code }]    (courses)
//           query?, filters?                          (search; see app/filters.mjs) }
// Snapshots and diffs run over the whole local catalog, so courses that weren't
// refreshed this round never look "removed".
import { search } from "./search.mjs";

const IMPORTANT = new Set(["new-section", "slots-opened", "slots-added"]);
export const isImportant = (change) => IMPORTANT.has(change.kind);

/** Offerings a watch covers. `resolve(filters)` turns stored filters into search filters. */
export function matchingOfferings(watch, index, resolve = (f) => f || {}) {
  if (!index) return [];
  if (watch.kind === "course" || watch.kind === "courses") {
    const wanted = watch.kind === "course" ? [{ courseCreationId: watch.courseCreationId, code: watch.code }] : watch.courses || [];
    const out = [];
    for (const w of wanted) {
      const entry = (w.courseCreationId && index.byId.get(String(w.courseCreationId))) || index.entries.find((e) => String(e.course.code).toUpperCase() === String(w.code || "").toUpperCase());
      if (entry) out.push(...entry.offerings);
    }
    return out;
  }
  if (watch.kind === "search") {
    // Slot filters are ignored here: a full class that opens up must stay in view to be reported.
    const filters = { ...resolve(watch.filters || {}), slots: "", openOnly: false };
    return search(index, watch.query || "", { limit: 100000, filters }).courses.flatMap((r) => r.offerings);
  }
  return [];
}

/** Course ids worth refreshing live for a set of watches (capped). */
export function refreshScope(watches, index, resolve, cap = 60) {
  const ids = [];
  const seen = new Set();
  const add = (id) => { const key = String(id || ""); if (key && !seen.has(key) && ids.length < cap) { seen.add(key); ids.push(key); } };
  for (const w of watches) {
    if (w.kind === "course") add(w.courseCreationId);
    if (w.kind === "courses") (w.courses || []).forEach((c) => add(c.courseCreationId));
  }
  for (const w of watches) if (w.kind === "search") for (const o of matchingOfferings(w, index, resolve)) add(o.courseCreationId);
  return ids;
}

export function snapshot(watches, index, resolve) {
  const out = {};
  for (const watch of watches) {
    out[watch.id] = Object.fromEntries(matchingOfferings(watch, index, resolve).map((o) => [o.id, { slots: Number(o.slots) || 0, capacity: Number(o.capacity) || 0, code: o.code, section: o.section, professor: o.professor, courseCreationId: String(o.courseCreationId || "") }]));
  }
  return out;
}

export function diffSnapshots(previous, next, watches) {
  const changes = [];
  for (const watch of watches) {
    const before = previous?.[watch.id];
    const after = next?.[watch.id] || {};
    if (!before) continue; // first look: nothing to compare yet
    for (const [id, now] of Object.entries(after)) {
      const was = before[id];
      const base = { watchId: watch.id, label: watch.label, offeringId: id, ...now };
      if (!was) changes.push({ ...base, kind: "new-section" });
      else if (was.slots <= 0 && now.slots > 0) changes.push({ ...base, kind: "slots-opened", delta: now.slots });
      else if (now.capacity > was.capacity) changes.push({ ...base, kind: "slots-added", delta: now.capacity - was.capacity });
      else if (was.slots > 0 && now.slots <= 0) changes.push({ ...base, kind: "slots-filled" });
    }
    for (const [id, was] of Object.entries(before)) if (!after[id]) changes.push({ watchId: watch.id, label: watch.label, offeringId: id, kind: "removed", ...was });
  }
  return changes;
}

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
export function describeChange(c) {
  const what = `${c.code} ${c.section}`;
  switch (c.kind) {
    case "new-section": return `New section ${what}${c.slots > 0 ? ` · ${plural(c.slots, "slot")}` : ""}`;
    case "slots-opened": return `${what} opened · ${plural(c.slots, "slot")}`;
    case "slots-added": return `${what} +${plural(c.delta, "slot")}`;
    case "slots-filled": return `${what} is full`;
    case "removed": return `${what} removed`;
    default: return what;
  }
}

export function discordPayload(changes, { userId = "", termName = "" } = {}) {
  const valid = /^\d{6,20}$/.test(String(userId || ""));
  const important = changes.filter(isImportant);
  return {
    content: `${valid && important.length ? `<@${userId}> ` : ""}ArcherPlan: ${plural(changes.length, "update")} in your watchlist${termName ? ` for ${termName}` : ""}.`,
    embeds: changes.slice(0, 10).map((c) => ({ title: `${c.code} ${c.section}`, description: `${describeChange(c)}${c.professor ? ` · ${c.professor}` : ""}`, color: isImportant(c) ? 0x2f9e6b : 0x9aa3a0, fields: [{ name: "Slots", value: `${c.slots}/${c.capacity || "?"}`, inline: true }] })),
    allowed_mentions: valid ? { users: [String(userId)] } : { parse: [] }
  };
}

/** Latest important change per watch, for "updated 5m ago · +3 slots". */
export function latestByWatch(recent = []) {
  const out = new Map();
  for (const c of recent) if (isImportant(c) && !out.has(c.watchId)) out.set(c.watchId, c);
  return out;
}
