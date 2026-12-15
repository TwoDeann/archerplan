// Sharing: copy a plan as a share code or an image, and import a friend's code
// (paste it anywhere in the app, or Plan options → Import plan).
import { html, icon, openMenu, openDialog, toast, plural } from "../ui/dom.mjs";
import * as S from "../app/store.mjs";
import { sharePayload, encodeShare, decodeShare, findShareCode, resolveShared, firstName } from "../core/share.mjs";
import { DAYS, meetingsOf, calendarRange, layoutDay, campusDays } from "../core/schedule.mjs";
import { toMinutes } from "../core/time.mjs";
import { termLabel, describeRelation } from "../core/terms.mjs";
import { fmtMeetings, fmtBlockRange, fmtTime } from "./format.mjs";

// ----------------------------------------------------------------- share
export function shareMenu(anchor) {
  const pv = S.planView();
  const empty = !pv || (!pv.plan.items.length && !pv.saved.length);
  const placed = pv ? pv.offerings.length + pv.saved.length : 0;
  openMenu(anchor, [
    { label: "Copy share code", icon: "copy", disabled: empty, run: copyShareCode },
    { label: "Copy as image", icon: "calendar", disabled: !placed, run: copyImage },
    { label: "Save image", icon: "download", disabled: !placed, run: saveImage },
    "sep",
    { label: "Import a plan…", icon: "upload", run: () => openImport() }
  ], { align: "end", width: 210 });
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch {
    const area = Object.assign(document.createElement("textarea"), { value: text });
    document.body.append(area); area.select();
    const ok = document.execCommand("copy"); area.remove();
    return ok;
  }
}

async function copyShareCode() {
  const s = S.getState();
  const pv = S.planView(s);
  const term = S.targetTerm(s);
  const payload = sharePayload(pv.plan, { termId: s.termId, termName: termLabel(term), from: firstName(s.session.account?.name), saved: pv.saved });
  const code = await encodeShare(payload);
  const ok = await copyText(`ArcherPlan · ${pv.plan.name} · ${termLabel(term, { short: true })}\n${code}`);
  toast(ok ? { title: "Share code copied", message: "Friends paste it into ArcherPlan.", tone: "success", timeout: 3500 } : { title: "Couldn't copy", tone: "error" });
}

// ----------------------------------------------------------------- image
function resolver() {
  const probe = document.createElement("span");
  probe.style.display = "none";
  document.body.append(probe);
  const cache = new Map();
  const color = (expr) => {
    if (!cache.has(expr)) { probe.style.color = ""; probe.style.color = expr; cache.set(expr, getComputedStyle(probe).color); }
    return cache.get(expr);
  };
  return { color, done: () => probe.remove() };
}

function ellipsize(ctx, text, max) {
  if (ctx.measureText(text).width <= max) return text;
  let lo = 0, hi = text.length;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (ctx.measureText(text.slice(0, mid) + "…").width <= max) lo = mid; else hi = mid - 1; }
  return lo ? text.slice(0, lo) + "…" : "";
}

/** Draws the current plan's week as a PNG (theme-aware, 2x). */
export async function planImage() {
  const s = S.getState();
  const pv = S.planView(s);
  const placed = [...pv.saved.map((o) => ({ o, saved: true })), ...pv.offerings.map((o) => ({ o, saved: false }))];
  if (!placed.length) return null;
  await document.fonts?.ready;
  const used = new Set(placed.flatMap((p) => meetingsOf(p.o).map((m) => m.day)));
  const days = DAYS.filter((d) => ["Mon", "Tue", "Wed", "Thu", "Fri"].includes(d) || used.has(d));
  const range = calendarRange(placed.map((p) => p.o));
  const hours = (range.endMinutes - range.startMinutes) / 60;
  const W = 1200, PAD = 40, HEAD = 92, DAYH = 34, TIMEW = 60, FOOT = 34;
  const HOUR = Math.max(46, Math.min(66, Math.floor(640 / hours)));
  const H = PAD + HEAD + DAYH + hours * HOUR + FOOT + PAD - 12;
  const scale = 2;
  const canvas = Object.assign(document.createElement("canvas"), { width: W * scale, height: H * scale });
  const ctx = canvas.getContext("2d");
  ctx.scale(scale, scale);
  const { color, done } = resolver();
  const font = (weight, size) => `${weight} ${size}px Inter, "Segoe UI", sans-serif`;
  try {
    ctx.fillStyle = color("var(--surface)");
    ctx.fillRect(0, 0, W, H);
    // Header
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = color("var(--text)");
    ctx.font = font(650, 26);
    ctx.fillText(ellipsize(ctx, pv.plan.name, W - PAD * 2 - 220), PAD, PAD + 30);
    const units = pv.validation.units;
    const onCampus = campusDays(placed.map((p) => p.o)).length;
    ctx.fillStyle = color("var(--text-3)");
    ctx.font = font(450, 15);
    ctx.fillText(`${termLabel(S.targetTerm(s))}  ·  ${units} units  ·  ${onCampus} ${onCampus === 1 ? "day" : "days"} on campus`, PAD, PAD + 58);
    ctx.textAlign = "right";
    ctx.font = font(600, 14);
    ctx.fillText("ArcherPlan", W - PAD, PAD + 26);
    ctx.textAlign = "left";

    const top = PAD + HEAD;
    const gridX = PAD + TIMEW;
    const colW = (W - PAD - gridX) / days.length;
    const y = (minutes) => top + DAYH + ((minutes - range.startMinutes) / 60) * HOUR;
    // Day heads + grid
    ctx.font = font(600, 13);
    ctx.fillStyle = color("var(--text-2)");
    ctx.textAlign = "center";
    days.forEach((d, i) => ctx.fillText(d.toUpperCase(), gridX + colW * i + colW / 2, top + 20));
    ctx.textAlign = "right";
    ctx.font = font(450, 12);
    ctx.strokeStyle = color("var(--line-soft)");
    ctx.lineWidth = 1;
    for (let m = range.startMinutes; m <= range.endMinutes; m += 60) {
      const yy = Math.round(y(m)) + 0.5;
      ctx.beginPath(); ctx.moveTo(gridX, yy); ctx.lineTo(W - PAD, yy); ctx.stroke();
      if (m > range.startMinutes) { ctx.fillStyle = color("var(--text-3)"); ctx.fillText(fmtTime(m, true), gridX - 10, yy + 4); }
    }
    for (let i = 0; i <= days.length; i++) {
      const xx = Math.round(gridX + colW * i) + 0.5;
      ctx.beginPath(); ctx.moveTo(xx, top + DAYH); ctx.lineTo(xx, y(range.endMinutes)); ctx.stroke();
    }
    ctx.textAlign = "left";
    // Blocks
    days.forEach((day, di) => {
      const blocks = [];
      for (const { o, saved } of placed) for (const m of meetingsOf(o)) if (m.day === day) blocks.push({ id: `${o.id}|${m.start}`, o, m, saved, startMinutes: toMinutes(m.start), endMinutes: toMinutes(m.end) });
      for (const b of layoutDay(blocks)) {
        const ci = b.saved ? null : pv.colors.get(String(b.o.courseCreationId));
        const v = (part) => (ci === null || ci === undefined ? { bg: "var(--fill-2)", edge: "var(--line-strong)", ink: "var(--text-2)" }[part] : `var(--c${ci}-${part})`);
        const w = colW / b.columns;
        const x = gridX + colW * di + w * b.column + 3;
        const yy = y(b.startMinutes) + 2;
        const h = ((b.endMinutes - b.startMinutes) / 60) * HOUR - 4;
        const bw = w - 6;
        ctx.fillStyle = color(v("bg"));
        ctx.beginPath(); ctx.roundRect(x, yy, bw, h, 6); ctx.fill();
        ctx.fillStyle = color(v("edge"));
        ctx.beginPath(); ctx.roundRect(x, yy, 3, h, [6, 0, 0, 6]); ctx.fill();
        ctx.save();
        ctx.beginPath(); ctx.rect(x, yy, bw, h); ctx.clip();
        ctx.fillStyle = color(v("ink"));
        ctx.font = font(650, 13);
        ctx.fillText(ellipsize(ctx, `${b.o.code} ${b.o.section}`, bw - 14), x + 10, yy + 18);
        ctx.font = font(450, 12);
        const lines = [fmtBlockRange(b.m.start, b.m.end), b.m.online ? "Online" : b.m.room || ""].filter(Boolean);
        lines.forEach((line, li) => { if (24 + 16 * (li + 1) < h + 4) ctx.fillText(ellipsize(ctx, line, bw - 14), x + 10, yy + 18 + 16 * (li + 1)); });
        ctx.restore();
      }
    });
    ctx.fillStyle = color("var(--text-3)");
    ctx.font = font(450, 12);
    ctx.fillText("Made with ArcherPlan", PAD, H - PAD + 6);
  } finally { done(); }
  return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
}

async function copyImage() {
  try {
    const blob = await planImage();
    if (!blob) return;
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    toast({ title: "Image copied", message: "Paste it in Discord or Messenger.", tone: "success", timeout: 3000 });
  } catch {
    toast({ title: "Couldn't copy the image", message: "Saving it instead.", tone: "warn", timeout: 3000 });
    saveImage();
  }
}

async function saveImage() {
  const blob = await planImage();
  if (!blob) return;
  const s = S.getState();
  const name = `${S.activePlan(s).name} ${termLabel(S.targetTerm(s), { short: true })}`.replace(/[^\w.-]+/g, "-");
  const url = URL.createObjectURL(blob);
  Object.assign(document.createElement("a"), { href: url, download: `ArcherPlan-${name}.png` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// ----------------------------------------------------------------- import
/** Paste a code dialog (or straight to the preview when text is given). */
export async function openImport(text = "") {
  if (text) { await previewImport(text); return; }
  let value = "";
  const ok = await openDialog({
    title: "Import a plan",
    body: html`<label class="field"><span>Share code</span><textarea class="input share-input" id="share-code" rows="4" placeholder="AP1-…" spellcheck="false"></textarea></label>`,
    footer: html`<button class="btn" data-close>Cancel</button><button class="btn primary" data-ok disabled>Continue</button>`,
    initialFocus: "#share-code",
    setup: (root, close) => {
      const area = root.querySelector("#share-code");
      const go = root.querySelector("[data-ok]");
      area.addEventListener("input", () => { value = area.value; go.disabled = !findShareCode(value); });
      go.onclick = () => close(true);
    }
  });
  if (ok) await previewImport(value);
}

const STATUS = {
  placed: ["", ""],
  "course-only": ["Course only", ""],
  "section-gone": ["Section not offered", "warn"],
  "not-offered": ["Not offered", "warn"]
};

async function previewImport(text) {
  let shared;
  try { shared = await decodeShare(text); }
  catch (error) { toast({ title: "Couldn't read that code", message: error.message, tone: "error" }); return; }
  const s = S.getState();
  const target = S.targetTerm(s);
  const sameTerm = !shared.termId || String(shared.termId) === String(s.termId);
  const term = (s.terms?.available || []).find((t) => String(t.id) === String(shared.termId));
  const canSwitch = !sameTerm && term && describeRelation(S.currentTerm(s), term) !== "earlier";
  const lookups = {
    courseById: (id) => S.courseInfo(id, s),
    courseByCode: (code) => S.findCourseByCode(code, s),
    byId: (id) => s.catalog.byId.get(id),
    byCourse: (id) => S.offeringsFor(id, s)
  };
  const rows = resolveShared(shared, { sameTerm, ...lookups });
  const name = shared.from ? `${shared.from}'s ${shared.name || "plan"}` : shared.name || "Shared plan";
  const placed = rows.filter((r) => r.status === "placed").length;
  const choice = await openDialog({
    title: name,
    description: `${shared.termName || "Unknown term"} · ${plural(rows.length, "course")}${sameTerm ? ` · ${placed} placed` : ""}`,
    body: html`${sameTerm ? "" : html`<div class="notice warn">${icon("warn", "sm")}<span>Made for ${shared.termName || "another term"}. You're planning ${termLabel(target)}.${canSwitch ? "" : " Only the courses carry over."}</span></div>`}
      <div class="import-list">${rows.map((r) => {
        const [label, tone] = STATUS[r.status];
        return html`<div class="import-row"><strong>${r.item.code}</strong><span class="sec">${r.offering ? r.offering.section : ""}</span><span class="when">${r.offering ? fmtMeetings(r.offering) : r.item.name || ""}</span>${label ? html`<span class="badge ${tone}">${label}</span>` : html`<span></span>`}</div>`;
      })}</div>`,
    footer: html`<button class="btn" data-close>Cancel</button>${canSwitch ? html`<button class="btn" data-choice="here">Courses only, here</button><button class="btn primary" data-choice="switch">Open in ${termLabel(term, { short: true })}</button>` : html`<button class="btn primary" data-choice="here">Add as new plan</button>`}`,
    wide: false,
    setup: (root, close) => root.querySelectorAll("[data-choice]").forEach((b) => { b.onclick = () => close(b.dataset.choice); })
  });
  if (!choice) return;
  if (choice === "switch") {
    await S.switchTerm(String(term.id));
    S.importSharedPlan(shared.items.map((i) => ({ ...i, name: "" })), name);
  } else {
    S.importSharedPlan(rows.map((r) => r.item), name);
  }
  S.navigate("plan");
  toast({ title: `Added ${name}`, tone: "success", timeout: 3000 });
}

// Paste a share code anywhere (outside the import box) to open it.
if (typeof document !== "undefined") {
  document.addEventListener("paste", (event) => {
    if (S.getState().phase !== "ready" || event.target?.id === "share-code") return;
    const text = event.clipboardData?.getData("text") || "";
    if (!findShareCode(text)) return;
    event.preventDefault();
    previewImport(text);
  });
}
