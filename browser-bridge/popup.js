const status = document.querySelector("#status");

function setStatus(message, error = false) {
  status.textContent = message;
  status.style.color = error ? "#ff9daa" : "#95e3c6";
}

function parseVisibleArcherEyePage() {
  // The old single-profile selector (document.querySelectorAll("main h1,h1")) is intentionally broadened below.
  const text = document.body.innerText || "";
  const normalize = (value) => String(value || "").trim().replace(/\s+/g, " ");
  const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const isProfessorName = (value) => {
    const candidate = normalize(value).replace(/^Professor\s+/i, "");
    return /^[A-ZÀ-ÖØ-Ý' .-]+,\s+[A-ZÀ-ÖØ-Ý' .-]+$/i.test(candidate) && candidate.split(/[\s,]+/).filter(Boolean).length >= 3;
  };
  const headingCandidates = [...document.querySelectorAll("main h1,main h2,main h3,main h4,h1,h2,h3,h4")]
    .map((node) => normalize(node.textContent).split(/\r?\n/)[0])
    .filter((value, index, all) => value && all.indexOf(value) === index);
  const visibleName = headingCandidates.find((value) => isProfessorName(value)) || normalize(text.match(/(?:^|\n)Professor\s+([^\r\n]+)/im)?.[1] || "");
  const professorName = visibleName.replace(/^Professor\s+/i, "").trim().replace(/\s+/g, " ");
  if (!isProfessorName(professorName)) throw new Error("An ArcherEye professor result with the source full name was not visible.");
  const slug = location.pathname.match(/\/professor\/([^/]+)/)?.[1] || [...document.querySelectorAll('a[href*="/professor/"]')]
    .map((link) => String(link.href || "").match(/\/professor\/([^/?#]+)/)?.[1]).find(Boolean);
  const readMetric = (labels) => {
    for (const label of (Array.isArray(labels) ? labels : [labels])) {
      const match = text.match(new RegExp(`${escape(label)}[\\s\\S]{0,100}?(\\d{1,3}(?:\\.\\d+)?\\s*%|Yes|No)`, "i"));
      if (match?.[1]) return match[1].replace(/\s+/g, "");
    }
    return "—";
  };
  const workloadStart = text.search(/Workload(?: Distribution| Rating)?/i);
  const workloadText = workloadStart >= 0 ? text.slice(workloadStart, workloadStart + 600) : text;
  const workloadCounts = ["Low", "Medium", "High"].map((label) => ({ label, value: Number(workloadText.match(new RegExp(`${label}[^0-9]{0,30}(\\d+)%?`, "i"))?.[1] || 0) }));
  const dominant = [...workloadCounts].sort((a, b) => b.value - a.value)[0];
  const workload = dominant?.value ? dominant.label : workloadText.match(/\b(Low|Medium|High)\b/i)?.[1] || "—";
  const reviewMatch = text.match(/(?:Out of\s*)?(\d+)\s*(?:total\s+)?(?:Students?|Reviews?)/i);
  return { slug, professorName, queryMode: "preserve-visible-full-name", nameFormat: "source-full-name", url: location.href, stats: { again: readMetric(["Would Take It Again", "Would Take Again", "Retake?" ]), attainable: readMetric(["4.0 Attainable", "4.0 attainable?" ]), leniency: readMetric(["Deadline Leniency", "Deadline leniency", "Leniency"]), workload, reviews: reviewMatch ? Number(reviewMatch[1]) : 0 } };
}
function parseVisibleCourseFinder() {
  if (!location.hostname.includes("archershub.dlsu.edu.ph") || !location.pathname.toLowerCase().includes("coursefinder")) throw new Error("Open the Archers Hub Course Finder first.");
  const selected = document.querySelector("#ddlSelectCourse option:checked")?.textContent?.trim() || "";
  const [code = "", ...nameParts] = selected.split(" - ");
  const rows = [...document.querySelectorAll("#tblCourseSelection tbody tr")];
  const offerings = rows.map((row) => {
    const cells = [...row.querySelectorAll("td")].map((cell) => cell.textContent.trim());
    if (cells.length < 7 || !code) return null;
    const schedule = cells[4] || "";
    const dayMatch = schedule.match(/(Mon|Tue|Wed|Thu|Fri|Sat|Sun)/gi) || [];
    const times = schedule.match(/(\d{1,2}:\d{2})\s*(?:-|–)\s*(\d{1,2}:\d{2})/);
    return { code, name: nameParts.join(" - ") || code, professor: cells[1] || "Faculty TBA", credits: Number(cells[2]) || 3, section: cells[3] || "", schedule, days: [...new Set(dayMatch.map((day) => day[0].toUpperCase() + day.slice(1).toLowerCase()))], start: times?.[1] || "08:00", end: times?.[2] || "09:30", capacity: Number(cells[5]) || 0, enlisted: Number(cells[6]) || 0, modality: "F2F" };
  }).filter(Boolean);
  return { term: document.querySelector("#ddlSelectAcadSession option:checked")?.textContent?.trim() || "current", url: location.href, offerings };
}

document.querySelector("#sync").addEventListener("click", async () => {
  try {
    setStatus("Reading the visible ArcherEye result…");
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: parseVisibleArcherEyePage });
    const response = await fetch("http://127.0.0.1:4173/api/bridge/archereye", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(result) });
    if (!response.ok) throw new Error("Local ArcherPlan app is offline.");
    setStatus(`Synced ${result.professorName}. Refresh ArcherPlan to apply the live signal.`);
  } catch (error) {
    setStatus(error.message || "Bridge sync failed.", true);
  }
});

document.querySelector("#syncCourses").addEventListener("click", async () => {
  try {
    setStatus("Reading visible Course Finder rows…");
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: parseVisibleCourseFinder });
    const response = await fetch("http://127.0.0.1:4173/api/bridge/coursefinder", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(result) });
    if (!response.ok) throw new Error("Local ArcherPlan app is offline.");
    setStatus(`Synced ${result.offerings.length} Course Finder row(s). Refresh ArcherPlan to apply them.`);
  } catch (error) {
    setStatus(error.message || "Course Finder sync failed.", true);
  }
});




