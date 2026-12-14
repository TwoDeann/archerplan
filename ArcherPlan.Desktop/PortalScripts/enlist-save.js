// Task: Save & Next on the live Archers Hub enlistment page, driven through the
// page's own controls so Archers Hub builds the exact request itself
// (Enlistment_V2.js #btnEnlistment handler ~line 2094 -> SubmitEnlistment
// ~line 3689 -> POST /Enlistment_V2/SaveEnlistmentData/ with
// IS_FINAL_CONFIRM 0). Already-saved classes are pre-checked by the page
// (IS_REGISTERED rows, ~line 617), so they stay in the request.
//
// Final Submit is impossible here: while ArcherPlan drives the page, any
// SaveEnlistmentData request whose IS_FINAL_CONFIRM is not 0 is rejected
// before it leaves the page, and clicks on #btnConfirmEnlistment are swallowed.
//
// ARGS: { termId, items: [{ courseCreationId, sectionCreationId, code, section, backups: [{ sectionCreationId, section }] }],
//         skip?: ["courseId|sectionId"], dryRun?: boolean, allowPartial?: boolean, stepTimeoutMs?: number }
const started = performance.now();
const marks = {};
const mark = (name) => { marks[name] = Math.round(performance.now() - started); };
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (test, timeoutMs, step = 40) => {
  const end = performance.now() + timeoutMs;
  for (;;) { const value = test(); if (value || performance.now() >= end) return value; await wait(step); }
};
const jq = window.jQuery || window.$;
const items = Array.isArray(ARGS.items) ? ARGS.items : [];
const skip = new Set((ARGS.skip || []).map(String));
const dryRun = !!ARGS.dryRun;
const allowPartial = ARGS.allowPartial !== false;
const stepTimeout = Number(ARGS.stepTimeoutMs) || 25000;
if (!items.length) return { ok: false, status: "empty-plan", message: "The plan has no classes to save." };
if (!jq || !jq.ajax) return { ok: false, status: "page-not-ready", message: "The Archers Hub enlistment page has not finished loading." };

// --- Final Submit guard (installed once per page load) ---------------------
if (!window.__apGuardInstalled) {
  window.__apGuardInstalled = true;
  document.addEventListener("click", (event) => {
    const target = event.target && event.target.closest && event.target.closest("#btnConfirmEnlistment");
    if (target && window.__apDriving) { event.preventDefault(); event.stopImmediatePropagation(); }
  }, true);
  const originalAjax = jq.ajax;
  jq.ajax = function (url, options) {
    const opts = typeof url === "object" && url !== null ? url : (options || {});
    const target = String((typeof url === "string" ? url : opts.url) || "");
    if (window.__apDriving && /SaveEnlistmentData/i.test(target)) {
      let body = null;
      try { body = typeof opts.data === "string" ? JSON.parse(opts.data) : opts.data; } catch { body = null; }
      if (!body || Number(body.IS_FINAL_CONFIRM) !== 0) {
        window.__apLastSave = { blocked: true, pending: false, at: Date.now() };
        return jq.Deferred().reject({ status: 0, responseText: "ArcherPlan blocked a Final Submit request." }, "error", "blocked").promise();
      }
      const request = originalAjax.apply(this, arguments);
      window.__apLastSave = {
        pending: true, at: Date.now(),
        sent: (body.CourseSelectionList || []).map((x) => ({ courseCreationId: String(x.COURSE_CREATION_ID), sectionCreationId: String(x.SECTION_CREATION_ID) })),
        command: body.COMMAND_TYPE, finalConfirm: Number(body.IS_FINAL_CONFIRM)
      };
      Promise.resolve(request).then(
        (data) => { window.__apLastSave = Object.assign({}, window.__apLastSave, { pending: false, response: typeof data === "string" ? data : JSON.stringify(data) }); },
        (xhr) => { window.__apLastSave = Object.assign({}, window.__apLastSave, { pending: false, error: "HTTP " + (xhr && xhr.status) }); }
      );
      return request;
    }
    return originalAjax.apply(this, arguments);
  };
}

const visible = (node) => !!node && !node.classList.contains("d-none") && getComputedStyle(node).display !== "none";
const textOf = (node) => AP.text(node && (node.innerText || node.textContent));
const notices = () => [...document.querySelectorAll(".iziToast-message, .iziToast-title, .swal2-html-container, .swal2-title")].map(textOf).filter(Boolean).join(" | ");

// --- 1. Page initialised (GetAllDropDown done) ------------------------------
const ready = await until(() => (jq("#hdfRuleAllocationId").val() ? "open" : (visible(document.getElementById("divAlertMessage")) ? "closed" : "")), stepTimeout);
mark("pageReady");
if (ready !== "open") {
  const message = textOf(document.getElementById("divAlertMessage")) || textOf(document.getElementById("divActivityMessage"));
  return { ok: false, status: ready === "closed" ? "window-closed" : "page-not-ready", message: message || "The Archers Hub enlistment activity is not open for this account yet.", marks };
}
const pageTerm = String(jq("#hdfAcademicSessionId").val() || "");
if (ARGS.termId && pageTerm && pageTerm !== String(ARGS.termId)) {
  return { ok: false, status: "term-mismatch", message: "Archers Hub is enlisting for a different term than this plan.", pageTermId: pageTerm, marks };
}

// --- 2. Step 2 course rows (GetAllCourseSectionData) ------------------------
const courseRows = () => [...document.querySelectorAll('input[id^="hdnCourseCreationId"]')].map((input) => input.closest("tr")).filter(Boolean);
if (!courseRows().length) {
  const step2 = document.querySelector('a[href="#STEP2"]');
  if (step2) { try { jq(step2).tab && jq(step2).tab("show"); } catch { } step2.click(); }
  await until(() => courseRows().length, stepTimeout, 50);
}
mark("rowsReady");
if (!courseRows().length) return { ok: false, status: "step2-unavailable", message: notices() || "Archers Hub did not show the course list (Step 2).", marks };

const rowFor = (item) => {
  const id = String(item.courseCreationId || "");
  const byId = [...document.querySelectorAll('input[id^="hdnCourseCreationId"]')].filter((input) => String(input.value) === id).map((input) => input.closest("tr")).filter(Boolean);
  if (byId.length) return byId[0];
  const code = String(item.code || "").replace(/\s+/g, "").toUpperCase();
  return courseRows().find((row) => AP.text(row.children[1] && row.children[1].textContent).replace(/\s+/g, "").toUpperCase() === code) || null;
};
const selectOf = (row) => row && row.querySelector('select[id^="ddlSection"], select[name="ddlSection"]');
const checkboxOf = (row) => row && (row.querySelector('input[type="checkbox"][id*="CourseOfferChlId"], input[type="checkbox"][id*="OfferChlId"]') || row.querySelector('input[type="checkbox"]'));

// Section lists arrive a moment after the rows (GetCourseWiseSectionData).
await until(() => items.every((item) => { const select = selectOf(rowFor(item)); return !rowFor(item) || (select && select.options.length > 1); }), 10000, 50);
mark("sectionsReady");

// --- 3. Choose and apply sections -------------------------------------------
const snapshot = dryRun ? courseRows().map((row) => ({ row, checked: !!(checkboxOf(row) || {}).checked, value: (selectOf(row) || {}).value })) : null;
const results = [];
for (const item of items) {
  const row = rowFor(item);
  const result = { code: item.code || "", requestedSection: item.section || "", courseCreationId: String(item.courseCreationId || ""), status: "pending", section: "", sectionCreationId: "", usedBackup: false, notes: [] };
  results.push(result);
  if (!row) { result.status = "course-not-listed"; result.notes.push("Archers Hub does not list this course for you this term."); continue; }
  const select = selectOf(row);
  const checkbox = checkboxOf(row);
  if (!select || !checkbox) { result.status = "course-not-selectable"; continue; }
  if (checkbox.disabled && !checkbox.checked) { result.status = "course-not-selectable"; result.notes.push("Archers Hub locked this course (prerequisite or rule)."); continue; }
  const candidates = [{ sectionCreationId: item.sectionCreationId, section: item.section, backup: false }, ...(item.backups || []).map((b) => ({ sectionCreationId: b.sectionCreationId, section: b.section, backup: true }))];
  let chosen = null;
  for (let index = 0; index < candidates.length; index++) {
    const candidate = candidates[index];
    if (skip.has(String(item.courseCreationId) + "|" + String(candidate.sectionCreationId))) { result.notes.push((candidate.section || "section") + " skipped after a full-section reply"); continue; }
    const options = [...select.options];
    const option = options.find((o) => String(o.value) === String(candidate.sectionCreationId)) || (() => { const want = AP.sectionToken(candidate.section); const matches = want ? options.filter((o) => AP.sectionToken(o.textContent) === want) : []; return matches.length === 1 ? matches[0] : null; })();
    if (!option || option.disabled) { result.notes.push((candidate.section || "section") + " is not offered on the enlistment page"); continue; }
    const slots = AP.slotsFromLabel(option.textContent);
    const laterExists = index < candidates.length - 1;
    if (slots === 0 && laterExists) { result.notes.push((candidate.section || AP.text(option.textContent)) + " is full"); continue; }
    chosen = { option, candidate, slots };
    break;
  }
  if (!chosen) { result.status = "no-section-available"; continue; }
  const value = String(chosen.option.value);
  if (String(select.value) !== value) { jq(select).val(value).trigger("change"); }
  if (!checkbox.checked) checkbox.click();
  if (String(select.value) !== value) { jq(select).val(value).trigger("change"); }
  const ok = checkbox.checked && String(select.value) === value;
  result.status = ok ? "selected" : "selection-failed";
  result.section = AP.sectionToken(chosen.option.textContent) || chosen.candidate.section || "";
  result.sectionCreationId = value;
  result.usedBackup = chosen.candidate.backup;
  if (chosen.slots === 0) result.notes.push("Section shows 0 slots; tried anyway (no backup left)");
}
mark("selected");
const selected = results.filter((r) => r.status === "selected");
const failedSelection = results.filter((r) => r.status !== "selected");

if (dryRun) {
  for (const entry of snapshot) {
    const select = selectOf(entry.row); const checkbox = checkboxOf(entry.row);
    if (select && String(select.value) !== String(entry.value)) jq(select).val(entry.value).trigger("change");
    if (checkbox && checkbox.checked !== entry.checked) checkbox.click();
  }
  return { ok: failedSelection.length === 0, status: "preview", message: failedSelection.length ? failedSelection.length + " class(es) cannot be selected right now." : "Every class can be selected on the live page.", results, pageTermId: pageTerm, marks, elapsedMs: Math.round(performance.now() - started) };
}
if (!selected.length) return { ok: false, status: "selection-failed", message: "None of the planned classes could be selected on Archers Hub.", results, marks };
if (failedSelection.length && !allowPartial) return { ok: false, status: "selection-failed", message: "Some classes could not be selected; nothing was saved.", results, marks };

// --- 4. Save & Next ----------------------------------------------------------
const button = document.getElementById("btnEnlistment");
if (!button || button.disabled || !visible(button)) return { ok: false, status: "save-unavailable", message: "Archers Hub did not offer Save & Next for this account.", results, marks };
window.__apLastSave = null;
const noticesBefore = notices();
window.__apDriving = true;
try {
  button.click();
  const outcome = await until(() => {
    const save = window.__apLastSave;
    if (save && !save.pending) return "response";
    const now = notices();
    if (!save && now && now !== noticesBefore) return "notice";
    return "";
  }, stepTimeout, 25);
  mark("saved");
  const save = window.__apLastSave;
  if (outcome === "response" && save && save.blocked) return { ok: false, status: "final-submit-blocked", message: "ArcherPlan blocked a Final Submit request.", results, marks };
  if (outcome === "response" && save && save.error) return { ok: false, status: "request-failed", message: "Archers Hub did not accept the request (" + save.error + ").", results, marks };
  if (outcome === "response" && save) {
    const described = AP.describeSaveCode(save.response);
    const sentKeys = new Set((save.sent || []).map((x) => x.courseCreationId + "|" + x.sectionCreationId));
    for (const r of selected) r.status = described.ok ? (sentKeys.has(r.courseCreationId + "|" + r.sectionCreationId) ? "saved" : "not-sent") : "rejected";
    return Object.assign({}, described, { results, sentCount: (save.sent || []).length, responseCode: String(save.response || "").slice(0, 40), marks, elapsedMs: Math.round(performance.now() - started) });
  }
  const message = notices();
  const full = /capacity|full|no (?:available )?slot/i.test(message);
  return { ok: false, status: outcome === "notice" ? (full ? "section-full" : "validation-blocked") : "save-timeout", message: message || "Archers Hub did not answer Save & Next in time.", results, marks, elapsedMs: Math.round(performance.now() - started) };
} finally {
  window.__apDriving = false;
}
