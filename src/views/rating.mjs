// ArcherEye rating chip + detail popover, shared by every section list.
import { html, icon, plural } from "../ui/dom.mjs";
import * as S from "../app/store.mjs";
import { archerEyeUrl, ratingTone } from "../core/ratings.mjs";
import { profName } from "./format.mjs";

/** Compact "would take again" chip for a teacher, or "" when ArcherEye has no match. */
export function ratingChip(professor, courseCode = "") {
  const p = S.profInfo(professor);
  if (!p) return "";
  const value = p.again === null ? "–" : `${p.again}%`;
  return html`<button class="rating ${ratingTone(p)}" data-rating="${professor}" data-course="${courseCode}" title="Would take again · ${plural(p.reviews, "review")} on ArcherEye" aria-label="ArcherEye: ${value} would take again, ${plural(p.reviews, "review")}">${value}<span class="rating-n">${p.reviews}</span></button>`;
}

function metric(label, value) {
  if (value === null || value === undefined) return "";
  return html`<div class="rp-metric"><span>${label}</span><span class="rp-bar"><i style="width:${value}%"></i></span><span class="num">${value}%</span></div>`;
}

let open = null;
function closePopover() { open?.remove(); open = null; }

function showPopover(chip) {
  closePopover();
  const p = S.profInfo(chip.dataset.rating);
  if (!p) return;
  const code = String(chip.dataset.course || "").toUpperCase().replace(/\s+/g, "");
  const forCourse = code ? p.courses[code] || 0 : 0;
  const pop = document.createElement("div");
  pop.className = "popover rating-pop";
  pop.setAttribute("role", "dialog");
  pop.setAttribute("aria-label", "ArcherEye rating");
  pop.innerHTML = String(html`<div class="rp-head"><strong>${profName(chip.dataset.rating)}</strong><span>${plural(p.reviews, "review")}${forCourse ? ` · ${forCourse} for ${code}` : ""}</span></div>
    <div class="rp-metrics">${metric("Would take again", p.again)}${metric("Lenient", p.lenient)}${metric("DL attainable", p.attainable)}${p.workload ? html`<div class="rp-metric"><span>Workload</span><span class="rp-word">${p.workload}</span></div>` : ""}</div>
    <a class="btn sm" href="${archerEyeUrl(p)}" target="_blank" rel="noopener">${icon("external", "sm")} ArcherEye</a>`);
  document.body.append(pop);
  const r = chip.getBoundingClientRect();
  const w = pop.offsetWidth, h = pop.offsetHeight;
  pop.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, r.right - w))}px`;
  pop.style.top = `${r.bottom + 6 + h > innerHeight - 8 ? Math.max(8, r.top - h - 6) : r.bottom + 6}px`;
  open = pop;
}

// One capture-phase listener: the chip lives inside clickable rows.
if (typeof document !== "undefined") {
  document.addEventListener("click", (event) => {
    const chip = event.target.closest?.("[data-rating]");
    if (chip) { event.preventDefault(); event.stopPropagation(); if (open && open.__for === chip) closePopover(); else { showPopover(chip); if (open) open.__for = chip; } return; }
    if (open && !open.contains(event.target)) closePopover();
  }, true);
  document.addEventListener("keydown", (event) => { if (event.key === "Escape" && open) { event.stopPropagation(); closePopover(); } }, true);
  addEventListener("resize", closePopover);
  document.addEventListener("scroll", closePopover, true);
}
