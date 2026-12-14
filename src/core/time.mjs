// Time helpers. Asia/Manila is UTC+8 with no daylight saving, so Philippine
// time is computed from UTC directly and never from the PC's time zone.
const MANILA_OFFSET_MS = 8 * 3600 * 1000;

export function toMinutes(value) {
  const match = String(value ?? "").match(/^(\d{1,2}):(\d{2})/);
  return match ? Number(match[1]) * 60 + Number(match[2]) : NaN;
}

export function fromMinutes(total) {
  const minutes = ((Math.round(total) % 1440) + 1440) % 1440;
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

export function formatTime(value, { style = "12h", compact = false } = {}) {
  const minutes = typeof value === "number" ? value : toMinutes(value);
  if (!Number.isFinite(minutes)) return "";
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (style === "24h") return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
  const suffix = hours >= 12 ? "PM" : "AM";
  const twelve = hours % 12 || 12;
  if (compact && mins === 0) return `${twelve}${suffix.toLowerCase()}`;
  return compact ? `${twelve}:${String(mins).padStart(2, "0")}${suffix.toLowerCase()}` : `${twelve}:${String(mins).padStart(2, "0")} ${suffix}`;
}

export function formatRange(start, end, opts) {
  return `${formatTime(start, opts)}–${formatTime(end, opts)}`;
}

/** Current instant corrected by the portal server's clock offset. */
export function serverNow(serverOffsetMs = 0) {
  return new Date(Date.now() + (Number(serverOffsetMs) || 0));
}

/** Calendar fields of an instant in Philippine time. */
export function manilaParts(date) {
  const shifted = new Date(date.getTime() + MANILA_OFFSET_MS);
  return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth(), day: shifted.getUTCDate(), weekday: shifted.getUTCDay(), hours: shifted.getUTCHours(), minutes: shifted.getUTCMinutes(), seconds: shifted.getUTCSeconds() };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function formatManila(date, { withTime = true, withWeekday = true } = {}) {
  const value = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(value.getTime())) return "";
  const p = manilaParts(value);
  const day = `${withWeekday ? WEEKDAYS[p.weekday] + " " : ""}${p.day} ${MONTHS[p.month]}`;
  return withTime ? `${day}, ${formatTime(p.hours * 60 + p.minutes)}` : day;
}

/** "2026-12-20T09:00" typed as Philippine time -> ISO string with +08:00. */
export function manilaInputToIso(value) {
  const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  return match ? `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:00+08:00` : "";
}

/** ISO instant -> "YYYY-MM-DDTHH:MM" in Philippine time (for datetime-local inputs). */
export function isoToManilaInput(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const p = manilaParts(date);
  const pad = (n) => String(n).padStart(2, "0");
  return `${p.year}-${pad(p.month + 1)}-${pad(p.day)}T${pad(p.hours)}:${pad(p.minutes)}`;
}

export function countdownParts(targetIso, nowMs = Date.now()) {
  const target = new Date(targetIso).getTime();
  const totalMs = target - nowMs;
  const past = totalMs <= 0;
  const remaining = Math.max(0, totalMs);
  return {
    totalMs,
    past,
    days: Math.floor(remaining / 86400000),
    hours: Math.floor(remaining / 3600000) % 24,
    minutes: Math.floor(remaining / 60000) % 60,
    seconds: Math.floor(remaining / 1000) % 60,
    ms: remaining % 1000
  };
}

export function relativeTime(iso, nowMs = Date.now()) {
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return "";
  const diff = Math.round((nowMs - then) / 1000);
  if (diff < 45) return "just now";
  if (diff < 3600) return `${Math.round(diff / 60)} min ago`;
  if (diff < 86400) return `${Math.round(diff / 3600)} h ago`;
  return `${Math.round(diff / 86400)} d ago`;
}
