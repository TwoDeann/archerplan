// ArcherBot: schedule assistant. The model (via the host + Supabase function)
// only interprets the request; drafts, section lists and progress come from
// core/archerbot.mjs and core/progress.mjs over the student's real data, and
// policy questions are answered from official DLSU pages with citations.
// Drafts are added as NEW plans; nothing here edits an existing plan's sections.
import { html, icon, patch, delegate, $, toast, plural } from "../ui/dom.mjs";
import * as S from "../app/store.mjs";
import { api } from "../bridge.mjs";
import { termLabel } from "../core/terms.mjs";
import { addItem } from "../core/plan.mjs";
import { KIND_LABEL, courseKind, describeDelay } from "../core/progress.mjs";
import { sanitizeCommand, buildContext, draftSchedule, findSections, summarize, localIntent, cleanReply, historyText, isOnline, windowText, REFUSAL } from "../core/archerbot.mjs";
import { fmtMeetings, fmtRange, profName, slotsState, colorVars } from "./format.mjs";
import { toMinutes } from "../core/time.mjs";

const SUGGESTIONS = [
  ["Full load, mostly majors", "Give me a full 21-unit load with as many majors as possible"],
  ["Mostly online", "Make a schedule that's as much online as possible"],
  ["Majors, Mon–Fri 9 to 4", "Make a schedule with majors I haven't taken, Monday to Friday, 9am to 4pm"],
  ["Open online GEs", "Are there fully online GEs with open slots right now?"],
  ["How delayed am I?", "How delayed am I?"],
  ["Drop refund deadline", "Until when can I drop a class and still get a refund?"]
];
const WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const PLURAL = { major: "Majors", ge: "GEs", lc: "Lasallian core", elective: "Electives", pe: "PE", nstp: "NSTP" };
const MAX_STORED = 40;
const DLSU_URL = /^https:\/\/([a-z0-9-]+\.)*dlsu\.edu\.ph\//i;

let chat = { key: "", messages: [], busy: false, pending: null };
let seq = 0;
const uid = () => `${Date.now().toString(36)}${(seq++).toString(36)}`;

const storeKey = (s) => `archerbot:v1:${s.accountId || "_"}:${s.termId || "_"}`;
function load(s) {
  const key = storeKey(s);
  if (chat.key === key) return;
  let messages = [];
  try { messages = JSON.parse(localStorage.getItem(key) || "[]"); } catch { /* ignore */ }
  chat = { key, messages: Array.isArray(messages) ? messages : [], busy: false, pending: null };
}
function persist() {
  try { localStorage.setItem(chat.key, JSON.stringify(chat.messages.slice(-MAX_STORED))); } catch { /* full */ }
}

// ------------------------------------------------------------------- view
export function mountBot(root, head) {
  root.innerHTML = String(html`<div class="bot">
    <div class="bot-scroll" id="bot-scroll"><div class="bot-thread" id="bot-thread" aria-live="polite"></div></div>
    <form class="bot-composer" id="bot-form" autocomplete="off">
      <div class="bot-input">
        <textarea id="bot-text" rows="1" maxlength="600" placeholder="Ask about schedules, sections or DLSU rules" spellcheck="true" aria-label="Message ArcherBot"></textarea>
        <button class="bot-send" id="bot-send" type="submit" aria-label="Send" title="Send · Enter">${icon("arrowUp")}</button>
      </div>
    </form>
  </div>`);
  const text = $("#bot-text", root);
  const form = $("#bot-form", root);
  const grow = () => { text.style.height = "auto"; text.style.height = `${Math.min(160, text.scrollHeight)}px`; $("#bot-send", root).disabled = !text.value.trim() || chat.busy; };
  text.addEventListener("input", grow);
  text.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); }
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const value = text.value.trim();
    if (!value || chat.busy) return;
    text.value = "";
    grow();
    ask(value);
  });

  const handlers = {
    suggest: (e, el) => ask(el.dataset.prompt),
    "new-chat": () => { chat.messages = []; persist(); rerender(); text.focus(); },
    "add-plan": (e, el) => addDraftAsPlan(el.dataset.id),
    "open-plan": (e, el) => { const m = find(el.dataset.id); if (m?.card?.planId) { S.selectPlan(m.card.planId); S.navigate("plan"); } },
    option: (e, el) => { const m = find(el.dataset.id); if (m) { m.card.active = Number(el.dataset.index) || 0; persist(); rerender(); } },
    "add-section": (e, el) => addSection(el.dataset.course, el.dataset.offering),
    "go-progress": () => S.navigate("progress"),
    "toggle-think": (e, el) => { e.preventDefault(); const m = find(el.dataset.id); if (m?.think) { m.thinkOpen = !m.thinkOpen; persist(); rerender({ keepScroll: true }); } },
    "open-src": (e, el) => { e.preventDefault(); if (DLSU_URL.test(el.dataset.url || "")) S.openExternal(el.dataset.url); }
  };
  const offRoot = delegate(root, "click", handlers);
  const offHead = delegate(head, "click", handlers);

  let lastState = null;
  function rerender(opts) { if (lastState) update(lastState, { force: true, ...opts }); }
  function update(s, { force = false, keepScroll = false } = {}) {
    lastState = s;
    load(s);
    patch(head, html`<div class="tb-title"><h1>ArcherBot</h1><span class="tb-sub">${termLabel(S.targetTerm(s), { short: true })}</span></div><span class="spacer"></span>
      ${chat.messages.length ? html`<button class="btn ghost sm" data-action="new-chat" title="Start over">${icon("pencil")}<span>New chat</span></button>` : ""}`);
    const scroller = $("#bot-scroll", root);
    const top = scroller?.scrollTop;
    const changed = patch($("#bot-thread", root), threadMarkup(s));
    grow();
    if (keepScroll && scroller) scroller.scrollTop = top;
    else if (changed || force) scrollToEnd();
  }
  function scrollToEnd() { const el = $("#bot-scroll", root); if (el) el.scrollTop = el.scrollHeight; }
  requestAnimationFrame(() => text.focus());

  async function ask(prompt) {
    const s = S.getState();
    load(s);
    chat.messages.push({ id: uid(), role: "user", text: String(prompt).slice(0, 600) });
    chat.busy = true;
    chat.pending = { started: Date.now(), label: "Reading your request", steps: [] };
    persist();
    rerender();
    const progress = {
      label: (label) => { if (chat.pending) { chat.pending.label = label; rerender(); } },
      step: (step) => { if (chat.pending) { chat.pending.steps.push(typeof step === "string" ? { text: step } : step); rerender(); } }
    };
    try {
      const reply = await respond(prompt, progress);
      const ms = Date.now() - chat.pending.started;
      const steps = chat.pending.steps;
      if (reply.think !== false && (steps.length || ms > 2500)) reply.think = { ms, steps };
      else delete reply.think;
      chat.messages.push(reply);
    } catch (error) {
      chat.messages.push({ id: uid(), role: "bot", text: "Something went wrong. Try again.", tone: "error" });
      S.addLog("warn", `ArcherBot: ${error?.message || error}`);
    }
    chat.busy = false;
    chat.pending = null;
    persist();
    rerender();
  }

  return { update, unmount() { offRoot(); offHead(); } };
}

function find(id) { return chat.messages.find((m) => m.id === id); }

// ---------------------------------------------------------------- respond
async function respond(prompt, progress) {
  const s = S.getState();
  const analysis = S.progress(s);
  if (localIntent(prompt) === "progress_report") return { ...progressMessage(analysis), think: false };

  const curriculumCodes = new Set(analysis ? [...analysis.byCode.keys()] : []);
  const known = (code) => curriculumCodes.has(code) || !!S.findCourseByCode(code, s);
  const history = chat.messages.slice(-7).map((m) => ({ role: m.role === "user" ? "user" : "assistant", content: m.role === "user" ? m.text : historyText(m) })).filter((m) => m.content);
  const context = buildContext({
    termLabel: termLabel(S.targetTerm(s)),
    maxUnits: Number(s.settings.maxUnits) || 0,
    analysis,
    offered: (code) => !!S.findCourseByCode(code, s),
    courseName: (code) => S.findCourseByCode(code, s)?.name || "",
    plan: S.activePlan(s),
    saved: s.saved.items || []
  });
  const res = await api.archerBot(history, context);
  if (!res.ok) return { id: uid(), role: "bot", text: res.message || "ArcherBot couldn't answer just now.", tone: "error", think: false };
  const cmd = sanitizeCommand(res.command, { userText: prompt, known });

  if (cmd.intent === "off_topic") return { id: uid(), role: "bot", text: REFUSAL, think: false };
  if (cmd.intent === "answer") return { id: uid(), role: "bot", text: cmd.reply || "I'm not sure. Check with your college's APO.", think: false };
  if (cmd.intent === "progress_report") return progressMessage(analysis);
  if (cmd.intent === "research") return research(prompt, cmd.queries, progress);

  const catalog = s.catalog;
  if (!catalog.courses.size) return { id: uid(), role: "bot", text: "Classes for this term are still loading. Ask again in a moment.", tone: "warn", think: false };
  const partial = !catalog.complete ? "Classes are still loading, so this may be missing some sections." : "";

  if (cmd.intent === "build_schedule") {
    progress.label("Checking your curriculum and sections");
    await new Promise((r) => setTimeout(r, 0));
    const draft = draftSchedule(cmd.schedule, {
      analysis,
      courseByCode: (code) => S.findCourseByCode(code, s),
      offeringsFor: (id) => S.offeringsFor(id, s),
      saved: s.saved.items || [],
      unitCap: Number(s.settings.maxUnits) || 0
    });
    for (const line of draft.trace) progress.step(line);
    const notes = [...draft.notes, partial].filter(Boolean);
    const shown = draft.options.slice(0, 3);
    const onlineIds = new Set((shown[0]?.offerings || []).filter(isOnline).map((o) => String(o.courseCreationId)));
    return {
      id: uid(), role: "bot",
      text: summarize("build", draft, shown.length),
      chips: specChips(cmd.schedule),
      card: shown.length ? {
        type: "draft", active: 0, units: draft.units, target: draft.target, notes,
        courses: draft.courses.map((c) => ({ ...c, online: onlineIds.has(String(c.courseCreationId)) })),
        options: shown.map((o) => ({ ids: o.offerings.map((x) => x.id), reasons: o.reasons.slice(0, 3) }))
      } : { type: "notes", notes }
    };
  }

  // find_sections
  progress.label("Searching this term's sections");
  const kindOf = (code) => analysis?.byCode.get(String(code).toUpperCase())?.kind || courseKind({ code });
  const found = findSections(cmd.search, { index: catalog.index, remaining: S.remaining(s), kindOf });
  return {
    id: uid(), role: "bot",
    text: summarize("find", found),
    chips: searchChips(cmd.search),
    think: false,
    card: found.results.length ? {
      type: "sections",
      more: Math.max(0, found.results.length - 6),
      courses: found.results.slice(0, 6).map((r) => ({ courseCreationId: String(r.course.courseCreationId), code: r.course.code, name: r.course.name, kind: kindOf(r.course.code), status: r.status, ids: r.offerings.slice(0, 3).map((o) => o.id), total: r.offerings.length }))
    } : partial ? { type: "notes", notes: [partial] } : null
  };
}

/** Policy / date questions: search DLSU's pages, read the best passages, answer with citations. */
async function research(prompt, queries, progress) {
  progress.label("Searching DLSU's official pages");
  progress.step({ text: `Searched DLSU's pages for ${queries.map((q) => `“${q}”`).join(", ")}` });
  const found = await api.archerBotSearch(queries);
  const results = found.ok ? found.results || [] : [];
  if (!results.length) {
    progress.step("Nothing relevant in the DLSU pages ArcherBot has.");
    return { id: uid(), role: "bot", text: "I couldn't find that in the DLSU pages I have. Ask the Office of the University Registrar (registrar@dlsu.edu.ph) or your college's APO.", tone: "warn" };
  }
  const pages = [...new Map(results.map((r) => [r.url, r])).values()];
  progress.step({ text: `Found ${plural(results.length, "passage")} on ${plural(pages.length, "page")}`, sources: pages.map(srcOf) });
  const ids = results.slice(0, 4).map((r) => r.id);
  progress.label(`Reading ${plural(ids.length, "passage")}`);
  const answer = await api.archerBotAnswer(prompt, ids);
  if (!answer.ok) return { id: uid(), role: "bot", text: answer.message || "ArcherBot couldn't answer just now.", tone: "error" };
  const cited = new Set(answer.cites || []);
  progress.step({ text: cited.size ? `Answered from ${plural(cited.size, "source")}` : "The pages didn't answer it directly" });
  return { id: uid(), role: "bot", text: answer.answer, sources: (answer.sources || []).map(srcOf), cites: [...cited], thinkOpen: false };
}

const srcOf = (r) => ({ n: r.n, url: DLSU_URL.test(r.url || "") ? r.url : "", title: String(r.title || "DLSU").slice(0, 80), heading: String(r.heading || "").slice(0, 80), asOf: String(r.asOf || "") });

function progressMessage(analysis) {
  if (!analysis) return { id: uid(), role: "bot", text: "Your curriculum isn't loaded yet. Open Progress once so ArcherBot can read it.", tone: "warn" };
  return { id: uid(), role: "bot", text: describeDelay(analysis.delay), card: { type: "progress" } };
}

// ---------------------------------------------------------------- actions
function addDraftAsPlan(id) {
  const m = find(id);
  const s = S.getState();
  if (!m?.card?.options) return;
  const option = m.card.options[m.card.active || 0];
  const offerings = option.ids.map((x) => s.catalog.byId.get(x)).filter(Boolean);
  if (!offerings.length) { toast({ title: "Those sections aren't listed anymore", message: "Ask ArcherBot for a fresh draft.", tone: "warn" }); return; }
  const items = offerings.map((o) => ({ courseCreationId: String(o.courseCreationId), code: o.code, name: o.name || "", sectionCreationId: String(o.sectionCreationId), section: o.section, backups: [] }));
  S.importSharedPlan(items, "ArcherBot draft");
  m.card.planId = S.activePlan()?.id || "";
  persist();
  toast({ title: `Added as ${S.activePlan()?.name || "a new plan"}`, message: "Your other plans weren't changed.", tone: "success", action: { label: "Open", run: () => S.navigate("plan") } });
  S.setState({});
}

function addSection(courseId, offeringId) {
  const s = S.getState();
  const offering = s.catalog.byId.get(offeringId);
  if (!offering) { toast({ title: "That section isn't listed anymore", tone: "warn" }); return; }
  const item = S.activePlan(s)?.items.find((i) => i.courseCreationId === String(courseId));
  if (item?.sectionCreationId) { toast({ title: `${offering.code} is already in ${S.activePlan(s).name}`, message: "Swap sections from the plan if you want this one.", tone: "info" }); return; }
  S.mutatePlan((plan) => addItem(plan, offering));
  toast({ title: `Added ${offering.code} ${offering.section}`, message: `to ${S.activePlan().name}`, tone: "success" });
}

// ---------------------------------------------------------------- markup
function threadMarkup(s) {
  if (!chat.messages.length) {
    return html`<div class="bot-empty">
      <span class="bot-mark lg">${icon("sparkle")}</span>
      <h2>Plan ${termLabel(S.targetTerm(s), { short: true })}</h2>
      <div class="bot-suggest">${SUGGESTIONS.map(([label, prompt]) => html`<button class="bot-chip" data-action="suggest" data-prompt="${prompt}">${label}</button>`)}</div>
    </div>`;
  }
  return html`${chat.messages.map((m) => (m.role === "user" ? html`<div class="msg user"><div class="bubble">${m.text}</div></div>` : botMarkup(s, m)))}
    ${chat.busy ? pendingMarkup() : ""}`;
}

function pendingMarkup() {
  const p = chat.pending || { label: "Thinking", steps: [] };
  return html`<div class="msg bot"><span class="bot-mark">${icon("sparkle")}</span><div class="msg-body">
    <div class="think live" aria-label="ArcherBot is working">
      <div class="think-head"><span class="think-spin" aria-hidden="true"></span><span class="think-label shimmer">${p.label}</span></div>
      ${p.steps.length ? stepsMarkup(p.steps) : ""}
    </div>
  </div></div>`;
}

function thinkMarkup(m) {
  const t = m.think;
  const sources = uniqueSources([...(t.steps || []).flatMap((st) => st.sources || []), ...(m.sources || [])]);
  const secs = t.ms >= 10000 ? Math.round(t.ms / 1000) : Math.max(0.1, Math.round(t.ms / 100) / 10);
  return html`<div class="think ${m.thinkOpen ? "open" : ""}">
    <button class="think-head" data-action="toggle-think" data-id="${m.id}" aria-expanded="${!!m.thinkOpen}">
      <span class="think-label">Worked for ${secs}s</span>
      ${sources.length ? html`<span class="think-sources">${sourceIcon()}<span>${plural(sources.length, "source")}</span></span>` : ""}
      ${icon("chevronDown", "sm think-chev")}
    </button>
    ${m.thinkOpen ? stepsMarkup(t.steps || []) : ""}
  </div>`;
}

function stepsMarkup(steps) {
  return html`<ol class="think-steps">${steps.map((st) => html`<li><span class="think-dot"></span><div><p>${st.text}</p>${st.sources?.length ? html`<div class="src-row">${st.sources.map(sourceChip)}</div>` : ""}</div></li>`)}</ol>`;
}

const uniqueSources = (list) => [...new Map(list.filter((x) => x.url).map((x) => [x.url, x])).values()];
const sourceIcon = () => html`<img class="src-ico" src="assets/dlsu-logo.png" alt="" />`;
const isOld = (asOf) => /older|20(1\d|2[0-3])/i.test(asOf || "");
function sourceChip(src) {
  return html`<button class="src-chip" data-action="open-src" data-url="${src.url}" title="${src.title}${src.heading ? ` · ${src.heading}` : ""}">${sourceIcon()}<span class="ellipsis">${src.title}</span>${isOld(src.asOf) ? html`<span class="badge warn">old</span>` : ""}</button>`;
}

function answerText(m) {
  const sources = m.sources || [];
  const parts = cleanReply(m.text, 900).split(/(\[\d+\])/g);
  return html`${parts.map((part) => {
    const n = part.match(/^\[(\d+)\]$/)?.[1];
    if (!n) return part;
    const src = sources.find((x) => String(x.n) === n);
    return src?.url ? html`<button class="cite" data-action="open-src" data-url="${src.url}" title="${src.title}">${n}</button>` : "";
  })}`;
}

function botMarkup(s, m) {
  const cited = m.sources?.filter((x) => (m.cites || []).includes(x.n)) || [];
  return html`<div class="msg bot ${m.tone || ""}"><span class="bot-mark">${icon("sparkle")}</span><div class="msg-body">
    ${m.think ? thinkMarkup(m) : ""}
    ${m.chips?.length ? html`<div class="msg-chips">${m.chips.map((c) => html`<span class="chip">${c}</span>`)}</div>` : ""}
    <p class="msg-text">${m.sources ? answerText(m) : cleanReply(m.text, 900)}</p>
    ${cited.length ? html`<div class="src-list">${uniqueSources(cited).map(sourceChip)}</div>` : ""}
    ${m.card ? cardMarkup(s, m) : ""}
  </div></div>`;
}

function cardMarkup(s, m) {
  const c = m.card;
  if (c.type === "notes") return c.notes?.length ? html`<ul class="msg-notes">${c.notes.map((n) => html`<li>${n}</li>`)}</ul>` : "";
  if (c.type === "progress") return progressCard(s);
  if (c.type === "sections") return sectionsCard(s, c);
  if (c.type === "draft") return draftCard(s, m);
  return "";
}

const kindOfOffering = (s, o) => S.progress(s)?.byCode.get(String(o.code).toUpperCase())?.kind || courseKind({ code: o.code });
function kindBadge(kind) {
  if (!kind) return "";
  return html`<span class="badge ${kind === "major" ? "accent" : ""}">${KIND_LABEL[kind] || kind}</span>`;
}
function modalityBadge(o) {
  if (isOnline(o)) return html`<span class="badge online">${icon("monitor")}Online</span>`;
  if (o.modality === "Hybrid" || (o.meetings || []).some((m) => m.online)) return html`<span class="badge hybrid">Hybrid</span>`;
  return html`<span class="badge">On-site</span>`;
}
function slotBadge(o) {
  const st = slotsState(o);
  return st.text ? html`<span class="badge ${st.cls === "full" ? "danger" : st.cls === "low" ? "warn" : ""}">${st.text}</span>` : "";
}

function draftCard(s, m) {
  const c = m.card;
  const option = c.options[c.active || 0] || c.options[0];
  const offerings = option.ids.map((x) => s.catalog.byId.get(x)).filter(Boolean);
  const gone = option.ids.length - offerings.length;
  const onlineN = offerings.filter(isOnline).length;
  return html`<div class="bot-card">
    <div class="bot-card-head">
      <div class="bot-card-title"><strong>${plural(offerings.length, "course")} · ${c.units} units${onlineN ? html` · <span class="online-text">${onlineN} online</span>` : ""}</strong>${option.reasons?.length ? html`<span>${option.reasons.join(" · ")}</span>` : ""}</div>
      ${c.options.length > 1 ? html`<div class="segmented" role="group" aria-label="Options">${c.options.map((_, i) => html`<button aria-pressed="${(c.active || 0) === i}" data-action="option" data-id="${m.id}" data-index="${i}">${i + 1}</button>`)}</div>` : ""}
    </div>
    ${miniWeek(offerings, s.saved.items || [])}
    <div class="bot-rows">${offerings.map((o, i) => html`<div class="bot-row2" style="${colorVars(i % 8)}">
      <span class="dot"></span>
      <div class="r-main">
        <div class="r-top"><span class="code">${o.code}</span><span class="name ellipsis">${o.name || ""}</span></div>
        <div class="r-sub"><span class="sec">${o.section}</span><span>${fmtMeetings(o)}</span><span class="who ellipsis">${profName(o.professor)}</span></div>
      </div>
      <div class="r-tags">${kindBadge(kindOfOffering(s, o))}${modalityBadge(o)}${slotBadge(o)}</div>
    </div>`)}</div>
    ${c.notes?.length || gone ? html`<ul class="msg-notes">${gone ? html`<li>${plural(gone, "section")} from this draft ${gone === 1 ? "is" : "are"} no longer listed.</li>` : ""}${c.notes.map((n) => html`<li>${n}</li>`)}</ul>` : ""}
    <div class="bot-card-actions">${c.planId && S.getState().termState?.plans.some((p) => p.id === c.planId)
      ? html`<button class="btn sm" data-action="open-plan" data-id="${m.id}">${icon("calendar")}<span>Open plan</span></button><span class="faint">Added as a new plan</span>`
      : html`<button class="btn primary sm" data-action="add-plan" data-id="${m.id}">${icon("plus")}<span>Add as new plan</span></button>`}</div>
  </div>`;
}

function sectionsCard(s, c) {
  const plan = S.activePlan(s);
  const placed = new Set((plan?.items || []).filter((i) => i.sectionCreationId).map((i) => i.courseCreationId));
  return html`<div class="bot-card">
    ${c.courses.map((course) => {
      const offerings = course.ids.map((x) => s.catalog.byId.get(x)).filter(Boolean);
      return html`<div class="bot-course">
        <div class="bot-course-head"><span class="code">${course.code}</span><span class="name ellipsis">${course.name}</span>${kindBadge(course.kind)}${course.total > offerings.length ? html`<span class="faint">+${course.total - offerings.length} more</span>` : ""}</div>
        ${offerings.map((o) => html`<div class="bot-row"><span class="sec">${o.section}</span><span class="when">${fmtMeetings(o)}</span><span class="who">${profName(o.professor)}</span>${modalityBadge(o)}${slotBadge(o) || html`<span></span>`}
          ${placed.has(course.courseCreationId) ? html`<span class="badge" title="Already in ${plan.name}">${icon("check")}</span>` : html`<button class="btn ghost sm icon-only" data-action="add-section" data-course="${course.courseCreationId}" data-offering="${o.id}" aria-label="Add ${o.code} ${o.section} to ${plan?.name || "plan"}" title="Add to ${plan?.name || "plan"}">${icon("plus")}</button>`}</div>`)}
      </div>`;
    })}
    ${c.more ? html`<p class="faint bot-more">${plural(c.more, "more course")}. Ask for something narrower.</p>` : ""}
  </div>`;
}

function progressCard(s) {
  const a = S.progress(s);
  if (!a) return "";
  const d = a.delay;
  const tone = d.status === "delayed" ? "danger" : d.status === "tight" ? "warn" : "accent";
  const label = { done: "Done", "on-track": "On track", tight: "Tight", delayed: `~${plural(d.delayTerms, "term")} behind` }[d.status];
  return html`<div class="bot-card">
    <div class="bot-card-head"><span class="chip ${tone}">${label}</span><button class="btn ghost sm" data-action="go-progress">Progress ${icon("chevronRight", "sm")}</button></div>
    <div class="grad-stats">
      <span><strong class="num">${d.remainingUnits}</strong><small>units left</small></span>
      <span><strong class="num">${d.termsLeft}</strong><small>terms left</small></span>
      <span><strong class="num">${d.minTerms}</strong><small>terms needed</small></span>
      <span><strong class="num">${d.chain}</strong><small>prereq chain</small></span>
    </div>
    ${a.available.length ? html`<div class="bot-list"><small>Can take now</small><div>${a.available.slice(0, 14).map((c) => html`<span class="chip ${c.status === "failed" ? "danger" : ""}" title="${KIND_LABEL[c.kind]}${c.unlocks ? ` · unlocks ${c.unlocks}` : ""}">${c.code}</span>`)}${a.available.length > 14 ? html`<span class="faint">+${a.available.length - 14}</span>` : ""}</div></div>` : ""}
    ${a.locked.length ? html`<div class="bot-list"><small>Locked</small><div>${a.locked.slice(0, 10).map((c) => html`<span class="chip" title="Needs ${c.missing.map((x) => x.code).join(", ")}">${icon("lock")}${c.code}</span>`)}${a.locked.length > 10 ? html`<span class="faint">+${a.locked.length - 10}</span>` : ""}</div></div>` : ""}
  </div>`;
}

/** Compact Mon–Sat week with the draft's classes (and already-saved ones, muted). */
function miniWeek(offerings, saved) {
  const blocks = [];
  const add = (o, i, muted) => { for (const m of o.meetings || []) if (WEEK.includes(m.day)) blocks.push({ day: m.day, s: toMinutes(m.start), e: toMinutes(m.end), online: !!m.online, code: o.code, i, muted }); };
  offerings.forEach((o, i) => add(o, i % 8, false));
  saved.forEach((o) => add(o, null, true));
  if (!blocks.length) return "";
  const start = Math.min(...blocks.map((b) => b.s), 9 * 60);
  const end = Math.max(...blocks.map((b) => b.e), 15 * 60);
  const lo = Math.floor(start / 60) * 60, hi = Math.ceil(end / 60) * 60;
  const pct = (t) => ((t - lo) / (hi - lo)) * 100;
  const days = WEEK.filter((d) => d !== "Sat" || blocks.some((b) => b.day === "Sat"));
  const hasOnline = blocks.some((b) => b.online && !b.muted);
  const hasOnsite = blocks.some((b) => !b.online && !b.muted);
  return html`<div class="bot-week" style="--cols:${days.length}">
    ${days.map((d) => html`<div class="mw-day"><span class="mw-label">${d}</span><div class="mw-col">${blocks.filter((b) => b.day === d).map((b) => html`<i class="mw-block ${b.muted ? "muted" : ""} ${b.online ? "online" : ""}" style="top:${pct(b.s).toFixed(1)}%;height:${(pct(b.e) - pct(b.s)).toFixed(1)}%;${b.muted ? "" : colorVars(b.i)}" title="${b.code}${b.online ? " · online" : ""}"></i>`)}</div></div>`)}
  </div>
  <div class="mw-legend"><span>${fmtRange(`${String(lo / 60).padStart(2, "0")}:00`, `${String(hi / 60).padStart(2, "0")}:00`)}</span><span class="spacer"></span>${hasOnline ? html`<span><i class="sw online"></i>Online</span>` : ""}${hasOnsite ? html`<span><i class="sw"></i>On-site</span>` : ""}${saved.length ? html`<span><i class="sw muted"></i>Already saved</span>` : ""}</div>`;
}

// ---------------------------------------------------------------- chips
function daysChip(days) {
  if (!days.length) return "";
  const key = days.join(",");
  if (key === "Mon,Tue,Wed,Thu,Fri") return "Mon–Fri";
  if (key === "Mon,Tue,Wed,Thu,Fri,Sat") return "";
  return days.join(" ");
}
const modalityChip = (m) => (m === "online" ? "Online only" : m === "onsite" ? "On-site only" : m === "hybrid" ? "Hybrid" : "");
export function specChips(spec) {
  const win = windowText(spec);
  return [
    spec.units ? `${spec.units} units` : "",
    modalityChip(spec.modality),
    spec.preferModality === "online" ? "Mostly online" : spec.preferModality === "onsite" ? "Mostly on-site" : "",
    ...spec.atLeast.map((a) => `≥ ${a.count} ${PLURAL[a.kind].toLowerCase()}`),
    ...spec.kinds.map((k) => `${PLURAL[k]} only`),
    ...spec.preferKinds.filter((k) => !spec.kinds.includes(k) && !spec.atLeast.some((a) => a.kind === k)).map((k) => `Mostly ${PLURAL[k].toLowerCase()}`),
    daysChip(spec.days),
    spec.maxDays ? `≤ ${plural(spec.maxDays, "day")}` : "",
    win ? `${win}${spec.timeScope === "onsite" ? " on-site" : ""}` : "",
    ...spec.include,
    ...spec.exclude.map((c) => `No ${c}`),
    ...spec.avoidProfs.map((p) => `Not ${p}`),
    ...spec.preferProfs.map((p) => `Prefer ${p}`),
    spec.openOnly ? "" : "Full OK"
  ].filter(Boolean);
}
export function searchChips(spec) {
  return [
    ...spec.codes,
    ...spec.kinds.map((k) => PLURAL[k]),
    modalityChip(spec.modality).replace(" only", ""),
    daysChip(spec.days),
    windowText(spec),
    spec.professor ? spec.professor : "",
    spec.openOnly ? "Open" : "",
    spec.scope === "all" ? "Any course" : ""
  ].filter(Boolean);
}
