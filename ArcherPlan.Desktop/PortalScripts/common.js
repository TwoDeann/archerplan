// ArcherPlan portal helpers. Runs inside the signed-in Archers Hub page
// (same-origin fetch, real cookies) and in Node for tests. Pure helpers only:
// no DOM access here. Loaded before every task script as `AP`.
var AP = (function () {
  "use strict";
  const DAY_MAP = { MON: "Mon", MONDAY: "Mon", M: "Mon", TUE: "Tue", TUESDAY: "Tue", T: "Tue", WED: "Wed", WEDNESDAY: "Wed", W: "Wed", THU: "Thu", THURSDAY: "Thu", H: "Thu", FRI: "Fri", FRIDAY: "Fri", F: "Fri", SAT: "Sat", SATURDAY: "Sat", S: "Sat", SUN: "Sun", SUNDAY: "Sun", U: "Sun" };

  const text = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

  function pick(object, keys) {
    if (!object || typeof object !== "object") return "";
    for (const key of keys) {
      const value = object[key];
      if (value !== undefined && value !== null && String(value).trim() !== "") return value;
    }
    const lower = new Map(Object.keys(object).map((key) => [key.toLowerCase(), key]));
    for (const key of keys) {
      const real = lower.get(String(key).toLowerCase());
      if (real !== undefined) {
        const value = object[real];
        if (value !== undefined && value !== null && String(value).trim() !== "") return value;
      }
    }
    return "";
  }

  function pickArray(object, keys) {
    if (Array.isArray(object)) return object;
    for (const key of keys) if (Array.isArray(object?.[key])) return object[key];
    return [];
  }

  function to24(value) {
    const match = String(value ?? "").trim().match(/(\d{1,2})(?::?(\d{2}))?(?::\d{2})?\s*(AM|PM)?/i);
    if (!match) return "";
    let hour = Number(match[1]);
    const minute = Number(match[2] || 0);
    if (match[3]) { hour %= 12; if (match[3].toUpperCase() === "PM") hour += 12; }
    if (hour > 23 || minute > 59) return "";
    return String(hour).padStart(2, "0") + ":" + String(minute).padStart(2, "0");
  }

  // Portal schedule text: "[MONDAY - 9:15 AM - 10:45 AM : Room - GK304A] [THURSDAY - ...]"
  // Step 3 / registered rows use the same bracket form with "-" before the room.
  function parseSchedule(raw) {
    const source = String(raw ?? "");
    const meetings = [];
    const re = /\[\s*([A-Za-z]+)\s*-\s*(\d{1,2}:?\d{2}(?::\d{2})?\s*(?:AM|PM)?)\s*-\s*(\d{1,2}:?\d{2}(?::\d{2})?\s*(?:AM|PM)?)\s*[-:]?\s*([^\]]*?)\s*\]/gi;
    let match;
    while ((match = re.exec(source))) {
      const day = DAY_MAP[match[1].toUpperCase()] || "";
      const start = to24(match[2]);
      const end = to24(match[3]);
      const room = match[4].replace(/^[:\-\s]*/, "").replace(/^Room\s*[-:]\s*/i, "").trim();
      if (day && start && end) meetings.push({ day, start, end, room, online: /online|virtual|zoom|remote/i.test(room) });
    }
    if (meetings.length) return dedupeMeetings(meetings);
    // Fallback: "MTH 09:15-10:45 GK304A" style.
    const loose = /\b(M|T|W|H|TH|F|S|SU|MON|TUE|WED|THU|FRI|SAT|SUN)+\b[^0-9]*(\d{1,2}:?\d{2}\s*(?:AM|PM)?)\s*-\s*(\d{1,2}:?\d{2}\s*(?:AM|PM)?)/i.exec(source);
    if (loose) {
      const start = to24(loose[2]); const end = to24(loose[3]);
      const days = expandDayLetters(loose[0].split(/[^A-Za-z]/)[0]);
      for (const day of days) if (start && end) meetings.push({ day, start, end, room: "", online: /online/i.test(source) });
    }
    return dedupeMeetings(meetings);
  }

  function expandDayLetters(token) {
    const upper = String(token || "").toUpperCase();
    const out = [];
    let i = 0;
    while (i < upper.length) {
      if (upper.startsWith("TH", i)) { out.push("Thu"); i += 2; continue; }
      if (upper.startsWith("SU", i)) { out.push("Sun"); i += 2; continue; }
      const day = DAY_MAP[upper[i]];
      if (day) out.push(day);
      i += 1;
    }
    return [...new Set(out)];
  }

  function dedupeMeetings(meetings) {
    const seen = new Set();
    return meetings.filter((m) => { const key = [m.day, m.start, m.end, m.room].join("|"); if (seen.has(key)) return false; seen.add(key); return true; });
  }

  function modalityOf(meetings) {
    if (!meetings.length) return "F2F";
    const online = meetings.filter((m) => m.online).length;
    if (online === meetings.length) return "Online";
    return online ? "Hybrid" : "F2F";
  }

  function parseSessionName(name) {
    const value = String(name || "");
    const ay = value.match(/(20\d{2})\s*[-–\/]\s*(20\d{2})/);
    const term = value.match(/term\s*(\d)|(\d)(?:st|nd|rd|th)\s*term|\bT(\d)\b/i);
    return { startYear: ay ? Number(ay[1]) : null, ay: ay ? ay[1] + "-" + ay[2] : "", termNumber: term ? Number(term[1] || term[2] || term[3]) : null };
  }

  function normalizeSession(row) {
    const id = String(pick(row, ["ACADEMIC_SESSION_ID", "ACADEMICSESSIONID", "ID", "VALUE"]) || "");
    const name = text(pick(row, ["ACADEMIC_SESSION_NAME", "SESSION_NAME", "ACADEMIC_SESSION", "TEXT", "NAME"]));
    const parsed = parseSessionName(name);
    const current = pick(row, ["IS_CURRENT_SESSION", "IS_CURRENT", "ISCURRENT"]);
    return { id, name, ay: parsed.ay, startYear: parsed.startYear, termNumber: parsed.termNumber, isCurrent: current === true || Number(current) === 1 };
  }

  function normalizeCourse(item, termId) {
    const label = text(pick(item, ["COURSE_NAME", "COURSE_FULL_NAME", "TEXT", "COURSENAME"]));
    const split = label.indexOf(" - ");
    const explicitCode = text(pick(item, ["COURSE_CODE", "CODE", "COURSECODE"]));
    const code = (explicitCode || (split >= 0 ? label.slice(0, split) : label)).trim();
    const name = (split >= 0 && !explicitCode ? label.slice(split + 3) : text(pick(item, ["SUBJECT_NAME", "COURSE_TITLE"])) || (split >= 0 ? label.slice(split + 3) : label)).trim();
    const courseCreationId = String(pick(item, ["COURSE_CREATION_ID", "COURSE_CREATIONID", "COURSE_CREATION_NO", "COURSE_ID", "VALUE", "ID"]) || "").trim();
    return code && courseCreationId ? { code, name: name === code ? "" : name, courseCreationId, termId: String(termId || "") } : null;
  }

  function normalizeOffering(row, course, termId) {
    const schedule = String(pick(row, ["SCHEDULE", "SCHEDULES", "SCHEDULE_DISPLAY", "OVERALL_SCHEDULE"]) || "");
    const meetings = parseSchedule(schedule);
    const capacity = Number(pick(row, ["CAPACITY", "ENROLL_CAP", "ENROLL_CAPACITY", "MAX_CAPACITY"]) || 0);
    const enlisted = Number(pick(row, ["ENLISTED", "ENROLLED", "ENROLL_COUNT", "TOTAL_ENLISTED"]) || 0);
    const courseCreationId = String(pick(row, ["COURSE_CREATION_ID", "COURSE_CREATIONID", "COURSE_CREATION_NO", "COURSE_ID"]) || course?.courseCreationId || "").trim();
    const sectionCreationId = String(pick(row, ["SECTION_CREATION_ID", "SECTION_CREATIONID", "SECTION_CREATION_NO", "SECTION_ID", "SECTION_NO"]) || "").trim();
    const section = text(pick(row, ["SECTION_NAME", "SECTION", "SECTION_CODE"]));
    if (!courseCreationId || (!sectionCreationId && !section)) return null;
    const professor = text(pick(row, ["MAIN_TEACHER", "TEACHER_NAME", "TEACHER", "PROFESSOR", "FACULTY_NAME"])) || "TBA";
    return {
      id: courseCreationId + "-" + (sectionCreationId || section),
      termId: String(termId || ""),
      code: course?.code || text(pick(row, ["COURSE_CODE", "CODE"])),
      name: course?.name || text(pick(row, ["COURSE_NAME", "SUBJECT_NAME"])),
      courseCreationId,
      sectionCreationId,
      batchCreationId: String(pick(row, ["BATCH_CREATION_ID"]) || ""),
      section,
      professor,
      credits: Number(pick(row, ["CREDITS", "UNITS"]) || 0) || 3,
      subjectType: text(pick(row, ["SUBJECT_TYPE", "COURSE_TYPE", "COURSE_TYPE_NAME"])),
      meetings,
      modality: modalityOf(meetings),
      capacity,
      enlisted,
      slots: Math.max(0, capacity - enlisted),
      remark: text(pick(row, ["SECTION_REMARK", "REMARK"])),
      schedule
    };
  }

  function normalizeRegistered(row, termId) {
    const schedule = String(pick(row, ["OVERALL_SCHEDULE", "SCHEDULE", "SCHEDULES"]) || "");
    const meetings = parseSchedule(schedule);
    const code = text(pick(row, ["COURSE_CODE", "CODE"]));
    const section = text(pick(row, ["SECTION_NAME", "SECTION"]));
    if (!code || !section) return null;
    const courseCreationId = String(pick(row, ["COURSE_CREATION_ID"]) || "");
    const sectionCreationId = String(pick(row, ["SECTION_CREATION_ID"]) || "");
    return {
      id: courseCreationId && sectionCreationId ? courseCreationId + "-" + sectionCreationId : "saved:" + code + "|" + section,
      termId: String(termId || ""), code, name: text(pick(row, ["COURSE_NAME"])), courseCreationId, sectionCreationId, section,
      professor: text(pick(row, ["MAIN_TEACHER", "TEACHER_NAME"])) || "", credits: Number(pick(row, ["CREDITS"]) || 0),
      subjectType: text(pick(row, ["COURSE_TYPE_NAME", "COURSE_TYPE"])), meetings, modality: modalityOf(meetings),
      capacity: 0, enlisted: 0, slots: 0, schedule, saved: true
    };
  }

  // Classes already saved for the open enlistment term, read fresh
  // (GetAllDropDown RegisteredCourses). null when Archers Hub didn't send the list.
  async function readRegistered(timeoutMs) {
    const data = await post("/Enlistment_V2/GetAllDropDown/", {}, { timeoutMs: timeoutMs || 10000 });
    if (!data || !Array.isArray(data.RegisteredCourses)) return null;
    const rule = (data.EnlistmentRuleConfiguration || [])[0] || null;
    const student = (data.StudentCurrentDetail || [])[0] || null;
    const termId = String((rule && rule.ACADEMIC_SESSION_ID) || (student && student.ACADEMIC_SESSION_ID) || "");
    return { termId, open: !!rule, items: data.RegisteredCourses.map((row) => normalizeRegistered(row, termId)).filter(Boolean) };
  }

  // The Save & Next safety check, run on the exact CourseSelectionList the page
  // is about to send. Save & Next REPLACES the enlisted list, so anything left
  // out is dropped. expect = { keep: [[courseId, sectionId or ""]], add: [[courseId, sectionId]],
  // remove: [courseId], forced: [courseId] (checked by Archers Hub itself) }.
  // Returns [] when the request does exactly what was confirmed.
  function checkEnlistPayload(list, expect) {
    const problems = [];
    const sent = new Map();
    for (const x of Array.isArray(list) ? list : []) sent.set(String(x && x.COURSE_CREATION_ID), String(x && x.SECTION_CREATION_ID));
    if (!sent.size) problems.push({ kind: "empty", id: "" });
    for (const [id, section] of expect.keep || []) {
      if (!sent.has(String(id))) problems.push({ kind: "drop", id: String(id) });
      else if (section && sent.get(String(id)) !== String(section)) problems.push({ kind: "section", id: String(id) });
    }
    for (const id of expect.remove || []) if (sent.has(String(id))) problems.push({ kind: "not-removed", id: String(id) });
    const known = new Set([...(expect.keep || []).map((k) => String(k[0])), ...(expect.add || []).map((k) => String(k[0])), ...(expect.forced || []).map(String)]);
    for (const id of sent.keys()) if (!known.has(id) && !(expect.remove || []).map(String).includes(id)) problems.push({ kind: "unexpected", id });
    return problems;
  }

  // Save & Next response codes from Enlistment_V2.js SubmitEnlistment (~line 3741).
  function describeSaveCode(raw) {
    const code = String(raw ?? "").trim();
    if (code === "1") return { ok: true, status: "saved", message: "Archers Hub saved your classes (Save & Next)." };
    if (code === "-777") return { ok: false, status: "over-credit-limit", message: "Archers Hub rejected the save: more units than your limit." };
    if (code === "-7") return { ok: false, status: "already-completed", message: "Archers Hub says your enlistment is already completed." };
    if (code === "-120") return { ok: false, status: "withdrawn", message: "Archers Hub says your admission was withdrawn, so enlistment is blocked." };
    if (code === "-786") return { ok: false, status: "portal-rejected", message: "Archers Hub rejected the save (code -786)." };
    return { ok: false, status: "portal-rejected", message: "Archers Hub answered with an unexpected result: " + code.slice(0, 160) };
  }

  // Section option labels in Step 2 look like "S11 (12)" or "S11 - Slots: 12";
  // returns the available-slot count when the label carries one, else null.
  function slotsFromLabel(label) {
    const value = String(label || "");
    const explicit = value.match(/(?:slots?|avail(?:able)?|vacan\w*)\s*[:\-]?\s*(\d+)/i);
    if (explicit) return Number(explicit[1]);
    const paren = value.match(/\((\d+)\)\s*$/);
    return paren ? Number(paren[1]) : null;
  }

  function sectionToken(value) {
    const match = String(value || "").match(/\b[A-Z]{1,3}\d{1,3}[A-Z]{0,2}\b/i);
    return (match ? match[0] : String(value || "")).replace(/[^a-z0-9]/gi, "").toUpperCase();
  }

  async function post(url, values, options) {
    const opts = options || {};
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs || 15000);
    try {
      const isJson = !!opts.json;
      const response = await fetch(url, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": isJson ? "application/json;charset=utf-8" : "application/x-www-form-urlencoded; charset=UTF-8", "X-Requested-With": "XMLHttpRequest" },
        body: isJson ? JSON.stringify(values || {}) : new URLSearchParams(values || {}).toString(),
        signal: controller.signal
      });
      const body = await response.text();
      const serverDate = response.headers.get("date") || "";
      if (response.status === 401 || response.status === 403 || /<input[^>]+type=["']?password/i.test(body) || /\/Account\/Login|signin/i.test(response.url || "")) {
        const error = new Error("Your Archers Hub session ended. Sign in again."); error.status = "authentication-required"; throw error;
      }
      if (!response.ok) { const error = new Error("Archers Hub returned HTTP " + response.status); error.status = "http-" + response.status; throw error; }
      if (opts.raw) return { body, serverDate };
      try { const data = JSON.parse(body); return opts.withDate ? { data, serverDate } : data; }
      catch { const error = new Error("Archers Hub returned a page instead of data. Sign in again."); error.status = "authentication-required"; throw error; }
    } finally { clearTimeout(timer); }
  }

  async function pool(items, limit, worker) {
    let cursor = 0;
    const runners = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
      while (cursor < items.length) { const index = cursor++; await worker(items[index], index); }
    });
    await Promise.all(runners);
  }

  return { DAY_MAP, text, pick, pickArray, to24, parseSchedule, expandDayLetters, modalityOf, parseSessionName, normalizeSession, normalizeCourse, normalizeOffering, normalizeRegistered, readRegistered, checkEnlistPayload, describeSaveCode, slotsFromLabel, sectionToken, post, pool };
})();
