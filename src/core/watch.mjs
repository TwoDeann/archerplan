// Watch evaluation: compare catalog snapshots and report what changed.
// Watch = { id, kind: "course"|"class"|"search", code?, courseCreationId?, sectionCreationId?, query?, label }
import { buildIndex, search } from "./search.mjs";

export function matchingOfferings(watch, offerings, index) {
  if (watch.kind === "class") return offerings.filter((o) => `${o.courseCreationId}-${o.sectionCreationId}` === `${watch.courseCreationId}-${watch.sectionCreationId}`);
  if (watch.kind === "course") return offerings.filter((o) => (watch.courseCreationId ? String(o.courseCreationId) === String(watch.courseCreationId) : String(o.code).toUpperCase() === String(watch.code).toUpperCase()));
  if (watch.kind === "search") return search(index || buildIndex({ offerings }), watch.query || "", { limit: 500, filters: watch.filters || {} }).courses.flatMap((r) => r.offerings);
  return [];
}

export function snapshot(offerings, watches) {
  const index = watches.some((w) => w.kind === "search") ? buildIndex({ offerings }) : null;
  const out = {};
  for (const watch of watches) {
    out[watch.id] = Object.fromEntries(matchingOfferings(watch, offerings, index).map((o) => [o.id, { slots: Number(o.slots) || 0, capacity: Number(o.capacity) || 0, code: o.code, section: o.section, professor: o.professor }]));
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
      if (!was) changes.push({ watchId: watch.id, label: watch.label, kind: "new-section", ...now });
      else if (was.slots <= 0 && now.slots > 0) changes.push({ watchId: watch.id, label: watch.label, kind: "slots-opened", ...now });
      else if (was.slots > 0 && now.slots <= 0) changes.push({ watchId: watch.id, label: watch.label, kind: "slots-filled", ...now });
    }
    for (const [id, was] of Object.entries(before)) if (!after[id]) changes.push({ watchId: watch.id, label: watch.label, kind: "removed", ...was });
  }
  return changes;
}

const KIND_TEXT = { "new-section": "New section", "slots-opened": "Slots opened", "slots-filled": "Now full", removed: "Section removed" };
export const describeChange = (c) => `${KIND_TEXT[c.kind] || c.kind}: ${c.code} ${c.section}${c.kind === "slots-opened" || c.kind === "new-section" ? ` (${c.slots} slot${c.slots === 1 ? "" : "s"})` : ""}`;

export function discordPayload(changes, { userId = "", termName = "" } = {}) {
  const valid = /^\d{6,20}$/.test(String(userId || ""));
  const important = changes.filter((c) => c.kind !== "slots-filled" && c.kind !== "removed");
  return {
    content: `${valid && important.length ? `<@${userId}> ` : ""}ArcherPlan: ${changes.length} change${changes.length === 1 ? "" : "s"} in your watched classes${termName ? ` for ${termName}` : ""}.`,
    embeds: changes.slice(0, 10).map((c) => ({ title: `${c.code} ${c.section}`, description: `${KIND_TEXT[c.kind]}${c.professor ? ` · ${c.professor}` : ""}`, color: c.kind === "slots-opened" || c.kind === "new-section" ? 0x2f9e6b : 0x9aa3a0, fields: [{ name: "Slots", value: `${c.slots}/${c.capacity || "?"}`, inline: true }] })),
    allowed_mentions: valid ? { users: [String(userId)] } : { parse: [] }
  };
}
