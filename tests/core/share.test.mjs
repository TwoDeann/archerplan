// Share codes: round trip, robustness, matching against a local catalog.
import { test } from "node:test";
import assert from "node:assert/strict";
import { sharePayload, encodeShare, decodeShare, findShareCode, resolveShared, firstName, MAX_ITEMS } from "../../src/core/share.mjs";
import { synthCatalog } from "./fixtures/synth.mjs";

const plan = {
  name: "Plan A",
  items: [
    { courseCreationId: "101", code: "CCPROG2", name: "Programming 2", sectionCreationId: "9001", section: "S11", backups: [{ sectionCreationId: "9002", section: "S12" }] },
    { courseCreationId: "102", code: "CSMATH2", name: "", sectionCreationId: "", section: "", backups: [] }
  ]
};
const saved = [{ courseCreationId: "103", code: "NSTP1", sectionCreationId: "9100", section: "Z01" }];

test("share: a plan round-trips through a short pasteable code", async () => {
  const payload = sharePayload(plan, { termId: "156", termName: "Term 2 · AY 2026–27", from: "Juan", saved });
  const code = await encodeShare(payload);
  assert.match(code, /^AP1-[A-Za-z0-9_-]+$/);
  assert.ok(code.length < 260, `code is ${code.length} chars`);
  const back = await decodeShare(`hey try this\nArcherPlan · Plan A\n${code} thanks`);
  assert.equal(back.termId, "156");
  assert.equal(back.name, "Plan A");
  assert.equal(back.from, "Juan");
  assert.deepEqual(back.items.map((i) => `${i.code}:${i.section}`), ["NSTP1:Z01", "CCPROG2:S11", "CSMATH2:"]);
  assert.deepEqual(back.items[1].backups, [{ sectionCreationId: "9002", section: "S12" }]);
});

test("share: a full plan stays Discord-sized; junk and damaged codes are refused", async () => {
  const big = { name: "Big", items: Array.from({ length: 60 }, (_, i) => ({ courseCreationId: String(1000 + i), code: `COURSE${i}`, sectionCreationId: String(50000 + i), section: `S${10 + (i % 40)}`, backups: [] })) };
  const code = await encodeShare(sharePayload(big, { termId: "156" }));
  assert.ok(code.length < 1500, `code is ${code.length} chars`);
  assert.equal((await decodeShare(code)).items.length, MAX_ITEMS);
  assert.equal(findShareCode("nothing here"), "");
  await assert.rejects(decodeShare("hello"), /isn't an ArcherPlan share code/);
  await assert.rejects(decodeShare(code.slice(0, 40) + "AAAAAAAAAAAAAAAAAAAA"), /damaged/);
});

test("share: same term keeps sections; another term keeps courses only", async () => {
  const { courses, offerings } = synthCatalog({ courses: 40, seed: 9 });
  const byId = new Map(offerings.map((o) => [o.id, o]));
  const byCourse = new Map();
  for (const o of offerings) { if (!byCourse.has(o.courseCreationId)) byCourse.set(o.courseCreationId, []); byCourse.get(o.courseCreationId).push(o); }
  const [a, b] = [offerings[0], offerings.find((o) => o.courseCreationId !== offerings[0].courseCreationId)];
  const lookups = {
    courseById: (id) => courses.find((c) => String(c.courseCreationId) === String(id)) || null,
    courseByCode: (code) => courses.find((c) => c.code === code) || null,
    byId: (id) => byId.get(id),
    byCourse: (id) => byCourse.get(String(id)) || []
  };
  const shared = await decodeShare(await encodeShare(sharePayload({ name: "X", items: [
    { courseCreationId: a.courseCreationId, code: a.code, sectionCreationId: a.sectionCreationId, section: a.section, backups: [] },
    { courseCreationId: b.courseCreationId, code: b.code, sectionCreationId: "nope", section: "Q99", backups: [] },
    { courseCreationId: "missing", code: "ZZZ999", sectionCreationId: "1", section: "S11", backups: [] }
  ] }, { termId: "156" })));
  const same = resolveShared(shared, { sameTerm: true, ...lookups });
  assert.deepEqual(same.map((r) => r.status), ["placed", "section-gone", "not-offered"]);
  assert.equal(same[0].item.sectionCreationId, String(a.sectionCreationId));
  assert.equal(same[1].item.sectionCreationId, "", "a missing section leaves the course unplaced");
  const other = resolveShared(shared, { sameTerm: false, ...lookups });
  assert.deepEqual(other.map((r) => r.status), ["course-only", "course-only", "not-offered"]);
  assert.ok(other.every((r) => r.item.sectionCreationId === ""));
});

test("share: only a first name goes into a code", () => {
  assert.equal(firstName("DELA CRUZ, JUAN MIGUEL"), "Juan");
  assert.equal(firstName("Maria Santos"), "Maria");
  assert.equal(firstName(""), "");
});
