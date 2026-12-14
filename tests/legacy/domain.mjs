export function normalizeTime(value) {
  const match = String(value).trim().toUpperCase().match(/^(\d{1,2}):(\d{2})(?:\s*(AM|PM))?/);
  let hours = Math.max(0, Math.min(23, Number(match?.[1] || 0)));
  const minutes = Math.max(0, Math.min(59, Number(match?.[2] || 0)));
  if (match?.[3] === "PM" && hours < 12) hours += 12;
  if (match?.[3] === "AM" && hours === 12) hours = 0;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

export function minutesFromTime(value) {
  const normalized = normalizeTime(value);
  const [hours, minutes] = normalized.split(":").map(Number);
  return hours * 60 + minutes;
}

export function overlaps(a, b) {
  return a.day === b.day && minutesFromTime(a.start) < minutesFromTime(b.end) && minutesFromTime(b.start) < minutesFromTime(a.end);
}

export function conflictsFor(events) {
  const conflictIds = new Set();
  for (let i = 0; i < events.length; i += 1) {
    for (let j = i + 1; j < events.length; j += 1) {
      if (events[i]?.classId && events[i].classId === events[j]?.classId) continue;
      if (overlaps(events[i], events[j])) {
        conflictIds.add(events[i].id);
        conflictIds.add(events[j].id);
      }
    }
  }
  return conflictIds;
}

export function countConflicts(events) {
  let count = 0;
  for (let i = 0; i < events.length; i += 1) {
    for (let j = i + 1; j < events.length; j += 1) {
      if (events[i]?.classId && events[i].classId === events[j]?.classId) continue;
      if (overlaps(events[i], events[j])) count += 1;
    }
  }
  return count;
}

export function formatTime(value) {
  const [hours, minutes] = normalizeTime(value).split(":").map(Number);
  const suffix = hours >= 12 ? "PM" : "AM";
  const twelveHour = hours % 12 || 12;
  return `${twelveHour}:${String(minutes).padStart(2, "0")} ${suffix}`;
}

export function manilaNow(date = new Date()) {
  return new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(date);
}

export function parseCourseSearchQuery(value) {
  const raw = String(value || "").trim();
  const tokens = raw.toLowerCase().split(/\s+/).filter(Boolean);
  let section = "";
  if (tokens.length > 1 && /^[a-z]{1,3}\d{1,3}[a-z]{0,2}$/.test(tokens.at(-1))) section = tokens.pop();
  return { raw, courseQuery: tokens.join(" "), sectionQuery: section };
}

export function classMatches(item, query, filter = "all") {
  const { courseQuery, sectionQuery } = parseCourseSearchQuery(query);
  const days = Array.isArray(item?.days) ? item.days : [item?.days || ""];
  const haystack = [item?.code, item?.name, item?.professor, item?.modality, item?.section, days.join(" ")].join(" ").toLowerCase();
  const normalizedSection = String(item?.section || "").replace(/\s+/g, "").toLowerCase();
  const filterMatch = filter === "all" || String(item?.modality || "").toLowerCase() === filter;
  const sectionMatch = !sectionQuery || normalizedSection === sectionQuery || normalizedSection.startsWith(sectionQuery);
  return filterMatch && sectionMatch && (!courseQuery || haystack.includes(courseQuery));
}

export function meetingModality(meeting, classItem = {}) {
  const room = String(meeting?.room || "");
  if (/online|zoom|canvas/i.test(room)) return "Online";
  if (room && !/tba/i.test(room)) return "Onsite";
  return String(classItem.modality || "").toLowerCase() === "online" ? "Online" : "Onsite";
}

export function meetingOccurrences(classItem) {
  if (Array.isArray(classItem?.meetings) && classItem.meetings.length) {
    return classItem.meetings.map((meeting) => ({ day: meeting.day, start: meeting.start || classItem.start, end: meeting.end || classItem.end, room: meeting.room || classItem.room || "TBA", modality: meetingModality(meeting, classItem) }));
  }
  const days = Array.isArray(classItem?.days) ? classItem.days : [classItem?.days || "Mon"];
  return days.map((day) => ({ day, start: classItem.start, end: classItem.end, room: classItem.room || "TBA", modality: meetingModality({ room: classItem.room }, classItem) }));
}
