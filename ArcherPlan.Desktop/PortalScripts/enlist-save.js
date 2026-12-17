// Task: change enlisted classes on the live Archers Hub enlistment page with
// Save & Next, driven through the page's own controls so Archers Hub builds the
// exact request itself (Enlistment_V2.js #btnEnlistment handler ~line 2094 ->
// SubmitEnlistment ~line 3689 -> POST /Enlistment_V2/SaveEnlistmentData/ with
// IS_FINAL_CONFIRM 0).
//
// Save & Next REPLACES the enlisted list with every checked row, so a class
// that isn't checked is dropped. Safety, in order:
//  1. The enlisted list is read fresh from Archers Hub (GetAllDropDown) in
//     parallel with the page load. If it can't be read, nothing is saved.
//  2. With ARGS.expect (the list the student reviewed), any difference from the
//     live list stops the save ("enlisted-changed").
//  3. Only classes in ARGS.remove are unchecked; classes already enlisted are
//     never re-sectioned unless the item says change: true. ARGS.addOnly (auto-
//     enlist) refuses removals and section changes.
//  4. The request is checked right before it leaves the page
//     (AP.checkEnlistPayload): every kept class with its section, no removed
//     class, nothing unexpected, never empty. Otherwise it is blocked.
//  5. After saving, the enlisted list is read again and compared.
// Final Submit is impossible: any SaveEnlistmentData request whose
// IS_FINAL_CONFIRM is not 0 is blocked, and clicks on #btnConfirmEnlistment are
// swallowed while ArcherPlan drives the page.
//
// ARGS: { termId, items: [{ courseCreationId, sectionCreationId, code, section, backups: [{ sectionCreationId, section }], change? }],
//         remove?: [courseCreationId], expect?: [{ courseCreationId, sectionCreationId, code, section }], addOnly?: boolean,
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
const removeIds = new Set((ARGS.remove || []).map(String).filter(Boolean));
const expectList = Array.isArray(ARGS.expect) ? ARGS.expect : null;
const addOnly = !!ARGS.addOnly;
const skip = new Set((ARGS.skip || []).map(String));
const dryRun = !!ARGS.dryRun;
const allowPartial = ARGS.allowPartial !== false && !removeIds.size && !items.some((i) => i.change);
const stepTimeout = Number(ARGS.stepTimeoutMs) || 25000;
if (!items.length && !removeIds.size) return { ok: false, status: "empty-plan", message: "Nothing to change." };
if (addOnly && (removeIds.size || items.some((i) => i.change))) return { ok: false, status: "blocked-unsafe", message: "Auto-enlist only adds classes; it never removes or changes enlisted ones." };
if (!jq || !jq.ajax) return { ok: false, status: "page-not-ready", message: "The Archers Hub enlistment page has not finished loading." };

// --- Guards (installed once per page load) ---------------------------------
if (!window.__apGuardInstalled) {
  window.__apGuardInstalled = true;
  document.addEventListener("click", (event) => {
    const target = event.target && event.target.closest && event.target.closest("#btnConfirmEnlistment");
    if (target && window.__apDriving) { event.preventDefault(); event.stopImmediatePropagation(); }
  }, true);
  const originalAjax = jq.ajax;
  const check = AP.checkEnlistPayload;
  jq.ajax = function (url, options) {
    const opts = typeof url === "object" && url !== null ? url : (options || {});
    const target = String((typeof url === "string" ? url : opts.url) || "");
    if (window.__apDriving && /SaveEnlistmentData/i.test(target)) {
      let body = null;
      try { body = typeof opts.data === "string" ? JSON.parse(opts.data) : opts.data; } catch { body = null; }
      const reject = (reason) => jq.Deferred().reject({ status: 0, responseText: reason }, "error", "blocked").promise();
      if (!body || Number(body.IS_FINAL_CONFIRM) !== 0) {
        window.__apLastSave = { blocked: true, pending: false, at: Date.now() };
        return reject("ArcherPlan blocked a Final Submit request.");
      }
      const plan = window.__apPlan;
      const problems = !plan ? [{ kind: "no-plan", id: "" }]
        : body.COMMAND_TYPE !== "INSERT_UPDATE_STUDENT_ENLISTMENT" ? [{ kind: "command", id: String(body.COMMAND_TYPE || "") }]
        : check(body.CourseSelectionList, plan);
      if (problems.length) {
        window.__apLastSave = { unsafe: true, problems, pending: false, at: Date.now() };
        return reject("ArcherPlan blocked a save that would have changed classes you didn't confirm.");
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

// Enlisted classes, read fresh while the page loads.
const registeredRead = AP.readRegistered(Math.min(stepTimeout, 15000)).then((value) => ({ value }), (error) => ({ error }));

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
const courseRows = () => [...document.querySelectorAll('input[id^="hdnCourseCreationId"], input[id^="hdnRestudyCourseCreationId"]')].map((input) => input.closest("tr")).filter(Boolean);
if (!courseRows().length) {
  const step2 = document.querySelector('a[href="#STEP2"]');
  if (step2) { try { jq(step2).tab && jq(step2).tab("show"); } catch { } step2.click(); }
  await until(() => courseRows().length, stepTimeout, 50);
}
mark("rowsReady");
if (!courseRows().length) return { ok: false, status: "step2-unavailable", message: notices() || "Archers Hub did not show the course list (Step 2).", marks };

const idOfRow = (row) => String((row.querySelector('input[id^="hdnCourseCreationId"], input[id^="hdnRestudyCourseCreationId"]') || {}).value || "");
const codeOfRow = (row) => AP.text(row.children[1] && row.children[1].textContent).replace(/\s+/g, "").toUpperCase();
const rowFor = (item) => {
  const id = String(item.courseCreationId || "");
  if (id) { const byId = courseRows().find((row) => idOfRow(row) === id); if (byId) return byId; }
  const code = String(item.code || "").replace(/\s+/g, "").toUpperCase();
  return code ? courseRows().find((row) => codeOfRow(row) === code) || null : null;
};
const selectOf = (row) => row && row.querySelector('select[id^="ddlSection"], select[name="ddlSection"], select[id^="ddlCrossOfferSection"]');
const checkboxOf = (row) => row && (row.querySelector('input[type="checkbox"][id*="CourseOfferChlId"], input[type="checkbox"][id*="OfferChlId"]') || row.querySelector('input[type="checkbox"]'));

// --- 3. What is enlisted right now ------------------------------------------
const read = await registeredRead;
mark("enlistedRead");
if (read.error || !read.value) {
  const auth = read.error && read.error.status === "authentication-required";
  return { ok: false, status: auth ? "authentication-required" : "enlisted-unknown", message: auth ? "Your Archers Hub session ended. Sign in again." : "ArcherPlan couldn't read your enlisted classes from Archers Hub, so nothing was saved.", marks };
}
if (read.value.termId && pageTerm && read.value.termId !== pageTerm) return { ok: false, status: "enlisted-unknown", message: "Archers Hub returned enlisted classes for another term, so nothing was saved.", marks };
const registered = read.value.items.map((r) => {
  if (r.courseCreationId) return r;
  const row = rowFor(r);
  return Object.assign({}, r, { courseCreationId: row ? idOfRow(row) : "" });
});
const regKey = (r) => (r.courseCreationId && r.sectionCreationId ? r.courseCreationId + "|" + r.sectionCreationId : String(r.code).toUpperCase() + "|" + String(r.section).toUpperCase());
if (expectList) {
  const live = new Set(registered.map(regKey));
  const seen = new Set(expectList.map((r) => regKey({ courseCreationId: String(r.courseCreationId || ""), sectionCreationId: String(r.sectionCreationId || ""), code: r.code || "", section: r.section || "" })));
  if (live.size !== seen.size || [...live].some((k) => !seen.has(k))) {
    return { ok: false, status: "enlisted-changed", message: "Your enlisted classes changed in Archers Hub since you reviewed them. Nothing was saved.", registered, marks };
  }
}
const unknownId = registered.find((r) => !r.courseCreationId);
if (unknownId) return { ok: false, status: "blocked-unsafe", message: `ArcherPlan couldn't match your enlisted ${unknownId.code} on the page, so saving could have removed it. Nothing was saved.`, registered, marks };
const regById = new Map(registered.map((r) => [String(r.courseCreationId), r]));

// Section lists arrive a moment after the rows (GetCourseWiseSectionData).
await until(() => items.every((item) => { const select = selectOf(rowFor(item)); return !rowFor(item) || (select && select.options.length > 1); }), 10000, 50);
mark("sectionsReady");

// Page defaults, so a preview or a refused save can be put back exactly.
const snapshot = courseRows().map((row) => ({ row, checked: !!(checkboxOf(row) || {}).checked, value: (selectOf(row) || {}).value }));
const restore = () => {
  for (const entry of snapshot) {
    const select = selectOf(entry.row); const checkbox = checkboxOf(entry.row);
    if (select && String(select.value) !== String(entry.value)) jq(select).val(entry.value).trigger("change");
    if (checkbox && checkbox.checked !== entry.checked) checkbox.click();
  }
};
const forced = snapshot.filter((e) => e.checked && !regById.has(idOfRow(e.row))).map((e) => idOfRow(e.row)).filter(Boolean);

const results = [];
const abort = (status, message) => { restore(); return { ok: false, status, message, results, registered, marks }; };

// --- 4. Enlisted classes stay exactly as they are ----------------------------
const changeIds = new Set(items.filter((i) => i.change && regById.has(String(i.courseCreationId))).map((i) => String(i.courseCreationId)));
for (const reg of registered) {
  const id = String(reg.courseCreationId);
  if (removeIds.has(id) || changeIds.has(id)) continue;
  const row = rowFor(reg);
  if (!row) continue; // not on Step 2 (e.g. another campus): the request check below still requires it
  const checkbox = checkboxOf(row); const select = selectOf(row);
  if (select && reg.sectionCreationId && String(select.value) !== String(reg.sectionCreationId) && [...select.options].some((o) => String(o.value) === String(reg.sectionCreationId))) jq(select).val(String(reg.sectionCreationId)).trigger("change");
  if (checkbox && !checkbox.checked && !checkbox.disabled) checkbox.click();
}

// --- 5. Removals (only the ones the student confirmed) -----------------------
const removed = [];
for (const id of removeIds) {
  const reg = regById.get(id);
  const result = { code: reg ? reg.code : "", requestedSection: reg ? reg.section : "", courseCreationId: id, status: "pending", section: reg ? reg.section : "", sectionCreationId: reg ? String(reg.sectionCreationId || "") : "", usedBackup: false, notes: [], action: "remove" };
  results.push(result);
  if (!reg) { result.status = "not-enlisted"; continue; }
  const row = rowFor(reg);
  const checkbox = checkboxOf(row);
  if (!row || !checkbox) return abort("remove-not-on-page", `${reg.code} isn't on the Archers Hub enlistment page, so ArcherPlan can't remove it. Nothing was saved.`);
  if (checkbox.disabled) return abort("remove-locked", `Archers Hub won't let you remove ${reg.code} here (it may be required). Nothing was saved.`);
  if (checkbox.checked) checkbox.click();
  await until(() => !checkbox.checked, 600, 30);
  if (checkbox.checked) return abort("remove-failed", `Archers Hub kept ${reg.code} selected. Nothing was saved.`);
  result.status = "selected";
  removed.push(id);
}

// --- 6. Additions and section changes ----------------------------------------
for (const item of items) {
  const id = String(item.courseCreationId || "");
  const result = { code: item.code || "", requestedSection: item.section || "", courseCreationId: id, status: "pending", section: "", sectionCreationId: "", usedBackup: false, notes: [], action: changeIds.has(id) ? "change" : "add" };
  results.push(result);
  if (regById.has(id) && !changeIds.has(id)) {
    const reg = regById.get(id);
    result.status = "already-enlisted"; result.section = reg.section; result.sectionCreationId = String(reg.sectionCreationId || "");
    continue;
  }
  if (removeIds.has(id)) { result.status = "selection-failed"; result.notes.push("Also marked for removal"); continue; }
  const row = rowFor(item);
  if (!row) { result.status = "course-not-listed"; result.notes.push("Archers Hub does not list this course for you this term."); continue; }
  const select = selectOf(row);
  const checkbox = checkboxOf(row);
  if (!select || !checkbox) { result.status = "course-not-selectable"; continue; }
  if (checkbox.disabled && !checkbox.checked) { result.status = "course-not-selectable"; result.notes.push("Archers Hub locked this course (prerequisite or rule)."); continue; }
  const candidates = [{ sectionCreationId: item.sectionCreationId, section: item.section, backup: false }, ...(item.backups || []).map((b) => ({ sectionCreationId: b.sectionCreationId, section: b.section, backup: true }))];
  let chosen = null;
  for (let index = 0; index < candidates.length; index++) {
    const candidate = candidates[index];
    if (skip.has(id + "|" + String(candidate.sectionCreationId))) { result.notes.push((candidate.section || "section") + " skipped after a full-section reply"); continue; }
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
const picked = results.filter((r) => r.action !== "remove" && r.status === "selected");
const failed = results.filter((r) => r.action !== "remove" && !["selected", "already-enlisted"].includes(r.status));
const plan = {
  keep: registered.filter((r) => !removeIds.has(String(r.courseCreationId)) && !changeIds.has(String(r.courseCreationId))).map((r) => [String(r.courseCreationId), String(r.sectionCreationId || "")]),
  add: picked.map((r) => [r.courseCreationId, r.sectionCreationId]),
  remove: removed,
  forced
};
const forcedCodes = forced.map((id) => { const row = courseRows().find((r) => idOfRow(r) === id); return row ? codeOfRow(row) : id; });

if (dryRun) {
  restore();
  return { ok: failed.length === 0, status: "preview", message: failed.length ? failed.length + " class(es) cannot be selected right now." : "Every change can be made on the live page.", results, registered, forced: forcedCodes, pageTermId: pageTerm, marks, elapsedMs: Math.round(performance.now() - started) };
}
if (!picked.length && !removed.length) {
  restore();
  const already = results.length && results.every((r) => r.status === "already-enlisted");
  return already
    ? { ok: true, status: "nothing-to-change", message: "Everything is already enlisted.", results, registered, marks }
    : { ok: false, status: "selection-failed", message: "None of the classes could be selected on Archers Hub.", results, registered, marks };
}
if (failed.length && !allowPartial) return abort("selection-failed", `${failed.map((r) => r.code).join(", ")} couldn't be selected, so nothing was saved (your other changes depend on it).`);

// --- 7. Save & Next ----------------------------------------------------------
const button = document.getElementById("btnEnlistment");
if (!button || button.disabled || !visible(button)) return abort("save-unavailable", "Archers Hub did not offer Save & Next for this account.");
window.__apLastSave = null;
window.__apPlan = plan;
const noticesBefore = notices();
window.__apDriving = true;
let described = null;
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
  if (outcome === "response" && save && save.blocked) return abort("final-submit-blocked", "ArcherPlan blocked a Final Submit request.");
  if (outcome === "response" && save && save.unsafe) {
    const name = (id) => { const reg = regById.get(id); if (reg) return reg.code; const row = courseRows().find((r) => idOfRow(r) === id); return row ? codeOfRow(row) : id; };
    const kinds = { drop: "would have been removed", section: "would have changed section", "not-removed": "wasn't removed", unexpected: "would have been added", empty: "nothing would have stayed enlisted", command: "Archers Hub tried a different kind of save", "no-plan": "nothing was confirmed" };
    const detail = save.problems.slice(0, 3).map((p) => (p.id && p.kind !== "command" ? `${name(p.id)} ${kinds[p.kind]}` : kinds[p.kind])).join("; ");
    return abort("blocked-unsafe", `ArcherPlan stopped the save: ${detail}. Nothing was saved.`);
  }
  if (outcome === "response" && save && save.error) return abort("request-failed", "Archers Hub did not accept the request (" + save.error + ").");
  if (outcome === "response" && save) {
    described = AP.describeSaveCode(save.response);
    const sentKeys = new Set((save.sent || []).map((x) => x.courseCreationId + "|" + x.sectionCreationId));
    const sentIds = new Set((save.sent || []).map((x) => x.courseCreationId));
    for (const r of results) {
      if (r.status !== "selected") continue;
      if (!described.ok) r.status = "rejected";
      else if (r.action === "remove") r.status = sentIds.has(r.courseCreationId) ? "not-sent" : "removed";
      else r.status = sentKeys.has(r.courseCreationId + "|" + r.sectionCreationId) ? "saved" : "not-sent";
    }
    Object.assign(described, { sentCount: (save.sent || []).length, responseCode: String(save.response || "").slice(0, 40) });
  } else {
    const message = notices();
    const full = /capacity|full|no (?:available )?slot/i.test(message);
    return Object.assign(abort(outcome === "notice" ? (full ? "section-full" : "validation-blocked") : "save-timeout", message || "Archers Hub did not answer Save & Next in time."), { elapsedMs: Math.round(performance.now() - started) });
  }
} finally {
  window.__apDriving = false;
  window.__apPlan = null;
}

// --- 8. Check what Archers Hub has now ---------------------------------------
let after = null;
let verify = null;
if (described.ok) {
  try { after = await AP.readRegistered(10000); } catch { after = null; }
  if (after) {
    const now = new Map(after.items.map((r) => [String(r.courseCreationId), r]));
    const nowCodes = new Set(after.items.map((r) => String(r.code).toUpperCase()));
    const has = (id, code) => now.has(String(id)) || nowCodes.has(String(code || "").toUpperCase());
    verify = {
      missing: plan.keep.filter(([id]) => !has(id, (regById.get(id) || {}).code)).map(([id]) => (regById.get(id) || {}).code || id),
      notRemoved: removed.filter((id) => now.has(id)).map((id) => (regById.get(id) || {}).code || id),
      notAdded: picked.filter((r) => !now.has(String(r.courseCreationId))).map((r) => r.code)
    };
    verify.ok = !verify.missing.length && !verify.notRemoved.length;
  }
}
mark("verified");
return Object.assign({}, described, { results, registered: after ? after.items : null, before: registered, forced: forcedCodes, verify, marks, elapsedMs: Math.round(performance.now() - started) });
