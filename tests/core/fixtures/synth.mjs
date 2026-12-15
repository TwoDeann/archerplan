// Deterministic synthetic DLSU-like catalog (invented data) for tests and the dev mock.
export function rng(seed = 7) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

const PREFIXES = ["CCPROG", "CSMATH", "CCDSTRU", "CSARCH", "LBYCPA", "GEMATMW", "GEUSELF", "GEPCOMM", "GEETHIC", "GESTSOC", "GEARTAP", "LCLSONE", "LCLSTWO", "LCFAITH", "NSTP", "PEDANCE", "PEFITNS", "ENGPHYS", "ECONOMI", "ACCTG", "MKTGMAN", "PSYCHOL", "BIOLOGY", "CHEMIST", "HISTORY", "FILIPIN", "MANAGEM", "FINANCE", "STATIST", "COMPSCI"];
const WORDS = ["Introduction to", "Advanced", "Principles of", "Foundations of", "Applied", "Topics in", "Seminar on", "Laboratory for"];
const SUBJECTS = ["Programming", "Discrete Structures", "Mathematics in the Modern World", "Understanding the Self", "Purposive Communication", "Ethics", "Science and Society", "Art Appreciation", "Lasallian Studies", "Physics", "Economics", "Accounting", "Marketing", "Psychology", "Biology", "Chemistry", "Philippine History", "Filipino", "Management", "Finance", "Statistics", "Data Structures", "Computer Architecture"];
export const SURNAMES = ["Santos", "Reyes", "Cruz", "Bautista", "Ocampo", "Garcia", "Mendoza", "Torres", "Aquino", "Ramos", "Villanueva", "Castillo", "Navarro", "Dela Cruz", "Gonzales", "Lim", "Tan", "Uy", "Sy", "Chua"];
export const GIVEN = ["Ana", "Jose", "Maria", "Paolo", "Bea", "Carlo", "Isabel", "Miguel", "Liza", "Ramon"];
const PATTERNS = [["Mon", "Thu"], ["Tue", "Fri"], ["Wed", "Sat"], ["Mon", "Wed"], ["Tue", "Thu"], ["Fri"], ["Sat"], ["Wed"]];
const SLOTS = ["07:30", "09:15", "11:00", "12:45", "14:30", "16:15", "18:00"];
const addMinutes = (t, m) => { const [h, mm] = t.split(":").map(Number); const total = h * 60 + mm + m; return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`; };

export function synthCatalog({ courses = 1300, sectionsPerCourse = [4, 18], termId = "156", seed = 11 } = {}) {
  const r = rng(seed);
  const pick = (list) => list[Math.floor(r() * list.length)];
  const courseList = [];
  const offerings = [];
  const usedCodes = new Set();
  let sectionId = 50000;
  for (let i = 0; i < courses; i++) {
    let code;
    do { code = pick(PREFIXES) + (r() < 0.7 ? String(1 + Math.floor(r() * 4)) : ""); if (usedCodes.has(code)) code += String.fromCharCode(65 + Math.floor(r() * 26)); } while (usedCodes.has(code));
    usedCodes.add(code);
    const course = { code, name: `${pick(WORDS)} ${pick(SUBJECTS)}`, courseCreationId: String(3000 + i), termId };
    courseList.push(course);
    const count = sectionsPerCourse[0] + Math.floor(r() * (sectionsPerCourse[1] - sectionsPerCourse[0] + 1));
    for (let s = 0; s < count; s++) {
      const days = pick(PATTERNS);
      const start = pick(SLOTS);
      const duration = days.length === 1 ? 180 : 90;
      const online = r() < 0.3;
      const hybrid = !online && r() < 0.15;
      const capacity = 20 + Math.floor(r() * 25);
      const enlisted = Math.min(capacity, Math.floor(r() * (capacity + 10)));
      const meetings = days.map((day, k) => ({ day, start, end: addMinutes(start, duration), room: online || (hybrid && k === 1) ? "ONLINE" : `GK${300 + Math.floor(r() * 40)}`, online: online || (hybrid && k === 1) }));
      const sid = String(sectionId++);
      offerings.push({ id: `${course.courseCreationId}-${sid}`, termId, code, name: course.name, courseCreationId: course.courseCreationId, sectionCreationId: sid, section: `${pick(["S", "X", "Y", "Z"])}${String(11 + s).padStart(2, "0")}`, professor: `${pick(SURNAMES).toUpperCase()}, ${pick(GIVEN).toUpperCase()}`, credits: pick([3, 3, 3, 2, 1]), meetings, modality: online ? "Online" : hybrid ? "Hybrid" : "F2F", capacity, enlisted, slots: Math.max(0, capacity - enlisted), remark: "" });
    }
  }
  return { courses: courseList, offerings };
}
