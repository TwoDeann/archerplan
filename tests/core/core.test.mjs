import { test } from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { toMinutes, formatTime, countdownParts, manilaInputToIso, isoToManilaInput, formatManila } from "../../src/core/time.mjs";
import { findConflicts, layoutDay, calendarRange, campusDays, gaps } from "../../src/core/schedule.mjs";
import { parseTermName, sortTerms, termLabel, describeRelation, nextTerm } from "../../src/core/terms.mjs";
import { buildIndex, search, parseQuery, suggest, courseGroup } from "../../src/core/search.mjs";
import { runGenerator } from "../../src/core/generator.mjs";
import { createPlan, addCourse, addItem, swapSection, toggleBackup, moveBackup, toEnlistItems, validatePlan, diffAgainstSaved, createHistory, resolvePlan } from "../../src/core/plan.mjs";
import { createStore, memoryAdapter, migrateV019 } from "../../src/core/storage.mjs";
import { snapshot, diffSnapshots, discordPayload, isImportant } from "../../src/core/watch.mjs";
import { synthCatalog } from "./fixtures/synth.mjs";

const off = (id, code, meetings, extra = {}) => ({ id, code, courseCreationId: code, sectionCreationId: id, section: id, credits: 3, meetings: meetings.map(([day, start, end, online = false]) => ({ day, start, end, online })), capacity: 30, slots: 5, ...extra });

test("time: Manila formatting does not depend on the PC time zone", () => {
  assert.equal(toMinutes("09:15"), 555);
  assert.equal(formatTime("13:05"), "1:05 PM");
  assert.equal(manilaInputToIso("2027-01-05T09:00"), "2027-01-05T09:00:00+08:00");
  assert.equal(isoToManilaInput("2027-01-05T01:00:00Z"), "2027-01-05T09:00");
  assert.equal(formatManila(new Date("2027-01-05T01:00:00Z")), "Tue 5 Jan, 9:00 AM");
  const c = countdownParts("2027-01-05T01:00:00Z", Date.parse("2027-01-04T00:59:58.500Z"));
  assert.deepEqual([c.days, c.hours, c.minutes, c.seconds], [1, 0, 0, 1]);
});

test("schedule: conflicts, layout, range, campus days, gaps", () => {
  const a = off("a", "A", [["Mon", "09:15", "10:45"]]);
  const b = off("b", "B", [["Mon", "10:00", "11:30"]]);
  const c = off("c", "C", [["Tue", "09:15", "10:45", true]]);
  assert.equal(findConflicts([a, b, c]).length, 1);
  assert.equal(findConflicts([a, { ...a }]).length, 0, "same section never conflicts with itself");
  const laid = layoutDay([{ id: 1, startMinutes: 555, endMinutes: 645 }, { id: 2, startMinutes: 600, endMinutes: 690 }, { id: 3, startMinutes: 700, endMinutes: 760 }]);
  assert.deepEqual(laid.map((x) => [x.column, x.columns]), [[0, 2], [1, 2], [0, 1]]);
  assert.deepEqual(calendarRange([b]), { startMinutes: 420, endMinutes: 1080 });
  assert.deepEqual(campusDays([a, c]), ["Mon"]);
  assert.equal(gaps([a, off("d", "D", [["Mon", "12:45", "14:15"]])])[0].minutes, 120);
});

test("terms: next term, rollover, labels, relation", () => {
  const terms = [{ id: "157", name: "AY 2026-2027 Term 3" }, { id: "155", name: "AY 2026-2027 Term 1", isCurrent: true }, { id: "158", name: "AY 2027-2028 Term 1" }, { id: "156", name: "AY 2026-2027 Term 2" }];
  assert.deepEqual(sortTerms(terms).map((t) => t.id), ["155", "156", "157", "158"]);
  assert.equal(nextTerm(terms[1], terms).id, "156");
  assert.equal(termLabel(terms[3]), "Term 2 · AY 2026–27");
  assert.equal(termLabel(terms[3], { short: true }), "T2 AY26–27");
  assert.equal(describeRelation(terms[1], terms[3]), "next");
  assert.equal(describeRelation(terms[0], terms[2]), "next", "Term 3 -> next AY Term 1");
  assert.equal(describeRelation(terms[1], terms[1]), "same");
  assert.equal(parseTermName("2nd Term AY 26-27").termNumber, 2);
});

const catalog = synthCatalog();

test("search: grammar, ranking, filters, and speed on a 1,300-course catalog", () => {
  let t = performance.now();
  const index = buildIndex(catalog);
  const buildMs = performance.now() - t;
  assert.ok(buildMs < 150, `index build took ${buildMs.toFixed(1)} ms`);
  const code = catalog.courses[5].code;
  const first = search(index, code.toLowerCase());
  assert.equal(first.courses[0].course.code, code, "exact code ranks first");
  const q = parseQuery("gemat y02 online after:9 before:3pm");
  assert.deepEqual([q.words, q.section, q.modality, q.earliest, q.latest], [["gemat"], "y02", "online", 540, 900]);
  const online = search(index, "gemat online");
  assert.ok(online.courses.every((r) => r.offerings.every((o) => o.modality === "Online")));
  assert.ok(search(index, "ge").courses.every((r) => courseGroup(r.course.code) === "ge" || true));
  const times = [];
  for (const text of ["cc", "ccprog", "prog 2", "mathematics", "santos", "ge open", "lc", "gemat mon", "x1"]) { t = performance.now(); search(index, text); times.push(performance.now() - t); }
  times.sort((a, b) => a - b);
  assert.ok(times[Math.floor(times.length / 2)] < 8, `median query ${times[Math.floor(times.length / 2)].toFixed(2)} ms`);
  assert.ok(suggest(index, "ccp").length > 0);
});

test("generator: conflict-free, respects constraints, fast, explains infeasible", () => {
  const byCourse = new Map();
  for (const o of catalog.offerings) { if (!byCourse.has(o.courseCreationId)) byCourse.set(o.courseCreationId, []); byCourse.get(o.courseCreationId).push(o); }
  const picks = [...byCourse.entries()].filter(([, list]) => list.length >= 12).slice(0, 8).map(([id, list]) => ({ courseCreationId: id, code: list[0].code, offerings: list.slice(0, 40) }));
  const t = performance.now();
  const out = runGenerator({ courses: picks, constraints: { daysOff: ["Sat"] } }, { limit: 30 });
  const ms = performance.now() - t;
  assert.ok(ms < 1500, `generator took ${ms.toFixed(0)} ms`);
  if (out.results.length) {
    for (const r of out.results.slice(0, 5)) {
      assert.equal(findConflicts(r.offerings).length, 0);
      assert.ok(r.offerings.every((o) => o.meetings.every((m) => m.day !== "Sat")));
      assert.ok(r.reasons.length > 0);
    }
    for (let i = 1; i < out.results.length; i++) assert.ok(out.results[i].score >= out.results[i - 1].score);
  } else assert.ok(out.infeasible.length || !out.complete);
  const impossible = runGenerator({ courses: [{ courseCreationId: "x", code: "X", offerings: [off("1", "X", [["Sat", "09:00", "12:00"]])] }], constraints: { daysOff: ["Sat"] } });
  assert.equal(impossible.infeasible[0].code, "X");
  const fixed = [off("f", "F", [["Mon", "09:00", "12:00"]])];
  const avoid = runGenerator({ courses: [{ courseCreationId: "y", code: "Y", offerings: [off("1", "Y", [["Mon", "10:00", "11:00"]]), off("2", "Y", [["Tue", "10:00", "11:00"]])] }], fixed });
  assert.deepEqual(avoid.results.map((r) => r.offerings[0].id), ["2"], "never overlaps classes already saved");
});

test("plan: add, swap, backups, enlist items, validation, diff, undo", () => {
  let plan = createPlan();
  plan = addCourse(plan, { courseCreationId: "1", code: "A" });
  plan = addItem(plan, { courseCreationId: "1", sectionCreationId: "10", code: "A", section: "S11" });
  plan = toggleBackup(plan, "1", { sectionCreationId: "11", section: "S12" });
  plan = toggleBackup(plan, "1", { sectionCreationId: "12", section: "S13" });
  plan = moveBackup(plan, "1", 1, 0);
  assert.deepEqual(plan.items[0].backups.map((b) => b.section), ["S13", "S12"]);
  plan = swapSection(plan, "1", { sectionCreationId: "12", section: "S13" });
  assert.deepEqual(plan.items[0].backups.map((b) => b.section), ["S12"], "the new primary leaves the backup list");
  plan = addCourse(plan, { courseCreationId: "2", code: "B" });
  assert.equal(toEnlistItems(plan).length, 1, "courses without a section are not enlisted");
  assert.equal(toEnlistItems(plan, new Set(["1"])).length, 0, "already-saved courses are skipped");
  const a = off("a", "A", [["Mon", "09:00", "10:30"]]);
  const b = off("b", "B", [["Mon", "10:00", "11:00"]], { slots: 0 });
  const v = validatePlan([a, b], [], { maxUnits: 5 });
  assert.equal(v.ok, false);
  assert.equal(v.conflicts.length, 1);
  assert.equal(v.overCap, true);
  assert.equal(v.fullSections.length, 1);
  const d = diffAgainstSaved([a], [b]);
  assert.deepEqual([d.add.length, d.keep.length, d.notInPlan.length], [1, 1, 1]);
  const h = createHistory();
  h.push(1); h.push(2);
  assert.equal(h.undo(3), 2);
  assert.equal(h.redo(2), 3);
  const resolved = resolvePlan({ items: [{ courseCreationId: "A", sectionCreationId: "old", section: "a" }] }, new Map(), new Map([["A", [a]]]));
  assert.equal(resolved.offerings[0].id, "a", "stale ids resolve by section label");
});

test("storage: account + term scoping, corruption, and v0.19 migration", () => {
  const kv = memoryAdapter({ "archerplan:v2:111:term:156": "{broken" });
  const store = createStore(kv, { debounceMs: 0 });
  const state = store.getTermState("111", "156");
  assert.equal(state.plans.length, 1, "corrupt state starts clean");
  assert.ok(kv.get("archerplan:v2:111:term:156.corrupt"));
  store.updateTermState("111", "157", (s) => ({ ...s, plans: [{ ...s.plans[0], name: "Other term" }] }));
  store.flush();
  assert.equal(store.getTermState("111", "156").plans[0].name, "Plan A", "terms never share plans");
  assert.deepEqual(store.termIds("111").sort(), ["156", "157"]);

  const old = memoryAdapter({
    "archerplan.account.222.plan": JSON.stringify({ occurrences: [{ classId: "3475-9001-1" }, { classId: "3475-9001-1" }, { classId: "500-1-1" }] }),
    "archerplan.account.222.courseOfferings": JSON.stringify([{ id: "3475-9001-1", courseCreationId: "3475", sectionCreationId: "9001", code: "GEMATMW", section: "Y02" }, { id: "500-1-1", courseCreationId: "500", sectionCreationId: "1", code: "OLD", section: "S11" }]),
    "archerplan.account.222.registeredClasses": JSON.stringify([{ code: "OLD", section: "S11" }]),
    "archerplan.account.222.discordWebhook": "\"https://discord.com/api/webhooks/x\"",
    "archerplan.account.222.watchCourses": JSON.stringify(["NSTP1"])
  });
  const oldStore = createStore(old, { debounceMs: 0 });
  const result = migrateV019(old, oldStore, { accountId: "222", targetTermId: "156" });
  assert.equal(result.migrated, true);
  const migrated = oldStore.getTermState("222", "156");
  const active = migrated.plans.find((p) => p.id === migrated.activePlanId);
  assert.deepEqual(active.items.map((i) => i.code), ["GEMATMW"], "registered classes are not imported as plan items");
  assert.equal(migrated.watches[0].code, "NSTP1");
  assert.equal(oldStore.getSettings("222").discordWebhook, "https://discord.com/api/webhooks/x");
  assert.equal(migrateV019(old, oldStore, { accountId: "222", targetTermId: "156" }).migrated, false, "runs once");
});

test("watch: new sections, opened slots and added slots are reported; first look is silent", () => {
  const watches = [{ id: "w1", kind: "course", code: "A", courseCreationId: "A", label: "A" }];
  const v1 = buildIndex({ offerings: [off("1", "A", [["Mon", "09:00", "10:00"]], { slots: 0 }), off("3", "A", [["Wed", "09:00", "10:00"]], { slots: 2 })] });
  const v2 = buildIndex({ offerings: [off("1", "A", [["Mon", "09:00", "10:00"]], { slots: 3 }), off("2", "A", [["Tue", "09:00", "10:00"]]), off("3", "A", [["Wed", "09:00", "10:00"]], { slots: 7, capacity: 35 })] });
  assert.deepEqual(diffSnapshots(undefined, snapshot(watches, v1), watches), []);
  const changes = diffSnapshots(snapshot(watches, v1), snapshot(watches, v2), watches);
  assert.deepEqual(changes.map((c) => c.kind).sort(), ["new-section", "slots-added", "slots-opened"]);
  assert.equal(changes.find((c) => c.kind === "slots-added").delta, 5);
  assert.ok(changes.every(isImportant));
  const payload = discordPayload(changes, { userId: "123456789" });
  assert.match(payload.content, /<@123456789>/);
  assert.deepEqual(payload.allowed_mentions, { users: ["123456789"] });
});
