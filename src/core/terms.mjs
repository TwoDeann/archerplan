// DLSU terms: three per academic year (Term 1 ~Aug-Dec, Term 2 ~Jan-Apr,
// Term 3 ~May-Aug). The portal names them "AY 2026-2027 Term 2".
export function parseTermName(name) {
  const value = String(name || "");
  const ay = value.match(/(20\d{2})\s*[-–\/]\s*(20\d{2})/) || value.match(/AY\s*(\d{2})\s*[-–\/]\s*(\d{2})/i);
  let startYear = null;
  let ayText = "";
  if (ay) {
    const a = ay[1].length === 2 ? 2000 + Number(ay[1]) : Number(ay[1]);
    const b = ay[2].length === 2 ? 2000 + Number(ay[2]) : Number(ay[2]);
    startYear = a;
    ayText = `${a}-${b}`;
  }
  const term = value.match(/term\s*(\d)/i) || value.match(/(\d)(?:st|nd|rd|th)\s*term/i) || value.match(/\bT(\d)\b/);
  return { ay: ayText, startYear, termNumber: term ? Number(term[1]) : null };
}

function key(term) {
  const parsed = term?.termNumber && term?.ay ? { startYear: Number(String(term.ay).slice(0, 4)), termNumber: term.termNumber } : parseTermName(term?.name);
  return parsed.startYear && parsed.termNumber ? parsed.startYear * 10 + parsed.termNumber : null;
}

export function compareTerms(a, b) {
  const ka = key(a);
  const kb = key(b);
  if (ka !== null && kb !== null && ka !== kb) return ka - kb;
  const ia = Number(a?.id);
  const ib = Number(b?.id);
  if (Number.isFinite(ia) && Number.isFinite(ib) && ia !== ib) return ia - ib;
  return String(a?.name || "").localeCompare(String(b?.name || ""));
}

export function sortTerms(terms) {
  return [...(terms || [])].sort(compareTerms);
}

export function nextTerm(term, available) {
  const sorted = sortTerms(available);
  const index = sorted.findIndex((t) => String(t.id) === String(term?.id));
  return index >= 0 ? sorted[index + 1] || null : null;
}

export function termLabel(term, { short = false } = {}) {
  if (!term) return short ? "No term" : "No term selected";
  const parsed = term.termNumber && term.ay ? { termNumber: term.termNumber, ay: term.ay } : parseTermName(term.name);
  if (!parsed.termNumber || !parsed.ay) return term.name || `Term ${term.id}`;
  const [a, b] = parsed.ay.split("-");
  return short ? `T${parsed.termNumber} AY${a.slice(2)}–${b.slice(2)}` : `Term ${parsed.termNumber} · AY ${a}–${b.slice(2)}`;
}

/** How the target term relates to the term the student is in now. */
export function describeRelation(current, target) {
  if (!current || !target) return "unknown";
  if (String(current.id) === String(target.id)) return "same";
  const c = compareTerms(target, current);
  if (c < 0) return "earlier";
  const sorted = [current, target];
  const kc = key(current);
  const kt = key(target);
  if (kc !== null && kt !== null) {
    const cy = Math.floor(kc / 10), ct = kc % 10, ty = Math.floor(kt / 10), tt = kt % 10;
    const isNext = (ty === cy && tt === ct + 1) || (ct === 3 && tt === 1 && ty === cy + 1);
    return isNext ? "next" : "later";
  }
  return sorted.length ? "later" : "unknown";
}
