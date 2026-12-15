// Task: Curriculum Progression (/StdCurriculumProgression/GetExamModelData/).
// ARGS: { studentId }. "registered" = taking it in the CURRENT term.
const studentId = ARGS.studentId || (document.querySelector("#hdnStudentId") || document.querySelector("#hdnStudId") || {}).value || "";
const data = await AP.post("/StdCurriculumProgression/GetExamModelData/", { studnetid: studentId }, { timeoutMs: 30000 });
const groups = [["CoreCourseData", "core"], ["Elective", "elective"], ["GobaleElective", "global-elective"], ["AdditionlaDetails", "additional"]];
const courses = [];
for (const [key, category] of groups) for (const item of (data[key] || [])) {
  const passed = Number(item.VALUE_ID) === 1 || Number(item.IS_CREDITED_SUB) === 1 || Number(item.IS_EXEMPTION_SUB) === 1 || Number(item.EQUIVALENCE_RESULT_STATUS) === 1;
  const failed = Number(item.VALUE_ID) === 2;
  const registered = Number(item.IS_REGISTERED) === 1;
  const status = passed ? "passed" : failed ? "failed" : registered ? "registered" : "not-taken";
  const prerequisiteText = String(item.PREREQUISITE || item.PRE_REQUISITE || item.PREREQUISITES || item.PRE_REQUISITE_COURSE || item.PREREQUISITE_COURSE || "");
  const prerequisites = [...new Set((prerequisiteText.toUpperCase().match(/\b(?:[A-Z]{2,6}\d{1,4}|[A-Z]{6,8}|[A-Z]{2,5}-[A-Z]{2,5})\b/g) || []))];
  // Every requisite-like field, typed: CO_* = co-requisite, SOFT_* = soft, otherwise from (H)/(S)/(C) marks; unknown = hard.
  const requisites = [];
  const seenReq = new Set();
  for (const [key, value] of Object.entries(item)) {
    if (!/REQ/i.test(key) || /STATUS|IS_|FLAG|_ID$/i.test(key) || value == null || typeof value === "object") continue;
    const keyType = /CO_?REQ/i.test(key) ? "C" : /SOFT/i.test(key) ? "S" : /HARD/i.test(key) ? "H" : "";
    for (const part of String(value).split(/[,;\n/]|\band\b/i)) {
      const mark = /\(C\)|co-?req/i.test(part) ? "C" : /\(S\)|soft/i.test(part) ? "S" : /\(H\)|hard/i.test(part) ? "H" : "";
      for (const code of part.toUpperCase().match(/\b(?:[A-Z]{2,6}\d{1,4}[A-Z]?|[A-Z]{6,8}|[A-Z]{2,5}-[A-Z]{2,5}\d)\b/g) || []) {
        if (seenReq.has(code) || /^(PREREQS?|COREQS?|PASSED|TAKEN|STANDING|NONE)$/.test(code) || code === AP.text(item.COURSE_CODE).toUpperCase()) continue;
        seenReq.add(code);
        requisites.push({ code, type: keyType || mark || "H" });
      }
    }
  }
  // The portal's own course type (major / GE / elective ...), if this record has one.
  const groupKey = Object.keys(item).find((k) => /(COURSE|SUBJECT)_?(TYPE|CATEGORY|GROUP|CLASS)(_NAME|_DESC)?$|^(CATEGORY|GROUP)_?(NAME|DESC)$/i.test(k) && typeof item[k] === "string" && item[k].length < 60);
  const group = groupKey ? AP.text(item[groupKey]) : "";
  courses.push({ code: AP.text(item.COURSE_CODE), name: AP.text(item.COURSE_NAME), category, group, credits: Number(item.CREDITS || 0), status, eligible: status === "failed" || status === "not-taken", grade: String(item.GRADE_NAME ?? ""), trimester: String(item.SEMESTER_NAME || ""), prerequisites, prerequisiteText, requisites });
}
const currentTermUnits = courses.filter((item) => item.status === "registered").reduce((sum, item) => sum + Number(item.credits || 0), 0);
const completedTerms = new Set(courses.filter((item) => item.status === "passed" && item.trimester).map((item) => item.trimester)).size;
const credits = (data.StudentCreadits || [])[0] || {};
return { ok: true, courses, summary: { required: Number(credits.TOTAL_CREDITS || 0), earned: Number(credits.CUMULATIVE_EARN_CREDIT || 0), currentTermUnits, completedTerms } };
