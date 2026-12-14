// Task: index the Course Finder catalog for one term, streaming results.
// CourseFinder.js: GetCourseList {Campusno, AcademicSession} then GetCFData
// {Campusno, AcademicSession, Courseid} per course (~line 1616). Runs every
// request from this page with bounded concurrency; nothing navigates.
// ARGS: { campusId, termId, courseIds?: string[], knownCourses?: Course[], priority?: string[] (codes first), concurrency? }
const started = performance.now();
const { campusId, termId } = ARGS;
const concurrency = Math.max(2, Math.min(20, Number(ARGS.concurrency) || 12));
let courses;
if (Array.isArray(ARGS.courseIds) && ARGS.courseIds.length && Array.isArray(ARGS.knownCourses) && ARGS.knownCourses.length) {
  const wanted = new Set(ARGS.courseIds.map(String));
  courses = ARGS.knownCourses.filter((course) => wanted.has(String(course.courseCreationId)));
} else {
  const list = await AP.post("/CourseFinder/GetCourseList/", { Campusno: campusId, AcademicSession: termId }, { timeoutMs: 30000 });
  const seen = new Set();
  courses = AP.pickArray(list, ["CourseDrp", "CourseList", "Courses", "Data"]).map((row) => AP.normalizeCourse(row, termId)).filter((course) => course && !seen.has(course.courseCreationId) && seen.add(course.courseCreationId));
  STREAM("courses", { termId, courses });
  if (Array.isArray(ARGS.courseIds) && ARGS.courseIds.length) {
    const wanted = new Set(ARGS.courseIds.map(String));
    courses = courses.filter((course) => wanted.has(String(course.courseCreationId)));
  }
}
const priority = new Map((ARGS.priority || []).map((code, index) => [String(code).toUpperCase(), index]));
courses.sort((a, b) => (priority.has(a.code.toUpperCase()) ? priority.get(a.code.toUpperCase()) : 1e6) - (priority.has(b.code.toUpperCase()) ? priority.get(b.code.toUpperCase()) : 1e6));
let done = 0; let sections = 0; const failed = []; let batch = []; let lastFlush = performance.now();
const flush = (force) => {
  if (!batch.length && !force) return;
  if (!force && batch.length < 250 && performance.now() - lastFlush < 300) return;
  STREAM("batch", { termId, offerings: batch, done, total: courses.length, failed: failed.length });
  batch = []; lastFlush = performance.now();
};
await AP.pool(courses, concurrency, async (course) => {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await AP.post("/CourseFinder/GetCFData/", { Campusno: campusId, AcademicSession: termId, Courseid: course.courseCreationId }, { timeoutMs: 20000 });
      const rows = AP.pickArray(response, ["CFData", "CourseFinderData", "CourseSectionData", "Data", "Result"]);
      const offerings = rows.map((row) => AP.normalizeOffering(row, course, termId)).filter(Boolean);
      course.sectionCount = offerings.length;
      sections += offerings.length;
      batch.push(...offerings);
      break;
    } catch (error) {
      if (error && error.status === "authentication-required") throw error;
      if (attempt >= 3) { failed.push(course.courseCreationId); break; }
      await new Promise((resolve) => setTimeout(resolve, 350 * attempt));
    }
  }
  done += 1;
  flush(false);
});
flush(true);
return { ok: true, termId, courses, sections, failed, elapsedMs: Math.round(performance.now() - started) };
