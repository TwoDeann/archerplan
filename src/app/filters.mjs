// Search filters shared by the planner's search, the advanced search sheet
// and search-based watches. Stored filters are plain JSON; `resolveFilters`
// turns them into what core/search.mjs understands.
import { conflictsWith } from "../core/schedule.mjs";
import { analyzeProgress } from "../core/progress.mjs";

export const EMPTY_FILTERS = Object.freeze({ scope: "curriculum", modality: "", professor: "", section: "", days: [], earliest: "", latest: "", slots: "", fits: false });

/**
 * Curriculum courses still needed: code -> "not-taken" | "failed" | "locked"
 * ("locked" = a prerequisite isn't met yet; see core/progress.mjs).
 */
export function remainingCurriculum(curriculumData, analysis = null) {
  const out = new Map();
  const a = analysis || (curriculumData ? analyzeProgress(curriculumData) : null);
  if (!a) return out;
  for (const c of [...a.available, ...a.locked]) out.set(c.code, c.state === "locked" ? "locked" : c.status === "failed" ? "failed" : "not-taken");
  return out;
}

/**
 * @param {object} f stored filters (EMPTY_FILTERS shape)
 * @param {{ curriculum?: Map<string,string>, placed?: object[] }} ctx
 */
export function resolveFilters(f = {}, { curriculum = null, placed = [] } = {}) {
  const out = {};
  if (f.scope !== "all" && curriculum?.size) { out.curriculum = curriculum; out.curriculumMode = "only"; }
  if (f.modality) out.modality = f.modality;
  if (f.professor) out.professor = f.professor;
  if (f.section) out.section = f.section;
  if (f.days?.length) out.onlyDays = f.days;
  if (f.earliest) out.earliest = f.earliest;
  if (f.latest) out.latest = f.latest;
  if (f.slots) out.slots = f.slots;
  if (f.fits && placed.length) {
    out.test = (o) => conflictsWith(o, placed.filter((p) => String(p.courseCreationId) !== String(o.courseCreationId))).length === 0;
  }
  return out;
}

/** How many filters differ from the defaults (for the filter button badge). */
export function activeCount(f = {}) {
  let n = 0;
  if (f.modality) n++;
  if (f.professor) n++;
  if (f.section) n++;
  if (f.days?.length) n++;
  if (f.earliest || f.latest) n++;
  if (f.slots) n++;
  if (f.fits) n++;
  return n;
}

/** Short human label for a saved search, e.g. "Online · prof Santos · open". */
export function describeFilters(f = {}, query = "") {
  const parts = [];
  if (query) parts.push(query);
  if (f.scope === "all") parts.push("all courses");
  if (f.modality) parts.push({ online: "online", f2f: "on-site", hybrid: "hybrid" }[f.modality] || f.modality);
  if (f.professor) parts.push(`prof ${f.professor}`);
  if (f.section) parts.push(f.section.toUpperCase());
  if (f.days?.length) parts.push(f.days.join(" "));
  if (f.earliest) parts.push(`after ${f.earliest}`);
  if (f.latest) parts.push(`before ${f.latest}`);
  if (f.slots === "open") parts.push("open");
  if (f.slots === "full") parts.push("full");
  if (f.fits) parts.push("fits my plan");
  return parts.join(" · ") || "My curriculum";
}
