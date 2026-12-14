// Task: list campuses and academic sessions from Course Finder.
// ARGS: {}. Returns { ok, campus, sessions: Session[] }.
const dropdowns = await AP.post("/CourseFinder/GetAllDropDownList/", {}, { timeoutMs: 15000 });
const campuses = AP.pickArray(dropdowns, ["CampusDrp", "CampusList", "Campus"]);
const sessions = AP.pickArray(dropdowns, ["SessionDrp", "AcademicSessionDrp", "SessionList"]).map(AP.normalizeSession).filter((session) => session.id);
const campus = campuses.find((x) => Number(x.IS_STUDENT_CAMPUS) === 1) || campuses.find((x) => /manila/i.test(x.CAMPUSNAME || x.CAMPUS_NAME || "")) || campuses[0];
return {
  ok: true,
  campus: campus ? { id: String(campus.CAMPUSNO ?? campus.CAMPUS_NO ?? campus.ID ?? ""), name: AP.text(campus.CAMPUSNAME || campus.CAMPUS_NAME || "") } : null,
  sessions
};
