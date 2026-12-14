// Portal script tests: pure helpers (common.js), syntax of every task script,
// and the Save & Next driver (enlist-save.js) running against a fake Archers
// Hub enlistment page in jsdom. No request ever goes to the real portal.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import vm from "node:vm";
import { JSDOM } from "jsdom";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const dir = new URL("../../ArcherPlan.Desktop/PortalScripts/", import.meta.url);
const read = (name) => readFileSync(new URL(name, dir), "utf8");
const common = read("common.js");
const plain = (value) => JSON.parse(JSON.stringify(value));
const AP = vm.runInNewContext(common + ";AP", { URLSearchParams, AbortController, setTimeout, clearTimeout, fetch: () => { throw new Error("no network in tests"); } });

test("every task script compiles as an async task body", () => {
  for (const file of readdirSync(dir).filter((name) => name.endsWith(".js") && name !== "common.js")) {
    assert.doesNotThrow(() => new vm.Script(`(async (ARGS, STREAM) => {\n${read(file)}\n})`), `${file} should compile`);
  }
});

test("parseSchedule reads the portal's bracket format", () => {
  const meetings = AP.parseSchedule("[MONDAY - 9:15 AM - 10:45 AM : Room - GK304A] [THURSDAY - 9:15 AM - 10:45 AM : ONLINE]");
  assert.deepEqual(plain(meetings).map((m) => [m.day, m.start, m.end, m.room, m.online]), [["Mon", "09:15", "10:45", "GK304A", false], ["Thu", "09:15", "10:45", "ONLINE", true]]);
  assert.equal(AP.modalityOf(meetings), "Hybrid");
  const step3 = AP.parseSchedule("[TUESDAY - 12:45 PM - 2:15 PM - Room - AG1105]");
  assert.deepEqual(plain(step3).map((m) => [m.day, m.start, m.end]), [["Tue", "12:45", "14:15"]]);
});

test("normalizeOffering keeps ids, slots and modality", () => {
  const offering = AP.normalizeOffering({ SECTION_NAME: "S11", SECTION_CREATION_ID: 9001, COURSE_CREATION_ID: 3475, MAIN_TEACHER: "REYES, ANA", CAPACITY: 40, ENLISTED: 38, CREDITS: 3, SCHEDULE: "[FRIDAY - 7:30 AM - 9:00 AM : ONLINE]" }, { code: "GEMATMW", name: "Math in the Modern World", courseCreationId: "3475" }, "160");
  assert.equal(offering.id, "3475-9001");
  assert.equal(offering.slots, 2);
  assert.equal(offering.modality, "Online");
  assert.equal(offering.termId, "160");
  assert.equal(offering.code, "GEMATMW");
});

test("session names parse into AY + term", () => {
  assert.deepEqual(plain(AP.parseSessionName("AY 2026-2027 Term 2")), { startYear: 2026, ay: "2026-2027", termNumber: 2 });
  assert.equal(AP.parseSessionName("Special Term").termNumber, null);
});

test("Save & Next codes map to clear statuses", () => {
  assert.equal(AP.describeSaveCode("1").status, "saved");
  assert.equal(AP.describeSaveCode("-777").status, "over-credit-limit");
  assert.equal(AP.describeSaveCode("weird").ok, false);
  assert.equal(AP.slotsFromLabel("S11 (0)"), 0);
  assert.equal(AP.slotsFromLabel("S11 - Slots: 12"), 12);
  assert.equal(AP.slotsFromLabel("S11"), null);
  assert.equal(AP.sectionToken("S11 (12)"), "S11");
});

// ------------------------------------------------------------- fake portal page

function fakeEnlistmentPage({ open = true, term = "160", rows, finalConfirmBug = false, serverReply = "1" }) {
  const rowHtml = rows.map((row, index) => `
    <tr>
      <td><input type="checkbox" id="chkCourseOfferChlId${index}" ${row.checked ? "checked" : ""} ${row.locked ? "disabled" : ""}></td>
      <td>${row.code}</td><td>${row.name || row.code}</td>
      <td><input type="hidden" id="hdnCourseCreationId" value="${row.id}"><select id="ddlSection${index}"><option value="0">Select</option>${row.sections.map((s) => `<option value="${s.id}" ${s.id === row.selected ? "selected" : ""}>${s.label}</option>`).join("")}</select></td>
    </tr>`).join("");
  const html = `<!doctype html><html><body>
    <input type="hidden" id="hdfAcademicSessionId" value="${open ? term : ""}">
    <input type="hidden" id="hdfRuleAllocationId" value="${open ? "77" : ""}">
    <div id="divAlertMessage" class="${open ? "d-none" : ""}"><div id="divActivityMessage">${open ? "" : "Enlistment Activity is currently not available !"}</div></div>
    <a href="#STEP2">Step 2</a>
    <table id="tblRegularCourses"><tbody>${open ? rowHtml : ""}</tbody></table>
    <button id="btnEnlistment">Save &amp; Next</button>
    <button id="btnConfirmEnlistment">Final Submit</button>
  </body></html>`;
  const dom = new JSDOM(html, { runScripts: "outside-only", pretendToBeVisual: true });
  const { window } = dom;
  const $ = require("jquery")(window);
  window.jQuery = window.$ = $;
  const sent = [];
  // Archers Hub's network layer, stubbed: records the body and replies like the server.
  $.ajax = function (options) {
    const body = typeof options.data === "string" ? JSON.parse(options.data) : options.data;
    sent.push({ url: options.url, body });
    return $.Deferred().resolve(serverReply).promise();
  };
  // Archers Hub's own Save & Next handler (simplified from Enlistment_V2.js ~2094):
  // every checked row goes into CourseSelectionList.
  $("#btnEnlistment").on("click", () => {
    const list = [];
    $("#tblRegularCourses tbody tr").each(function () {
      const checkbox = this.querySelector('input[type="checkbox"]');
      if (checkbox.checked) list.push({ COURSE_CREATION_ID: this.querySelector('[id^="hdnCourseCreationId"]').value, SECTION_CREATION_ID: this.querySelector('[id^="ddlSection"]').value });
    });
    $.ajax({ url: "/Enlistment_V2/SaveEnlistmentData/", type: "POST", data: JSON.stringify({ COMMAND_TYPE: "INSERT_UPDATE_STUDENT_ENLISTMENT", IS_FINAL_CONFIRM: finalConfirmBug ? 1 : 0, CourseSelectionList: list }), contentType: "application/json" });
  });
  $("#btnConfirmEnlistment").on("click", () => {
    $.ajax({ url: "/Enlistment_V2/SaveEnlistmentData/", type: "POST", data: JSON.stringify({ IS_FINAL_CONFIRM: 1, CourseSelectionList: [] }) });
  });
  return { window, sent };
}

async function runSave(page, args) {
  const source = `(async () => { const ARGS = ${JSON.stringify(args)}; const STREAM = () => {}; ${common}\n return await (async (ARGS, STREAM) => {\n${read("enlist-save.js")}\n})(ARGS, STREAM); })()`;
  return await page.window.eval(source);
}

const rows = () => [
  { id: "100", code: "CCPROG3", checked: true, selected: "501", sections: [{ id: "501", label: "S11 (4)" }, { id: "502", label: "S12 (9)" }] },
  { id: "200", code: "GEMATMW", sections: [{ id: "601", label: "Y02 (0)" }, { id: "602", label: "Y03 (7)" }] },
  { id: "300", code: "LCLSONE", sections: [{ id: "701", label: "X21 (15)" }] }
];

test("Save & Next keeps saved classes, uses a backup when the primary is full, and never sends Final Submit", async () => {
  const page = fakeEnlistmentPage({ rows: rows() });
  const result = await runSave(page, {
    termId: "160",
    items: [
      { courseCreationId: "200", sectionCreationId: "601", code: "GEMATMW", section: "Y02", backups: [{ sectionCreationId: "602", section: "Y03" }] },
      { courseCreationId: "300", sectionCreationId: "701", code: "LCLSONE", section: "X21", backups: [] }
    ],
    stepTimeoutMs: 2000
  });
  assert.equal(result.status, "saved", JSON.stringify(result));
  assert.equal(page.sent.length, 1);
  const body = page.sent[0].body;
  assert.equal(body.IS_FINAL_CONFIRM, 0);
  const pairs = body.CourseSelectionList.map((x) => `${x.COURSE_CREATION_ID}|${x.SECTION_CREATION_ID}`).sort();
  assert.deepEqual(pairs, ["100|501", "200|602", "300|701"], "already-saved CCPROG3 stays; GEMATMW falls back to Y03");
  const gemat = result.results.find((r) => r.code === "GEMATMW");
  assert.equal(gemat.usedBackup, true);
  assert.equal(gemat.status, "saved");
});

test("a Final Submit request is blocked while ArcherPlan drives the page", async () => {
  const page = fakeEnlistmentPage({ rows: rows(), finalConfirmBug: true });
  const result = await runSave(page, { termId: "160", items: [{ courseCreationId: "300", sectionCreationId: "701", code: "LCLSONE", section: "X21", backups: [] }], stepTimeoutMs: 1500 });
  assert.equal(result.status, "final-submit-blocked");
  assert.equal(page.sent.length, 0, "nothing with IS_FINAL_CONFIRM 1 reaches the network layer");
});

test("closed window, wrong term, and preview are handled without saving", async () => {
  const closed = await runSave(fakeEnlistmentPage({ open: false, rows: rows() }), { termId: "160", items: [{ courseCreationId: "300", sectionCreationId: "701", code: "LCLSONE", section: "X21" }], stepTimeoutMs: 800 });
  assert.equal(closed.status, "window-closed");

  const wrongTerm = await runSave(fakeEnlistmentPage({ term: "159", rows: rows() }), { termId: "160", items: [{ courseCreationId: "300", sectionCreationId: "701", code: "LCLSONE", section: "X21" }], stepTimeoutMs: 800 });
  assert.equal(wrongTerm.status, "term-mismatch");

  const page = fakeEnlistmentPage({ rows: rows() });
  const preview = await runSave(page, { termId: "160", dryRun: true, items: [{ courseCreationId: "300", sectionCreationId: "701", code: "LCLSONE", section: "X21" }], stepTimeoutMs: 800 });
  assert.equal(preview.status, "preview");
  assert.equal(page.sent.length, 0);
  assert.equal(page.window.document.querySelectorAll('input[type="checkbox"]')[2].checked, false, "preview restores the page");
});

test("portal rejections come back as readable statuses", async () => {
  const page = fakeEnlistmentPage({ rows: rows(), serverReply: "-777" });
  const result = await runSave(page, { termId: "160", items: [{ courseCreationId: "300", sectionCreationId: "701", code: "LCLSONE", section: "X21" }], stepTimeoutMs: 1500 });
  assert.equal(result.status, "over-credit-limit");
  assert.equal(result.ok, false);
});
