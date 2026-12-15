// First run and session screens: sign in, confirm the term, errors.
import { html, raw, icon, patch, delegate } from "../ui/dom.mjs";
import * as S from "../app/store.mjs";
import { termLabel, describeRelation, sortTerms } from "../core/terms.mjs";
import { initials } from "./format.mjs";

const local = { selected: "" };

export function renderOnboarding(host, s) {
  const show = s.phase === "signin" || s.phase === "confirm-term" || s.phase === "error" || (s.phase === "loading" && !s.settings.onboarded);
  if (!show) {
    const ob = host.querySelector(".onboarding");
    if (ob && !ob.classList.contains("leaving")) { ob.classList.add("leaving"); setTimeout(() => { if (ob.classList.contains("leaving")) { host.innerHTML = ""; host.__html = ""; } }, 300); }
    return;
  }
  if (host.querySelector(".onboarding.leaving")) host.__html = null;
  if (!host.__wired) {
    host.__wired = true;
    delegate(host, "click", {
      signin: () => S.signIn(),
      continue: (e, el) => S.selectAccount(el.dataset.key),
      pick: (e, el) => { local.selected = el.dataset.id; renderOnboarding(host, S.getState()); },
      start: () => S.finishOnboarding(local.selected || S.getState().termId),
      retry: () => S.refreshSession(),
      "add-account": () => S.addAccount()
    });
  }
  patch(host, html`<div class="onboarding" role="dialog" aria-modal="true" aria-labelledby="ob-title"><div class="ob-drag" data-drag aria-hidden="true"></div><div class="ob-main">${main(s)}</div><div class="ob-side" aria-hidden="true">${preview()}</div></div>`);
}

function main(s) {
  const brand = html`<div class="ob-brand"><img src="assets/dlsu-logo.png" alt="" /><strong>ArcherPlan</strong></div>`;
  if (s.phase === "boot" || s.phase === "loading") {
    return html`${brand}<h1 id="ob-title">${s.phase === "boot" ? "Starting" : "Loading your terms"}</h1><div><span class="spinner"></span></div>`;
  }
  if (s.phase === "error") {
    return html`${brand}<h1 id="ob-title">Couldn't reach Archers Hub</h1>${s.phaseError ? html`<p class="lead">${s.phaseError}</p>` : ""}<div class="ob-actions"><button class="btn primary lg" data-action="retry">Try again</button><button class="btn lg" data-action="signin">Sign in again</button></div>`;
  }
  if (s.phase === "confirm-term") {
    const terms = s.terms;
    const current = terms?.current;
    const options = sortTerms(terms?.available || []).filter((t) => describeRelation(current, t) !== "earlier");
    const selected = local.selected && options.some((t) => String(t.id) === local.selected) ? local.selected : String(s.termId);
    local.selected = selected;
    const chosen = options.find((t) => String(t.id) === selected);
    return html`${brand}
      <h1 id="ob-title">Which term are you planning?</h1>
      <div class="term-choice" role="radiogroup" aria-label="Term to plan for">${options.map((t) => {
        const rel = describeRelation(current, t);
        const why = rel === "same" ? "Current term" : rel === "next" ? "Next term" : "Later";
        return html`<button class="term-option" role="radio" aria-checked="${String(t.id) === selected}" data-action="pick" data-id="${t.id}"><span class="radio"></span><span class="t"><strong>${termLabel(t)}</strong><span>${why}</span></span>${terms.target && String(terms.target.id) === String(t.id) ? html`<span class="badge accent">Recommended</span>` : rel === "same" ? html`<span class="badge">Now</span>` : ""}</button>`;
      })}</div>
      <div class="ob-actions"><button class="btn primary lg" data-action="start" ${chosen ? "" : raw("disabled")}>Start planning</button></div>
      <p class="ob-foot">${s.session.account?.name || ""}</p>`;
  }
  const profiles = s.session.profiles || [];
  const waiting = s.session.signingIn;
  return html`${brand}
    <h1 id="ob-title">Plan next term.<br />Enlist the second it opens.</h1>
    <div class="ob-actions">${waiting ? html`<button class="btn primary lg" disabled><span class="spinner on-accent"></span> Waiting for sign-in…</button><button class="btn ghost" data-action="signin">Reopen</button>` : html`<button class="btn primary lg" data-action="signin">Sign in with Archers Hub</button>`}</div>
    ${profiles.length && !waiting ? html`<div style="display:flex;flex-direction:column;gap:6px"><span class="faint">Continue as</span>${profiles.slice(0, 4).map((p) => html`<button class="account-button" style="border:1px solid var(--line);max-width:340px" data-action="continue" data-key="${p.profileKey}"><span class="avatar">${initials(p.name)}</span><span class="account-text"><strong>${p.name || p.id}</strong><span>${p.id || ""}</span></span></button>`)}</div>` : ""}
    <p class="ob-foot">${icon("lock", "sm")} Your password stays with Archers Hub.</p>`;
}

function preview() {
  const blocks = [
    [0, 9.25, 1.5, 0, "GEMATMW", "Y02", "9:15–10:45am"], [3, 9.25, 1.5, 0, "GEMATMW", "Y02", "9:15–10:45am"],
    [1, 11, 1.5, 1, "CCPROG2", "S11", "11:00am–12:30pm"], [4, 11, 1.5, 1, "CCPROG2", "S11", "11:00am–12:30pm"],
    [2, 12.75, 3, 2, "LCFAITH", "X12", "Online"], [0, 14.5, 1.5, 3, "CSMATH2", "S13", "2:30–4:00pm"], [3, 14.5, 1.5, 3, "CSMATH2", "S13", "2:30–4:00pm"],
    [1, 8, 1, 4, "PEDANCE", "Z04", "8:00–9:00am"]
  ];
  const hour = 34;
  const start = 7.5;
  return html`<div class="ob-preview"><div class="pv-head"><strong>Plan A</strong><span class="faint num">15 units</span></div>
    <div class="pv-grid" style="height:${9 * hour}px">${[0, 1, 2, 3, 4].map((d) => html`<div class="pv-day">${[1, 2, 3, 4, 5, 6, 7, 8].map((h) => html`<i class="hour-line" style="top:${h * hour}px"></i>`)}${blocks.filter((b) => b[0] === d).map((b) => html`<div class="block ${b[6] === "Online" ? "online" : ""}" style="--bg:var(--c${b[3]}-bg);--edge:var(--c${b[3]}-edge);--ink:var(--c${b[3]}-ink);--col:0;--cols:1;--top:${(b[1] - start) * hour}px;--h:${b[2] * hour - 2}px"><span class="b-code">${b[4]} <em>${b[5]}</em></span><span class="b-meta">${b[6]}</span></div>`)}</div>`)}</div></div>`;
}
