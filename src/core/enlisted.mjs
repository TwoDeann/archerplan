// Enlisted classes (what Archers Hub has saved) and staged changes to them.
// Pure: used by the Enlisted view and the store, tested in Node.
//
// Changes are staged per term as { add: [Item], remove: [courseCreationId] }.
// An added item whose course is already enlisted is a section change.
// Nothing reaches Archers Hub until the student confirms; the request then
// carries the enlisted list they reviewed (expect), so any change made in the
// meantime stops the save instead of being overwritten.
import { findConflicts, totalUnits } from "./schedule.mjs";

const str = (v) => String(v ?? "");
export const courseKey = (o) => str(o.courseCreationId) || `code:${str(o.code).toUpperCase()}`;
export const enlistedKey = (r) => (r.courseCreationId && r.sectionCreationId ? `${r.courseCreationId}|${r.sectionCreationId}` : `${str(r.code).toUpperCase()}|${str(r.section).toUpperCase()}`);

export const emptyChanges = () => ({ add: [], remove: [] });
export function normalizeChanges(c) {
  return {
    add: Array.isArray(c?.add) ? c.add.filter((i) => i && i.courseCreationId && (i.sectionCreationId || i.section)) : [],
    remove: Array.isArray(c?.remove) ? [...new Set(c.remove.map(str).filter(Boolean))] : []
  };
}

/** Same classes in the same sections? */
export function sameEnlisted(a = [], b = []) {
  const x = new Set(a.map(enlistedKey));
  const y = new Set(b.map(enlistedKey));
  return x.size === y.size && [...x].every((k) => y.has(k));
}

/** What changed between two reads of the enlisted list (by course). */
export function diffEnlisted(prev = [], next = []) {
  const before = new Map(prev.map((r) => [courseKey(r), r]));
  const after = new Map(next.map((r) => [courseKey(r), r]));
  const gone = [...before.entries()].filter(([k]) => !after.has(k)).map(([, r]) => r);
  const added = [...after.entries()].filter(([k]) => !before.has(k)).map(([, r]) => r);
  const moved = [...after.entries()].filter(([k, r]) => before.has(k) && enlistedKey(before.get(k)) !== enlistedKey(r)).map(([k, r]) => ({ from: before.get(k), to: r }));
  return { gone, added, moved, any: gone.length + added.length + moved.length > 0 };
}

/** Item shape the host expects (PlanItem). */
export function toItem(offering, { backups = [], change = false } = {}) {
  return { courseCreationId: str(offering.courseCreationId), sectionCreationId: str(offering.sectionCreationId), code: offering.code || "", section: offering.section || "", name: offering.name || "", backups: backups.map((b) => ({ sectionCreationId: str(b.sectionCreationId), section: b.section || "" })), ...(change ? { change: true } : {}) };
}

export function stageAdd(changes, offering, opts = {}) {
  const c = normalizeChanges(changes);
  const item = toItem(offering, opts);
  return { add: [...c.add.filter((i) => str(i.courseCreationId) !== item.courseCreationId), item], remove: c.remove.filter((id) => id !== item.courseCreationId) };
}
export function unstageAdd(changes, courseCreationId) {
  const c = normalizeChanges(changes);
  return { ...c, add: c.add.filter((i) => str(i.courseCreationId) !== str(courseCreationId)) };
}
export function stageRemove(changes, courseCreationId) {
  const c = normalizeChanges(changes);
  const id = str(courseCreationId);
  return { add: c.add.filter((i) => str(i.courseCreationId) !== id), remove: c.remove.includes(id) ? c.remove : [...c.remove, id] };
}
export function unstageRemove(changes, courseCreationId) {
  const c = normalizeChanges(changes);
  return { ...c, remove: c.remove.filter((id) => id !== str(courseCreationId)) };
}

/**
 * Everything the Enlisted view and the confirm dialog show.
 * resolve(item) -> live offering for a staged item (for meetings/units), or null.
 */
export function buildChangeSet(enlisted = [], changes, resolve = () => null) {
  const c = normalizeChanges(changes);
  const byCourse = new Map(enlisted.map((r) => [str(r.courseCreationId), r]));
  const removeSet = new Set(c.remove.filter((id) => byCourse.has(id)));
  const add = [];
  const change = [];
  for (const item of c.add) {
    const offering = resolve(item) || null;
    const current = byCourse.get(str(item.courseCreationId));
    if (current && !removeSet.has(str(item.courseCreationId))) {
      if (enlistedKey(current) === enlistedKey(item)) continue; // same section: nothing to do
      change.push({ item: { ...item, change: true }, offering, from: current });
    } else if (!current) add.push({ item, offering });
  }
  const changedIds = new Set(change.map((x) => str(x.item.courseCreationId)));
  const keep = enlisted.filter((r) => !removeSet.has(str(r.courseCreationId)) && !changedIds.has(str(r.courseCreationId)));
  const remove = enlisted.filter((r) => removeSet.has(str(r.courseCreationId)));
  const after = [...keep, ...change.map((x) => x.offering || x.item), ...add.map((x) => x.offering || x.item)];
  const timed = after.filter((o) => Array.isArray(o.meetings));
  const conflicts = findConflicts(timed);
  const units = (list) => totalUnits(list);
  return {
    keep, remove, add, change,
    count: add.length + change.length + remove.length,
    unitsBefore: units(enlisted),
    unitsAfter: units(after),
    after,
    conflicts,
    leavesNothing: enlisted.length > 0 && after.length === 0
  };
}

/** Request body for /api/enlistment/save. Adds and section changes are items; expect = what was reviewed. */
export function toRequest(set, enlisted) {
  return {
    items: [...set.add.map((x) => x.item), ...set.change.map((x) => x.item)].map(({ name, ...item }) => item),
    remove: set.remove.map((r) => str(r.courseCreationId)),
    expect: enlisted.map((r) => ({ courseCreationId: str(r.courseCreationId), sectionCreationId: str(r.sectionCreationId), code: r.code || "", section: r.section || "" }))
  };
}

/** Plain summary of a save result for the UI. */
export function describeResult(res) {
  const rows = Array.isArray(res?.results) ? res.results : [];
  const done = (r) => ["saved", "removed"].includes(r.status);
  const added = rows.filter((r) => r.action !== "remove" && r.action !== "change" && r.status === "saved");
  const changed = rows.filter((r) => r.action === "change" && r.status === "saved");
  const removed = rows.filter((r) => r.action === "remove" && r.status === "removed");
  const failed = rows.filter((r) => !done(r) && !["already-enlisted", "not-enlisted"].includes(r.status));
  const verify = res?.verify || null;
  return { ok: !!res?.ok, added, changed, removed, failed, verify, lost: verify?.missing || [], forced: res?.forced || [] };
}
