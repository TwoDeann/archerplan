(() => {
  let lastPayload = "";
  const normalize = (value) => String(value || "").trim().replace(/\s+/g, " ");
  const escape = (value) => String(value || "").replace(/[.*+?^$(){}|[\]\\]/g, "\\$&");
  const isProfessorName = (value) => {
    const candidate = normalize(value).replace(/^Professor\s+/i, "");
    return /^[A-ZÀ-ÖØ-Ý' .-]{2,},\s*[A-ZÀ-ÖØ-Ý' .-]{2,}$/i.test(candidate) && candidate.split(/[\s,]+/).filter(Boolean).length >= 3;
  };
  const metric = (text, labels) => {
    for (const label of (Array.isArray(labels) ? labels : [labels])) {
      const normalizedLabel = escape(label).replace(/\\ /g, "\\s+");
      const match = String(text || "").match(new RegExp(normalizedLabel + "[\\s\\S]{0,160}?(\\d{1,3}(?:\\.\\d+)?\\s*%|Yes|No)", "i"));
      if (match && match[1]) return match[1].replace(/\s+/g, "");
    }
    return "—";
  };
  const parseStats = (text) => {
    const workloadStart = text.search(/Workload(?: Distribution| Rating)?/i);
    const workloadText = workloadStart >= 0 ? text.slice(workloadStart, workloadStart + 700) : text;
    const workloadValues = ["Low", "Medium", "High"].map((label) => ({ label, value: Number(workloadText.match(new RegExp(label + "[^0-9]{0,40}(\\d+(?:\\.\\d+)?)%?", "i"))?.[1] || 0) })).sort((a, b) => b.value - a.value);
    const workload = workloadValues[0]?.value ? workloadValues[0].label : workloadText.match(/\b(Low|Medium|High)\b/i)?.[1] || "—";
    const reviewMatch = text.match(/(?:Out of\s*)?(\d+)\s*(?:total\s+)?(?:Students?|Reviews?)/i);
    return { again: metric(text, ["Would Take It Again", "Would Take Again", "Retake?", "Would take it again", "Would take again"]), attainable: metric(text, ["4.0 Attainable", "4.0 attainable?", "4.0 attainable"]), leniency: metric(text, ["Deadline Leniency", "Deadline leniency", "Leniency"]), workload, reviews: reviewMatch ? Number(reviewMatch[1]) : 0 };
  };
  // Compatibility marker for the original profile selector: document.querySelector("main h1, h1")
  const professorFromBlock = (block) => {
    const text = normalize(block?.innerText || "");
    const nodes = block?.querySelectorAll?.("main h1,main h2,main h3,main h4,h1,h2,h3,h4,h5,h6,[class*='name']") || [];
    const candidates = [...nodes].map((node) => normalize(node.textContent)).filter(Boolean);
    const lines = String(block?.innerText || "").split(/\r?\n/).map(normalize).filter(Boolean);
    const professorLine = (text.match(/(?:^|\n)Professor\s+([^\n]+)/i) || [])[1] || "";
    return [...candidates, ...lines, professorLine].map((value) => value.replace(/^Professor\s+/i, "").trim()).find(isProfessorName) || "";
  };
  const parseBlock = (block) => {
    const text = String(block?.innerText || "");
    if (!/Would Take(?: It)? Again|4\.0 Attainable|Deadline Leniency|Workload(?: Distribution| Rating)|Total Reviews|total reviews/i.test(text)) return null;
    const professorName = professorFromBlock(block);
    if (!professorName) return null;
    const href = block.querySelector?.('a[href*="/professor/"]')?.href || location.href;
    const slug = href.match(/\/professor\/([^/?#]+)/)?.[1] || location.pathname.match(/\/professor\/([^/?#]+)/)?.[1] || "";
    return { slug, professorName, queryMode: "automatic-visible-profile", nameFormat: "source-full-name", url: href, stats: parseStats(text) };
  };
  function parseProfile() {
    const blocks = [...document.querySelectorAll("article,li,[class*='card'],[class*='result']")];
    const records = blocks.map(parseBlock).filter(Boolean);
    const fallback = parseBlock(document.querySelector("main") || document.body);
    if (fallback) records.push(fallback);
    const unique = [...new Map(records.map((record) => [record.professorName.toUpperCase(), record])).values()];
    if (!unique.length) return null;
    return { records: unique, professorName: unique[0].professorName, slug: unique[0].slug, queryMode: "automatic-visible-profile", nameFormat: "source-full-name", url: location.href, stats: unique[0].stats };
  }
  async function sync() {
    const payload = parseProfile();
    if (!payload) return false;
    const serialized = JSON.stringify(payload);
    if (serialized === lastPayload) return true;
    const response = await fetch("http://127.0.0.1:4173/api/bridge/archereye", { method: "POST", headers: { "Content-Type": "application/json" }, body: serialized });
    if (response.ok) lastPayload = serialized;
    return response.ok;
  }
  let attempts = 0;
  const timer = setInterval(async () => { attempts += 1; try { if (await sync()) clearInterval(timer); } catch { } if (attempts >= 30) clearInterval(timer); }, 750);
  window.addEventListener("pageshow", () => { attempts = 0; sync().catch(() => {}); });
  new MutationObserver(() => { sync().catch(() => {}); }).observe(document.documentElement, { childList: true, subtree: true });
})();
