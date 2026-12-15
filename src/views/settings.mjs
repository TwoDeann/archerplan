// Settings: accounts, term, appearance, planning, alerts, data.
import { html, raw, icon, patch, delegate, $, toast, confirmDialog, downloadText, plural } from "../ui/dom.mjs";
import * as S from "../app/store.mjs";
import { api } from "../bridge.mjs";
import { termLabel, sortTerms, describeRelation } from "../core/terms.mjs";
import { initials } from "./format.mjs";
import { relativeTime } from "../core/time.mjs";
import { defaultTermState } from "../core/storage.mjs";

export function mountSettings(root, head) {
  head.innerHTML = String(html`<div class="tb-title"><h1>Settings</h1></div>`);
  root.innerHTML = String(html`<div class="page narrow">
    <section class="group" id="set-accounts"></section>
    <section class="group" id="set-term"></section>
    <section class="group" id="set-look"></section>
    <section class="group" id="set-plan"></section>
    <section class="group" id="set-alerts"></section>
    <section class="group" id="set-data"></section>
    <section class="group" id="set-about"></section>
  </div>`);

  const off = delegate(root, "click", {
    select: (e, el) => S.selectAccount(el.dataset.key),
    add: () => S.addAccount(),
    signout: async () => { if (await confirmDialog({ title: "Sign out of Archers Hub?", message: "Plans stay on this PC. Auto-enlist stops.", confirmLabel: "Sign out" })) S.signOut(); },
    forget: async (e, el) => { if (await confirmDialog({ title: "Forget this account?", message: "Removes it from this PC's account list.", confirmLabel: "Forget", danger: true })) S.forgetAccount(el.dataset.key); },
    term: (e, el) => S.switchTerm(el.dataset.id),
    "refresh-terms": () => S.loadTerms(true),
    seg: (e, el) => S.updateSettings({ [el.dataset.key]: el.dataset.value }),
    "test-discord": async () => {
      const s = S.getState();
      const id = s.settings.discordUserId;
      const valid = /^\d{6,20}$/.test(String(id || ""));
      const res = await api.discordTest(s.settings.discordWebhook, `${valid ? `<@${id}> ` : ""}ArcherPlan alerts are connected.`, valid ? { users: [String(id)] } : { parse: [] });
      toast(res.ok ? { title: "Test sent", tone: "success", timeout: 2500 } : { title: "Discord didn't accept it", message: res.message, tone: "error" });
    },
    export: () => {
      const s = S.getState();
      downloadText(`archerplan-${termLabel(S.targetTerm(s), { short: true }).replace(/\s+/g, "-")}.json`, JSON.stringify({ app: "ArcherPlan", version: 2, termId: s.termId, termName: S.targetTerm(s)?.name, exportedAt: new Date().toISOString(), plans: s.termState.plans }, null, 2));
    },
    import: () => $("#import-file", root).click(),
    "clear-cache": async () => { if (await confirmDialog({ title: "Clear the class cache?", message: "Plans aren't affected.", confirmLabel: "Clear cache" })) { await api.clearCache(); S.startIndex(S.getState().termId, { force: true }); toast({ title: "Reloading classes", tone: "success", timeout: 2500 }); } },
    "clear-term": async () => {
      const s = S.getState();
      if (!(await confirmDialog({ title: `Delete all plans for ${termLabel(S.targetTerm(s))}?`, message: "Export first if you want a copy.", confirmLabel: "Delete plans", danger: true }))) return;
      S.mutateTerm(() => ({ ...defaultTermState(), watches: s.termState.watches }));
      toast({ title: "Plans deleted", action: { label: "Undo", run: S.undo } });
    },
    "open-portal": () => api.openPortal("dashboard"),
    "check-update": async (e, el) => { el.disabled = true; const u = await S.checkForUpdate(); el.disabled = false; if (u && !u.available && !u.message) toast({ title: "ArcherPlan is up to date", tone: "success", timeout: 2500 }); },
    "install-update": () => S.installUpdate(),
    "refresh-ratings": async (e, el) => { el.disabled = true; await S.loadRatings({ refresh: true }); el.disabled = false; const r = S.getState().ratings; toast(r.error ? { title: "Couldn't refresh ratings", message: r.error, tone: "warn" } : { title: "Ratings updated", tone: "success", timeout: 2000 }); }
  });
  root.addEventListener("change", async (e) => {
    const key = e.target.dataset.setting;
    if (key) {
      const value = e.target.type === "checkbox" ? e.target.checked : e.target.type === "number" ? Number(e.target.value) || 0 : e.target.value.trim();
      if (key === "discordWebhook" && value && !/^https:\/\/(discord|discordapp)\.com\/api\/webhooks\//i.test(value)) { toast({ title: "Not a Discord webhook link", tone: "warn" }); return; }
      S.updateSettings({ [key]: value });
      return;
    }
    if (e.target.id === "import-file" && e.target.files?.[0]) {
      try {
        const data = JSON.parse(await e.target.files[0].text());
        if (!Array.isArray(data.plans)) throw new Error("no plans");
        const s = S.getState();
        if (data.termId && String(data.termId) !== String(s.termId) && !(await confirmDialog({ title: "This file is for another term", message: `It was exported for ${data.termName || `term ${data.termId}`}. Section picks may not match ${termLabel(S.targetTerm(s))}. Import anyway?`, confirmLabel: "Import" }))) return;
        S.mutateTerm((ts) => ({ ...ts, plans: [...ts.plans, ...data.plans.map((p) => ({ ...p, id: `${p.id}-i${Date.now().toString(36)}`, name: `${p.name} (imported)` }))] }));
        toast({ title: `Imported ${plural(data.plans.length, "plan")}`, tone: "success" });
      } catch { toast({ title: "Couldn't read that file", tone: "error" }); }
      e.target.value = "";
    }
  });

  function update(s) {
    const account = s.session.account;
    const profiles = s.session.profiles || [];
    patch($("#set-accounts", root), html`<div class="group-head"><h2>Accounts</h2><button class="btn sm" data-action="add">${icon("userPlus", "sm")} Add</button></div>
      <div class="rows">${profiles.length ? profiles.map((p) => { const current = account && p.profileKey === account.profileKey; return html`<div class="row"><span class="avatar">${initials(p.name)}</span><span class="what"><strong>${p.name || p.id}</strong>${current ? html`<span>Signed in</span>` : ""}</span><span class="btn-group">${current ? html`<button class="btn sm" data-action="signout">Sign out</button>` : html`<button class="btn sm" data-action="select" data-key="${p.profileKey}">Switch</button><button class="btn ghost sm icon-only" data-action="forget" data-key="${p.profileKey}" aria-label="Forget ${p.name}" title="Forget">${icon("trash", "sm")}</button>`}</span></div>`; }) : html`<div class="row faint">No accounts yet</div>`}</div>`);

    const terms = s.terms;
    const available = sortTerms(terms?.available || []);
    const current = S.currentTerm(s);
    patch($("#set-term", root), html`<div class="group-head"><h2>Planning for</h2><button class="btn ghost sm icon-only" data-action="refresh-terms" aria-label="Re-check terms" title="Re-check terms">${s.termsLoading ? html`<span class="spinner"></span>` : icon("refresh", "sm")}</button></div>
      <div class="rows" role="radiogroup">${available.filter((t) => describeRelation(current, t) !== "earlier").map((t) => { const rel = describeRelation(current, t); const on = String(t.id) === String(s.termId); return html`<button class="row selectable" role="radio" aria-checked="${on}" data-action="term" data-id="${t.id}"><span class="what"><strong>${termLabel(t)}</strong></span><span class="faint">${rel === "same" ? "Now" : rel === "next" ? "Next" : ""}</span><span class="tick">${on ? icon("check") : ""}</span></button>`; })}</div>`);

    const seg = (key, options) => html`<div class="segmented" role="group">${options.map(([v, l]) => html`<button aria-pressed="${String(s.settings[key] ?? options[0][0]) === v}" data-action="seg" data-key="${key}" data-value="${v}">${l}</button>`)}</div>`;
    patch($("#set-look", root), html`<div class="group-head"><h2>Appearance</h2></div><div class="rows">
      <div class="row setting"><span class="label">Theme</span>${seg("theme", [["system", "Auto"], ["light", "Light"], ["dark", "Dark"]])}</div>
      <div class="row setting"><span class="label">Motion</span>${seg("motion", [["system", "Auto"], ["full", "Full"], ["reduced", "Reduced"]])}</div>
      <div class="row setting"><span class="label">Time</span>${seg("timeStyle", [["12h", "1:30 PM"], ["24h", "13:30"]])}</div></div>`);

    patch($("#set-plan", root), html`<div class="group-head"><h2>Planning</h2></div><div class="rows">
      <label class="row setting"><span class="label">Unit limit</span><input class="input narrow-input num" type="number" min="0" max="40" data-setting="maxUnits" value="${s.settings.maxUnits || ""}" placeholder="None" /></label>
      <label class="row setting"><span class="label">Hide empty Sunday</span><span class="switch"><input type="checkbox" data-setting="hideSunday" ${s.settings.hideSunday ? raw("checked") : ""} /></span></label></div>`);

    patch($("#set-alerts", root), html`<div class="group-head"><h2>Alerts</h2><button class="btn ghost sm" data-action="test-discord" ${s.settings.discordWebhook ? "" : raw("disabled")}>Test</button></div><div class="rows">
      <label class="row setting"><span class="label">Discord webhook</span><input class="input" data-setting="discordWebhook" value="${s.settings.discordWebhook || ""}" placeholder="https://discord.com/api/webhooks/…" spellcheck="false" /></label>
      <label class="row setting"><span class="label">Your user ID</span><input class="input" data-setting="discordUserId" value="${s.settings.discordUserId || ""}" placeholder="Optional, for @mentions" inputmode="numeric" /></label>
      <label class="row setting"><span class="label">Watchlist check</span><select class="select narrow-input" data-setting="watchEveryMin">${[2, 5, 10, 15, 30].map((m) => html`<option value="${m}" ${Number(s.settings.watchEveryMin) === m ? raw("selected") : ""}>${m} min</option>`)}</select></label></div>`);

    patch($("#set-data", root), html`<div class="group-head"><h2>Data</h2></div><div class="rows">
      <div class="row setting"><span class="label">Plans</span><span class="btn-group"><button class="btn sm" data-action="export">Export</button><button class="btn sm" data-action="import">Import</button><input type="file" id="import-file" accept=".json,application/json" hidden /></span></div>
      <div class="row setting"><span class="what"><strong>Professor ratings</strong><span>${s.ratings.loaded ? `ArcherEye · ${plural(s.ratings.count, "professor")}${s.ratings.syncedAt ? ` · ${relativeTime(s.ratings.syncedAt)}` : ""}` : s.ratings.error || "ArcherEye"}</span></span><button class="btn sm" data-action="refresh-ratings" ${s.ratings.loading ? raw("disabled") : ""}>${s.ratings.loading ? html`<span class="spinner"></span>` : "Refresh"}</button></div>
      <div class="row setting"><span class="label">Class cache</span><button class="btn sm" data-action="clear-cache">Clear</button></div>
      <div class="row setting"><span class="label">Archers Hub</span><button class="btn sm" data-action="open-portal">Open</button></div>
      <div class="row setting"><span class="label">This term's plans</span><button class="btn sm danger" data-action="clear-term">Delete</button></div>
      </div>`);
    patch($("#set-about", root), html`<div class="group-head"><h2>ArcherPlan</h2></div><div class="rows">${updateRow(s)}</div>${s.mode === "dev" ? html`<p class="group-foot faint">Preview data</p>` : ""}`);
  }
  return { update, unmount: off };
}

function updateRow(s) {
  const u = s.update;
  const version = s.version || u.current || "";
  let detail = u.checkedAt ? `Up to date · checked ${relativeTime(u.checkedAt)}` : "Checks for updates automatically";
  let action = html`<button class="btn sm" data-action="check-update" ${u.phase === "checking" ? raw("disabled") : ""}>${u.phase === "checking" ? html`<span class="spinner"></span>` : "Check now"}</button>`;
  if (u.available) {
    detail = `${u.latest} is available`;
    action = html`<button class="btn sm primary" data-action="install-update">${u.canInstall ? "Update" : "Download"}</button>`;
  }
  if (u.phase === "downloading") { detail = `Downloading ${u.latest} · ${u.progress || 0}%`; action = html`<span class="spinner"></span>`; }
  if (u.phase === "installing") { detail = "Restarting…"; action = html`<span class="spinner"></span>`; }
  if (u.message && u.phase !== "downloading") detail = u.message;
  return html`<div class="row setting"><span class="what"><strong>Version ${version || "—"}</strong><span>${detail}</span></span>${action}</div>`;
}
