import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
const domainUrl = process.env.DOMAIN_PATH ? pathToFileURL(process.env.DOMAIN_PATH) : new URL("../../src/domain.mjs", import.meta.url);
const { classMatches, conflictsFor, countConflicts, formatTime, minutesFromTime, normalizeTime, overlaps, parseCourseSearchQuery } = await import(domainUrl.href);

const base = { id: "base", day: "Mon", start: "08:30", end: "10:00" };
const adjacent = { id: "adjacent", day: "Mon", start: "10:30", end: "11:00" };
const overlap = { id: "overlap", day: "Mon", start: "09:30", end: "10:30" };
const differentDay = { id: "different-day", day: "Tue", start: "09:30", end: "10:30" };
const sameClassMeetingA = { id: "same-class-a", classId: "same-class", day: "Mon", start: "09:00", end: "10:00" };
const sameClassMeetingB = { id: "same-class-b", classId: "same-class", day: "Mon", start: "09:30", end: "10:30" };

assert.equal(minutesFromTime("08:30"), 510);
assert.equal(formatTime("00:05"), "12:05 AM");
assert.equal(formatTime("13:30"), "1:30 PM");
if (typeof normalizeTime === "function") assert.equal(formatTime("1:00 PM"), "1:00 PM");
assert.equal(overlaps(base, overlap), true);
assert.equal(overlaps(base, adjacent), false);
assert.equal(overlaps(base, differentDay), false);
assert.equal(countConflicts([base, overlap, adjacent]), 1);
assert.equal(countConflicts([sameClassMeetingA, sameClassMeetingB]), 0);
if (typeof conflictsFor === "function") {
  const ids = conflictsFor([base, overlap, adjacent]);
  assert.equal(ids.has("base"), true);
  assert.equal(ids.has("overlap"), true);
  assert.equal(ids.has("adjacent"), false);
  assert.equal(conflictsFor([sameClassMeetingA, sameClassMeetingB]).size, 0);
}
assert.deepEqual(parseCourseSearchQuery("GEMATMW Y02"), { raw: "GEMATMW Y02", courseQuery: "gematmw", sectionQuery: "y02" });
assert.equal(classMatches({ code: "GEMATMW", name: "Mathematics", professor: "Faculty TBA", modality: "Online", section: "Y02", days: ["Tue"] }, "GEMATMW Y02"), true);
assert.equal(classMatches({ code: "GEMATMW", name: "Mathematics", professor: "Faculty TBA", modality: "Online", section: "Y03", days: ["Tue"] }, "GEMATMW Y02"), false);
console.log("PASS: domain time formatting and conflict detection");
