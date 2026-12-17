// Compact Mon–Sat week used by ArcherBot drafts and the Enlisted tab.
import { html, plural } from "../ui/dom.mjs";
import { fmtRange, colorVars } from "./format.mjs";
import { toMinutes } from "../core/time.mjs";

const WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const LEGEND = { muted: "Already saved", add: "Adding", remove: "Removing" };

/**
 * layers: [{ offerings, tone: "color" | "muted" | "add" | "remove" }]. "color"
 * blocks get one colour per course (stable by index across layers).
 */
export function weekGrid(layers, { height = 128 } = {}) {
  const blocks = [];
  let colorIndex = 0;
  for (const layer of layers) {
    for (const o of layer.offerings || []) {
      const color = layer.tone === "color" || layer.tone === "add" ? colorIndex++ % 8 : null;
      for (const m of o.meetings || []) if (WEEK.includes(m.day)) blocks.push({ day: m.day, s: toMinutes(m.start), e: toMinutes(m.end), online: !!m.online, code: o.code, section: o.section, tone: layer.tone, color });
    }
  }
  if (!blocks.length) return "";
  const lo = Math.floor(Math.min(...blocks.map((b) => b.s), 9 * 60) / 60) * 60;
  const hi = Math.ceil(Math.max(...blocks.map((b) => b.e), 15 * 60) / 60) * 60;
  const pct = (t) => ((t - lo) / (hi - lo)) * 100;
  const days = WEEK.filter((d) => d !== "Sat" || blocks.some((b) => b.day === "Sat"));
  const tones = new Set(blocks.map((b) => b.tone));
  const shown = blocks.filter((b) => b.tone !== "muted" && b.tone !== "remove");
  return html`<div class="bot-week" style="--cols:${days.length};--mw-h:${height}px">
    ${days.map((d) => html`<div class="mw-day"><span class="mw-label">${d}</span><div class="mw-col">${blocks.filter((b) => b.day === d).map((b) => html`<i class="mw-block ${b.tone === "color" ? "" : b.tone} ${b.online ? "online" : ""}" style="top:${pct(b.s).toFixed(1)}%;height:${(pct(b.e) - pct(b.s)).toFixed(1)}%;${b.color === null ? "" : colorVars(b.color)}" title="${b.code} ${b.section}${b.online ? " · online" : ""}${b.tone === "remove" ? " · removing" : b.tone === "add" ? " · adding" : ""}"></i>`)}</div></div>`)}
  </div>
  <div class="mw-legend"><span>${fmtRange(`${String(lo / 60).padStart(2, "0")}:00`, `${String(hi / 60).padStart(2, "0")}:00`)}</span><span class="spacer"></span>
    ${shown.some((b) => b.online) ? html`<span><i class="sw online"></i>Online</span>` : ""}${shown.some((b) => !b.online) ? html`<span><i class="sw"></i>On-site</span>` : ""}
    ${[...tones].filter((t) => LEGEND[t]).map((t) => html`<span><i class="sw ${t}"></i>${LEGEND[t]}</span>`)}</div>`;
}

export const daysSummary = (offerings) => {
  const days = new Set();
  for (const o of offerings) for (const m of o.meetings || []) if (!m.online) days.add(m.day);
  return days.size ? `${plural(days.size, "day")} on campus` : "";
};
