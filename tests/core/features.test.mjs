// Plan search scope, advanced filters, search watches and ArcherEye matching.
import { test } from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { buildIndex, search } from "../../src/core/search.mjs";
import { snapshot, diffSnapshots, refreshScope, latestByWatch, describeChange } from "../../src/core/watch.mjs";
import { aggregate, buildRatings, nameCandidates, ratingTone } from "../../src/core/ratings.mjs";
import { remainingCurriculum, resolveFilters, activeCount, describeFilters, EMPTY_FILTERS } from "../../src/app/filters.mjs";
import { synthCatalog } from "./fixtures/synth.mjs";

const off = (id, code, meetings, extra = {}) => ({ id, code, name: `${code} course`, courseCreationId: code, sectionCreationId: id, section: id, credits: 3, modality: "F2F", professor: "SANTOS, ANA", meetings: meetings.map(([day, start, end, online = false]) => ({ day, start, end, online })), capacity: 30, slots: 5, ...extra });

const curriculumData = { courses: [
  { code: "CCPROG1", status: "passed" }, { code: "CCPROG2", status: "not-taken" }, { code: "GEMATMW", status: "failed" }, { code: "LCFAITH", status: "registered" }, { code: "CSMATH2", status: "not-taken" }
] };

test("filters: remaining curriculum is not-taken + failed; scope limits search and tags failed", () => {
  const remaining = remainingCurriculum(curriculumData);
  assert.deepEqual([...remaining.entries()].sort(), [["CCPROG2", "not-taken"], ["CSMATH2", "not-taken"], ["GEMATMW", "failed"]]);
  const index = buildIndex({ offerings: ["CCPROG1", "CCPROG2", "GEMATMW", "LCFAITH", "HUMAART"].map((c, i) => off(`s${i}`, c, [["Mon", "09:00", "10:30"]])) });
  const mine = search(index, "", { filters: resolveFilters(EMPTY_FILTERS, { curriculum: remaining }) });
  assert.deepEqual(mine.courses.map((r) => r.course.code).sort(), ["CCPROG2", "GEMATMW"]);
  assert.equal(mine.courses.find((r) => r.course.code === "GEMATMW").status, "failed");
  const all = search(index, "", { filters: resolveFilters({ ...EMPTY_FILTERS, scope: "all" }, { curriculum: remaining }) });
  assert.equal(all.courses.length, 5);
  // No curriculum loaded yet: the scope can't hide everything.
  assert.equal(search(index, "", { filters: resolveFilters(EMPTY_FILTERS, { curriculum: new Map() }) }).courses.length, 5);
});

test("filters: online, professor, section, only-days, time window, slots, fits my plan", () => {
  const placed = [off("p1", "MINE", [["Tue", "09:00", "10:30"]])];
  const offerings = [
    off("A1", "AAA", [["Mon", "09:00", "10:30"]], { section: "S11" }),
    off("A2", "AAA", [["Tue", "09:15", "10:45", true]], { section: "X22", modality: "Online", professor: "REYES, JOSE" }),
    off("A3", "AAA", [["Sat", "13:00", "16:00"]], { section: "S13", slots: 0 }),
    off("A4", "AAA", [["Mon", "18:00", "19:30"], ["Thu", "18:00", "19:30"]], { section: "S14" })
  ];
  const index = buildIndex({ offerings });
  const run = (f) => search(index, "", { filters: resolveFilters({ ...EMPTY_FILTERS, scope: "all", ...f }, { placed }) }).courses.flatMap((r) => r.offerings.map((o) => o.id)).sort();
  assert.deepEqual(run({ modality: "online" }), ["A2"]);
  assert.deepEqual(run({ professor: "reyes" }), ["A2"]);
  assert.deepEqual(run({ section: "s1" }), ["A1", "A3", "A4"]);
  assert.deepEqual(run({ days: ["Mon", "Thu"] }), ["A1", "A4"]);
  assert.deepEqual(run({ earliest: "09:00", latest: "17:00" }), ["A1", "A2", "A3"]);
  assert.deepEqual(run({ slots: "open" }), ["A1", "A2", "A4"]);
  assert.deepEqual(run({ slots: "full" }), ["A3"]);
  assert.deepEqual(run({ fits: true }), ["A1", "A3", "A4"]);
  assert.equal(activeCount({ ...EMPTY_FILTERS, modality: "online", fits: true }), 2);
  assert.equal(describeFilters({ ...EMPTY_FILTERS, modality: "online", professor: "Reyes", slots: "open" }, "prog"), "prog · online · prof Reyes · open");
});

test("watch: a search watch reports a full class that opens, not as a new section", () => {
  const watches = [{ id: "s", kind: "search", label: "online", query: "", filters: { ...EMPTY_FILTERS, scope: "all", modality: "online", slots: "open" } }];
  const resolve = (f) => resolveFilters(f, {});
  const before = buildIndex({ offerings: [off("o1", "AAA", [["Mon", "09:00", "10:00", true]], { modality: "Online", slots: 0 }), off("f1", "BBB", [["Mon", "09:00", "10:00"]])] });
  const after = buildIndex({ offerings: [off("o1", "AAA", [["Mon", "09:00", "10:00", true]], { modality: "Online", slots: 4 }), off("f1", "BBB", [["Mon", "09:00", "10:00"]]), off("o2", "BBB", [["Fri", "09:00", "10:00", true]], { modality: "Online" })] });
  const changes = diffSnapshots(snapshot(watches, before, resolve), snapshot(watches, after, resolve), watches);
  assert.deepEqual(changes.map((c) => `${c.kind}:${c.offeringId}`).sort(), ["new-section:o2", "slots-opened:o1"]);
  assert.deepEqual(refreshScope(watches, after, resolve), ["AAA", "BBB"]);
  const recent = changes.map((c, i) => ({ ...c, at: `2027-01-0${i + 1}` }));
  assert.equal(latestByWatch(recent).get("s").offeringId, recent[0].offeringId);
  assert.match(describeChange(changes.find((c) => c.kind === "slots-opened")), /opened · 4 slots/);
});

test("watch: a courses list watch covers every listed course", () => {
  const index = buildIndex({ offerings: [off("1", "A", [["Mon", "09:00", "10:00"]]), off("2", "B", [["Tue", "09:00", "10:00"]]), off("3", "C", [["Wed", "09:00", "10:00"]])] });
  const watches = [{ id: "l", kind: "courses", label: "list", courses: [{ courseCreationId: "A", code: "A" }, { courseCreationId: "", code: "C" }] }];
  assert.deepEqual(Object.keys(snapshot(watches, index).l).sort(), ["1", "3"]);
});

const review = (id, last, first, extra = {}) => ({ review_id: `${id}-${Math.random()}`, professor_id: id, prof_last_name: last, prof_first_name: first, prof_tag: `${first}-${last}`.toLowerCase().replace(/\s+/g, "-"), course_code: "CCPROG1", retakability: "True", dl_attainable: true, lenient: "False", workload: "Medium", created_at: "2026-01-01", ...extra });

test("ratings: aggregate string/boolean flags into percentages and a workload mode", () => {
  const rows = [review("p1", "NG", "VINCENT ANTONIO  SANTOS"), review("p1", "NG", "VINCENT ANTONIO  SANTOS", { retakability: false, workload: "High", course_code: "CSMATH2" }), review("p1", "NG", "VINCENT ANTONIO  SANTOS", { lenient: true })];
  const [p] = aggregate(rows);
  assert.equal(p.reviews, 3);
  assert.equal(p.again, 67);
  assert.equal(p.attainable, 100);
  assert.equal(p.lenient, 33);
  assert.equal(p.workload, "Medium");
  assert.deepEqual(p.courses, { CCPROG1: 2, CSMATH2: 1 });
  assert.equal(ratingTone(p), "mid");
});

test("ratings: Archers Hub names match in either order, compound surnames, initials; ambiguity stays unmatched", () => {
  const rows = [
    review("ng", "NG", "VINCENT ANTONIO  SANTOS"), review("kng", "NG", "KENNETH  SO"),
    review("dc", "DELA CRUZ", "NOELLE LESLIE  GARDO"), review("ms", "SANTOS", "MARILOU CRUZ"),
    review("t1", "TAN", "JOSE"), review("t2", "TAN", "JOSE MARI"), review("solo", "VILLANUEVA", "RAMON")
  ];
  const r = buildRatings(rows);
  const id = (name) => r.match(name)?.id || null;
  assert.equal(id("NG, VINCENT ANTONIO S."), "ng");
  assert.equal(id("Vincent Antonio Ng"), "ng");
  assert.equal(id("NG, KENNETH"), "kng");
  assert.equal(id("NG"), null, "two professors named Ng");
  assert.equal(id("DELA CRUZ, NOELLE"), "dc");
  assert.equal(id("Noelle Leslie Dela Cruz"), "dc");
  assert.equal(id("SANTOS, M."), "ms");
  assert.equal(id("SANTOS, PEDRO"), null, "different person with the same surname");
  assert.equal(id("VILLANUEVA"), "solo", "only one Villanueva");
  assert.equal(id("TBA"), null);
  assert.equal(id("TAN, JOSE MARI"), "t2", "the fuller match wins");
  assert.deepEqual(nameCandidates("DELA CRUZ, JUAN").map((c) => c.key), ["DELACRUZ"]);
});

test("ratings: building + matching a realistic mirror is fast", () => {
  const { offerings } = synthCatalog({ courses: 1300, seed: 5 });
  const rows = [];
  for (let i = 0; i < 2500; i++) rows.push(review(`p${i % 900}`, `LAST${i % 900}`, `GIVEN${i % 900} MIDDLE`));
  const t0 = performance.now();
  const r = buildRatings(rows);
  for (const o of offerings) r.match(o.professor);
  const ms = performance.now() - t0;
  assert.equal(r.count, 900);
  assert.ok(ms < 400, `took ${ms.toFixed(0)} ms`);
});
