// Plan operations. A plan belongs to ONE target term. Items are courses the
// student wants next term; an item has a chosen section once placed.
import { findConflicts, totalUnits } from "./schedule.mjs";

let counter = 0;
const uid = () => `${Date.now().toString(36)}${(counter++).toString(36)}`;

export function createPlan(name = "Plan A") {
  const now = new Date().toISOString();
  return { id: uid(), name, items: [], createdAt: now, updatedAt: now };
}

const touch = (plan, items) => ({ ...plan, items, updatedAt: new Date().toISOString() });

export function addCourse(plan, course) {
  if (plan.items.some((i) => i.courseCreationId === String(course.courseCreationId))) return plan;
  return touch(plan, [...plan.items, { courseCreationId: String(course.courseCreationId), code: course.code, name: course.name || "", sectionCreationId: "", section: "", backups: [] }]);
}

export function addItem(plan, offering) {
  const existing = plan.items.find((i) => i.courseCreationId === String(offering.courseCreationId));
  if (existing) return swapSection(plan, offering.courseCreationId, offering);
  return touch(plan, [...plan.items, { courseCreationId: String(offering.courseCreationId), code: offering.code, name: offering.name || "", sectionCreationId: String(offering.sectionCreationId), section: offering.section, backups: [] }]);
}

export function removeItem(plan, courseCreationId) {
  return touch(plan, plan.items.filter((i) => i.courseCreationId !== String(courseCreationId)));
}

export function swapSection(plan, courseCreationId, offering) {
  return touch(plan, plan.items.map((i) => {
    if (i.courseCreationId !== String(courseCreationId)) return i;
    const backups = (i.backups || []).filter((b) => b.sectionCreationId !== String(offering.sectionCreationId));
    return { ...i, sectionCreationId: String(offering.sectionCreationId), section: offering.section, backups };
  }));
}

export function unplace(plan, courseCreationId) {
  return touch(plan, plan.items.map((i) => (i.courseCreationId === String(courseCreationId) ? { ...i, sectionCreationId: "", section: "" } : i)));
}

export function setBackups(plan, courseCreationId, backups) {
  return touch(plan, plan.items.map((i) => (i.courseCreationId === String(courseCreationId) ? { ...i, backups: backups.filter((b) => b.sectionCreationId !== i.sectionCreationId).slice(0, 5) } : i)));
}

export function toggleBackup(plan, courseCreationId, offering) {
  const item = plan.items.find((i) => i.courseCreationId === String(courseCreationId));
  if (!item) return plan;
  const id = String(offering.sectionCreationId);
  const has = (item.backups || []).some((b) => b.sectionCreationId === id);
  return setBackups(plan, courseCreationId, has ? item.backups.filter((b) => b.sectionCreationId !== id) : [...(item.backups || []), { sectionCreationId: id, section: offering.section }]);
}

export function moveBackup(plan, courseCreationId, from, to) {
  const item = plan.items.find((i) => i.courseCreationId === String(courseCreationId));
  if (!item) return plan;
  const list = [...(item.backups || [])];
  const [moved] = list.splice(from, 1);
  if (!moved) return plan;
  list.splice(Math.max(0, Math.min(list.length, to)), 0, moved);
  return setBackups(plan, courseCreationId, list);
}

/** Map plan items to live offerings; stale section ids fall back to code + section label. */
export function resolvePlan(plan, offeringsById, offeringsByCourse) {
  const offerings = [];
  const missing = [];
  for (const item of plan.items) {
    if (!item.sectionCreationId && !item.section) continue;
    let offering = offeringsById.get(`${item.courseCreationId}-${item.sectionCreationId}`);
    if (!offering && offeringsByCourse) offering = (offeringsByCourse.get(item.courseCreationId) || []).find((o) => String(o.section).toUpperCase() === String(item.section).toUpperCase());
    if (offering) offerings.push(offering); else missing.push(item);
  }
  return { offerings, missing };
}

/** Placed items in the enlistment shape (PlanItem in BRIDGE_API). */
export function toEnlistItems(plan, savedIds = new Set()) {
  return plan.items.filter((i) => i.sectionCreationId && !savedIds.has(i.courseCreationId)).map((i) => ({ courseCreationId: i.courseCreationId, sectionCreationId: i.sectionCreationId, code: i.code, section: i.section, backups: (i.backups || []).map((b) => ({ sectionCreationId: b.sectionCreationId, section: b.section })) }));
}

export function diffAgainstSaved(planOfferings, savedOfferings) {
  const savedCourse = new Map(savedOfferings.map((o) => [String(o.code).toUpperCase(), o]));
  const planCourse = new Map(planOfferings.map((o) => [String(o.code).toUpperCase(), o]));
  const keep = savedOfferings;
  const add = planOfferings.filter((o) => !savedCourse.has(String(o.code).toUpperCase()));
  const changed = planOfferings.filter((o) => { const s = savedCourse.get(String(o.code).toUpperCase()); return s && String(s.section).toUpperCase() !== String(o.section).toUpperCase(); });
  const notInPlan = savedOfferings.filter((o) => !planCourse.has(String(o.code).toUpperCase()));
  return { keep, add, changed, notInPlan };
}

export function validatePlan(planOfferings, savedOfferings = [], { maxUnits = 0 } = {}) {
  const all = [...savedOfferings, ...planOfferings.filter((o) => !savedOfferings.some((s) => String(s.code).toUpperCase() === String(o.code).toUpperCase()))];
  const conflicts = findConflicts(all);
  const units = totalUnits(all);
  const fullSections = planOfferings.filter((o) => Number(o.capacity) > 0 && !(o.slots > 0));
  const overCap = maxUnits > 0 && units > maxUnits;
  const warnings = [];
  if (conflicts.length) warnings.push(`${conflicts.length} time conflict${conflicts.length > 1 ? "s" : ""}`);
  if (overCap) warnings.push(`${units} units is over your ${maxUnits}-unit limit`);
  if (fullSections.length) warnings.push(`${fullSections.length} section${fullSections.length > 1 ? "s are" : " is"} full right now`);
  return { ok: !conflicts.length && !overCap, conflicts, units, overCap, fullSections, warnings };
}

export function createHistory(limit = 100) {
  const past = [];
  const future = [];
  return {
    push(state) { past.push(state); if (past.length > limit) past.shift(); future.length = 0; },
    undo(current) { if (!past.length) return null; future.push(current); return past.pop(); },
    redo(current) { if (!future.length) return null; past.push(current); return future.pop(); },
    get canUndo() { return past.length > 0; },
    get canRedo() { return future.length > 0; },
    clear() { past.length = 0; future.length = 0; }
  };
}
