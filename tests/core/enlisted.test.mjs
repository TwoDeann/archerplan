// Enlisted classes and staged changes: what gets sent, what's kept, and what's reported.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildChangeSet, toRequest, stageAdd, stageRemove, unstageRemove, unstageAdd, diffEnlisted, sameEnlisted, describeResult, emptyChanges } from "../../src/core/enlisted.mjs";

const M = (day, start, end, online = false) => ({ day, start, end, online });
const off = (cid, sid, code, section, meetings, credits = 3) => ({ id: `${cid}-${sid}`, courseCreationId: cid, sectionCreationId: sid, code, section, meetings, credits });
const enlisted = [
  off("1", "11", "CCPROG3", "S11", [M("Mon", "09:15", "10:45"), M("Thu", "09:15", "10:45")]),
  off("2", "21", "GEETHIC", "Y02", [M("Tue", "11:00", "12:30", true)]),
  off("3", "31", "NSTP1", "Z01", [M("Sat", "08:00", "11:00")])
];
const catalog = new Map([
  ["4-41", off("4", "41", "CSARCH1", "S12", [M("Wed", "12:45", "14:15"), M("Fri", "12:45", "14:15")])],
  ["4-42", off("4", "42", "CSARCH1", "S13", [M("Mon", "09:15", "10:45")])],
  ["1-12", off("1", "12", "CCPROG3", "S12", [M("Tue", "14:30", "16:00")])]
]);
const resolve = (item) => catalog.get(`${item.courseCreationId}-${item.sectionCreationId}`) || null;

test("staging: add, remove, change section; everything else is kept", () => {
  let c = emptyChanges();
  c = stageAdd(c, catalog.get("4-41"));
  c = stageRemove(c, "2");
  c = stageAdd(c, catalog.get("1-12"), { change: true });
  const set = buildChangeSet(enlisted, c, resolve);
  assert.deepEqual(set.add.map((x) => x.item.code), ["CSARCH1"]);
  assert.deepEqual(set.remove.map((r) => r.code), ["GEETHIC"]);
  assert.deepEqual(set.change.map((x) => `${x.from.section}->${x.item.section}`), ["S11->S12"]);
  assert.deepEqual(set.keep.map((r) => r.code), ["NSTP1"]);
  assert.equal(set.count, 3);
  assert.equal(set.unitsBefore, 9);
  assert.equal(set.unitsAfter, 9);
  assert.equal(set.conflicts.length, 0);

  const req = toRequest(set, enlisted);
  assert.deepEqual(req.remove, ["2"]);
  assert.deepEqual(req.items.map((i) => `${i.code}:${i.section}:${!!i.change}`), ["CSARCH1:S12:false", "CCPROG3:S12:true"]);
  assert.deepEqual(req.expect.map((r) => `${r.courseCreationId}|${r.sectionCreationId}`), ["1|11", "2|21", "3|31"], "the reviewed list goes with the request");
  assert.equal(req.items.some((i) => "name" in i), false);
});

test("staging is reversible and can't both add and remove a course", () => {
  let c = stageRemove(emptyChanges(), "1");
  c = stageAdd(c, catalog.get("1-12"), { change: true });
  assert.deepEqual(c.remove, [], "re-adding a course cancels its removal");
  c = stageRemove(c, "1");
  assert.deepEqual(c.add, [], "removing cancels a staged change");
  c = unstageRemove(c, "1");
  assert.equal(buildChangeSet(enlisted, c, resolve).count, 0);
  c = unstageAdd(stageAdd(c, catalog.get("4-41")), "4");
  assert.equal(buildChangeSet(enlisted, c, resolve).count, 0);
  // Re-picking the section you already have is not a change.
  assert.equal(buildChangeSet(enlisted, stageAdd(emptyChanges(), enlisted[0], { change: true }), resolve).count, 0);
});

test("conflicts and 'removes everything' are flagged before anything is sent", () => {
  const clash = buildChangeSet(enlisted, stageAdd(emptyChanges(), catalog.get("4-42")), resolve);
  assert.equal(clash.conflicts.length, 1);
  let all = emptyChanges();
  for (const r of enlisted) all = stageRemove(all, r.courseCreationId);
  assert.equal(buildChangeSet(enlisted, all, resolve).leavesNothing, true);
});

test("sync diff reports dropped, moved and new classes", () => {
  const next = [enlisted[0], { ...enlisted[1], sectionCreationId: "22", section: "Y03" }, off("4", "41", "CSARCH1", "S12", [])];
  const d = diffEnlisted(enlisted, next);
  assert.deepEqual(d.gone.map((r) => r.code), ["NSTP1"]);
  assert.deepEqual(d.moved.map((m) => `${m.from.section}->${m.to.section}`), ["Y02->Y03"]);
  assert.deepEqual(d.added.map((r) => r.code), ["CSARCH1"]);
  assert.equal(sameEnlisted(enlisted, [...enlisted].reverse()), true);
  assert.equal(diffEnlisted(enlisted, enlisted).any, false);
});

test("results: what was done, what failed, and anything Archers Hub lost", () => {
  const s = describeResult({ ok: true, status: "saved", results: [
    { action: "add", code: "CSARCH1", status: "saved" }, { action: "remove", code: "GEETHIC", status: "removed" },
    { action: "change", code: "CCPROG3", status: "saved" }, { action: "add", code: "LCLSONE", status: "no-section-available" }
  ], verify: { ok: false, missing: ["NSTP1"] } });
  assert.deepEqual([s.added, s.removed, s.changed, s.failed].map((l) => l.map((r) => r.code)), [["CSARCH1"], ["GEETHIC"], ["CCPROG3"], ["LCLSONE"]]);
  assert.deepEqual(s.lost, ["NSTP1"]);
});
