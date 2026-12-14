// Shared formatting for views.
import { formatRange, formatTime } from "../core/time.mjs";
import { meetingSummary, meetingsOf } from "../core/schedule.mjs";
import { getState } from "../app/store.mjs";

export const timeStyle = () => getState().settings.timeStyle || "12h";
export const fmtTime = (t, compact = false) => formatTime(t, { style: timeStyle(), compact });
export const fmtRange = (a, b, compact = true) => formatRange(a, b, { style: timeStyle(), compact });
/** Short range for calendar blocks: "12:45–2:15" (the axis shows am/pm). */
export function fmtBlockRange(a, b) {
  const short = (t) => { const [h, m] = String(t).split(":").map(Number); if (timeStyle() === "24h") return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`; return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""}`; };
  return `${short(a)}–${short(b)}`;
}
export const fmtMeetings = (offering) => meetingSummary(offering, (a, b) => fmtRange(a, b)) || "Schedule TBA";

export function profName(value) {
  const name = String(value || "").trim();
  if (!name || /^tba$/i.test(name)) return "Professor TBA";
  return name.toLowerCase().replace(/(^|[\s,.'-])([a-zà-ÿ])/g, (m, a, b) => a + b.toUpperCase());
}

export function roomText(offering) {
  const meetings = meetingsOf(offering);
  if (!meetings.length) return "";
  if (meetings.every((m) => m.online)) return "Online";
  const rooms = [...new Set(meetings.filter((m) => !m.online).map((m) => m.room).filter(Boolean))];
  return rooms.join(", ") + (meetings.some((m) => m.online) ? " + online" : "");
}

export function slotsState(offering) {
  const capacity = Number(offering.capacity) || 0;
  const slots = Number(offering.slots) || 0;
  if (!capacity) return { cls: "", text: "Slots unknown", pct: 0 };
  const pct = Math.max(0, Math.min(100, ((capacity - slots) / capacity) * 100));
  if (slots <= 0) return { cls: "full", text: "Full", pct: 100 };
  return { cls: slots <= 5 ? "low" : "", text: `${slots} of ${capacity} open`, pct };
}

export const colorVars = (index) => (index === undefined || index === null ? "" : `--bg:var(--c${index}-bg);--edge:var(--c${index}-edge);--ink:var(--c${index}-ink);`);

export function initials(name) {
  const parts = String(name || "").replace(/,/g, " ").split(/\s+/).filter(Boolean);
  return (parts[0]?.[0] || "?").toUpperCase() + (parts[1]?.[0] || "").toUpperCase();
}

export function countdownText(ms) {
  if (ms <= 0) return "now";
  const total = Math.floor(ms / 1000);
  const d = Math.floor(total / 86400), h = Math.floor(total / 3600) % 24, m = Math.floor(total / 60) % 60, s = total % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return d ? `${d}d ${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(h)}:${pad(m)}:${pad(s)}`;
}
