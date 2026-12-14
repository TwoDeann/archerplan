// Schedule primitives: meetings, conflicts, loads, gaps, calendar layout.
import { toMinutes } from "./time.mjs";

export const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const DAY_NAMES = { Mon: "Monday", Tue: "Tuesday", Wed: "Wednesday", Thu: "Thursday", Fri: "Friday", Sat: "Saturday", Sun: "Sunday" };

export function meetingsOf(offering) {
  return (offering?.meetings || []).filter((m) => DAYS.includes(m.day) && Number.isFinite(toMinutes(m.start)) && toMinutes(m.end) > toMinutes(m.start));
}

export function meetingsOverlap(a, b) {
  return a.day === b.day && toMinutes(a.start) < toMinutes(b.end) && toMinutes(b.start) < toMinutes(a.end);
}

/** Every pair of different offerings whose meetings overlap. */
export function findConflicts(offerings) {
  const conflicts = [];
  const list = offerings.filter(Boolean);
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      if (list[i].id === list[j].id) continue;
      for (const a of meetingsOf(list[i])) {
        const hit = meetingsOf(list[j]).find((b) => meetingsOverlap(a, b));
        if (hit) {
          conflicts.push({ a: list[i].id, b: list[j].id, day: a.day, start: maxTime(a.start, hit.start), end: minTime(a.end, hit.end) });
          break;
        }
      }
    }
  }
  return conflicts;
}

export function conflictsWith(offering, others) {
  return findConflicts([offering, ...others.filter((o) => o && o.id !== offering.id && o.courseCreationId !== offering.courseCreationId)]).filter((c) => c.a === offering.id || c.b === offering.id);
}

const maxTime = (a, b) => (toMinutes(a) >= toMinutes(b) ? a : b);
const minTime = (a, b) => (toMinutes(a) <= toMinutes(b) ? a : b);

export function totalUnits(offerings) {
  return offerings.reduce((sum, o) => sum + (Number(o?.credits) || 0), 0);
}

export function dayLoad(offerings) {
  const load = Object.fromEntries(DAYS.map((d) => [d, 0]));
  for (const o of offerings) for (const m of meetingsOf(o)) load[m.day] += toMinutes(m.end) - toMinutes(m.start);
  return load;
}

/** Days with at least one face-to-face meeting. */
export function campusDays(offerings) {
  const days = new Set();
  for (const o of offerings) for (const m of meetingsOf(o)) if (!m.online) days.add(m.day);
  return DAYS.filter((d) => days.has(d));
}

export function classDays(offerings) {
  const days = new Set();
  for (const o of offerings) for (const m of meetingsOf(o)) days.add(m.day);
  return DAYS.filter((d) => days.has(d));
}

export function gaps(offerings) {
  const result = [];
  for (const day of DAYS) {
    const blocks = offerings.flatMap((o) => meetingsOf(o).filter((m) => m.day === day)).map((m) => [toMinutes(m.start), toMinutes(m.end)]).sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < blocks.length; i++) {
      const gap = blocks[i][0] - Math.max(...blocks.slice(0, i).map((b) => b[1]));
      if (gap > 0) result.push({ day, startMinutes: blocks[i][0] - gap, endMinutes: blocks[i][0], minutes: gap });
    }
  }
  return result;
}

/** Hours the calendar should show, padded to whole hours. */
export function calendarRange(offerings, { minStart = "07:00", maxEnd = "18:00" } = {}) {
  let start = toMinutes(minStart);
  let end = toMinutes(maxEnd);
  for (const o of offerings) for (const m of meetingsOf(o)) { start = Math.min(start, toMinutes(m.start)); end = Math.max(end, toMinutes(m.end)); }
  return { startMinutes: Math.floor(start / 60) * 60, endMinutes: Math.ceil(end / 60) * 60 };
}

/** Assign side-by-side columns to overlapping blocks within one day. */
export function layoutDay(blocks) {
  const sorted = [...blocks].sort((a, b) => a.startMinutes - b.startMinutes || b.endMinutes - a.endMinutes);
  const out = [];
  let cluster = [];
  let clusterEnd = -1;
  const flush = () => {
    const columns = [];
    for (const block of cluster) {
      let col = columns.findIndex((end) => end <= block.startMinutes);
      if (col === -1) { col = columns.length; columns.push(block.endMinutes); } else columns[col] = block.endMinutes;
      out.push({ ...block, column: col });
    }
    const count = columns.length;
    for (let i = out.length - cluster.length; i < out.length; i++) out[i].columns = count;
    cluster = [];
  };
  for (const block of sorted) {
    if (cluster.length && block.startMinutes >= clusterEnd) flush();
    cluster.push(block);
    clusterEnd = Math.max(clusterEnd, block.endMinutes);
  }
  if (cluster.length) flush();
  return out;
}

/** Short human text for meetings: "Mon & Thu · 9:15–10:45am". */
export function meetingSummary(offering, formatRange) {
  const groups = new Map();
  for (const m of meetingsOf(offering)) {
    const key = `${m.start}-${m.end}`;
    if (!groups.has(key)) groups.set(key, { start: m.start, end: m.end, days: [] });
    groups.get(key).days.push(m.day);
  }
  return [...groups.values()].map((g) => `${g.days.join(" ")} ${formatRange ? formatRange(g.start, g.end) : `${g.start}-${g.end}`}`).join(" · ");
}
