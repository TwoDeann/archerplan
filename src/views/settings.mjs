// Settings: accounts, term, appearance, planning, alerts, data.
import { html, raw, icon, patch, delegate, $, toast, confirmDialog, downloadText, plural } from "../ui/dom.mjs";
import * as S from "../app/store.mjs";
import { api } from "../bridge.mjs";
import { termLabel, sortTerms, describeRelation } from "../core/terms.mjs";
import { initials } from "./format.mjs";
import { defaultTermState } from "../core/storage.mjs";

export function mountSettings(root) {
  root.innerHTML = String(html`<div class="page" style="max-width:860px">
    <div class="page-head"><div><h1>Settings</h1><p>Saved on this PC for the signed-in account only.</p></div></div>
    <div class="card" id="set-accounts"></div>
    <div class="card" id="set-term"></div>
    <div class="card" id="set-look"></div>
    <div class="card" id="set-plan"></div>
    <div class="card" id="set-alerts"></div>
    <div class="card" id="set-data"></div>
  </div>`);

  const off = delegate(root, "click", {
    select: (e, el) => S.selectAccount(el.dataset.key),
    add: () => S.addAccount(),
    signout: async () => { if (await confirmDialog({ title: "Sign out of Archers Hub?", message: "Your plans stay on this PC. Auto-enlist for this account stops until you sign in again.", confirmLabel: "Sign out" })) S.signOut(); },
    forget: async (e, el) => { if (await confirmDialog({ title: "Forget this account?", message: "Removes it from the account list on this PC. Plans are kept unless you also clear data.", confirmLabel: "Forget", danger: true })) S.forgetAccount(el.dataset.key); },
    term: (e, el) => S.switchTerm(el.dataset.id),
    "refresh-terms": () => S.loadTerms(true),
    seg: (e, el) => S.updateSettings({ [el.dataset.key]: el.dataset.value }),
    "test-discord": async () => {
      const s = S.getState();
      const id = s.settings.discordUserId;
      const valid = /^\d{6,20}$/.test(String(id || ""));
      const res = await api.discordTest(s.settings.discordWebhook, `${valid ? `<@${id}> ` : ""}ArcherPlan alerts are connected.`, valid ? { users: [String(id)] } : { parse: [] });
      toast(res.ok ? { title: "Test message sent", message: "Check your Discord channel.", tone: "success" } : { title: "Discord didn't accept it", message: res.message, tone: "error" });
    },
    export: () => {
      const s = S.getState();
      downloadText(`archerplan-${termLabel(S.targetTerm(s), { short: true }).replace(/\s+/g, "-")}.json`, JSON.stringify({ app: "ArcherPlan", version: 2, termId: s.termId, termName: S.targetTerm(s)?.name, exportedAt: new Date().toISOString(), plans: s.termState.plans }, null, 2));
    },
    import: () => $("#import-file", root).click(),
    "clear-cache": async () => { if (await confirmDialog({ title: "Clear the class cache?", message: "ArcherPlan reloads every course from Archers Hub. Your plans are not affected.", confirmLabel: "Clear cache" })) { await api.clearCache(); S.startIndex(S.getState().termId, { force: true }); toast({ title: "Cache cleared", message: "Reloading classes now.", tone: "success" }); } },
    "clear-term": async () => {
      const s = S.getState();
      if (!(await confirmDialog({ title: `Delete all plans for ${termLabel(S.targetTerm(s))}?`, message: "This can't be undone from Settings. Export first if you want a copy.", confirmLabel: "Delete plans", danger: true }))) return;
      S.mutateTerm(() => ({ ...defaultTermState(), watches: s.termState.watches }));
      toast({ title: "Plans deleted", action: { label: "Undo", run: S.undo } });
    },
    "open-portal": () => api.openPortal("dashboard")
  });
  root.addEventListener("change", async (e) => {
    const key = e.target.dataset.setting;
    if (key) {
      const value = e.target.type === "checkbox" ? e.target.checked : e.target.type === "number" ? Number(e.target.value) || 0 : e.target.value.trim();
      if (key === "discordWebhook" && value && !/^https:\/\/(discord|discordapp)\.com\/api\/webhooks\//i.test(value)) { toast({ title: "That's not a Discord webhook link", message: "It should start with https://discord.com/api/webhooks/", tone: "warn" }); return; }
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
      } catch { toast({ title: "Couldn't read that file", message: "Pick a .json file exported from ArcherPlan.", tone: "error" }); }
      e.target.value = "";
    }
  });

  function update(s) {
    const account = s.session.account;
    const profiles = s.session.profiles || [];
    patch($("#set-accounts", root), html`<div class="card-head"><h2>Accounts</h2><button class="btn sm" data-action="add">${icon("userPlus", "sm")} Add account</button></div>
      <div class="checklist">${profiles.length ? profiles.map((p) => { const current = account && p.profileKey === account.profileKey; return html`<div class="check-item" style="grid-template-columns:32px 1fr auto"><span class="avatar">${initials(p.name)}</span><span class="what"><strong>${p.name || p.id}</strong><span>${current ? "Signed in now" : p.id ? `ID ${p.id}` : ""}</span></span><span class="btn-group">${current ? html`<button class="btn sm" data-action="signout">${icon("logout", "sm")} Sign out</button>` : html`<button class="btn sm" data-action="select" data-key="${p.profileKey}">Switch</button><button class="btn ghost sm icon-only" data-action="forget" data-key="${p.profileKey}" aria-label="Forget ${p.name}">${icon("trash", "sm")}</button>`}</span></div>`; }) : html`<div class="card-body faint">No accounts yet.</div>`}</div>
      <div class="card-body" style="padding-top:8px"><p class="faint" style="font-size:12px">Each account has its own sign-in, plans and auto-enlist. Friends using this PC can add theirs; nothing is shared between accounts.</p></div>`);

    const terms = s.terms;
    const available = sortTerms(terms?.available || []);
    const current = S.currentTerm(s);
    patch($("#set-term", root), html`<div class="card-head"><h2>Planning for</h2><button class="btn ghost sm" data-action="refresh-terms">${s.termsLoading ? html`<span class="spinner"></span>` : icon("refresh", "sm")} Re-check</button></div>
      <div class="card-body"><div class="term-choice">${available.filter((t) => describeRelation(current, t) !== "earlier").map((t) => { const rel = describeRelation(current, t); return html`<button class="term-option" role="radio" aria-checked="${String(t.id) === String(s.termId)}" data-action="term" data-id="${t.id}"><span class="radio"></span><span class="t"><strong>${termLabel(t)}</strong><span>${rel === "same" ? "You're taking this term now" : rel === "next" ? "Next term" : "Later term"}${terms?.target && String(terms.target.id) === String(t.id) ? (terms.target.source === "enlistment" ? " · enlistment is for this term" : " · suggested") : ""}</span></span>${String(t.id) === String(s.termId) ? html`<span class="badge accent">Planning</span>` : ""}</button>`; })}</div>
      <p class="faint" style="font-size:12px">Each term keeps its own plans, watchlist and auto-enlist. When a new enlistment period starts, ArcherPlan suggests the new term.</p></div>`);

    const seg = (key, options) => html`<div class="segmented" role="group">${options.map(([v, l]) => html`<button aria-pressed="${String(s.settings[key] ?? "") === v}" data-action="seg" data-key="${key}" data-value="${v}">${l}</button>`)}</div>`;
    patch($("#set-look", root), html`<div class="card-head"><h2>Appearance</h2></div><div class="card-body">
      <div class="form-row"><div class="field"><span>Theme</span>${seg("theme", [["system", "System"], ["light", "Light"], ["dark", "Dark"]])}</div>
      <div class="field"><span>Motion</span>${seg("motion", [["system", "System"], ["full", "Full"], ["reduced", "Reduced"]])}<small>Reduced keeps gentle fades. System follows Windows' animation setting.</small></div>
      <div class="field"><span>Time format</span>${seg("timeStyle", [["12h", "1:30 PM"], ["24h", "13:30"]])}</div></div></div>`);

    patch($("#set-plan", root), html`<div class="card-head"><h2>Planning</h2></div><div class="card-body"><div class="form-row">
      <label class="field"><span>Unit limit</span><input class="input" type="number" min="0" max="40" data-setting="maxUnits" value="${s.settings.maxUnits || ""}" placeholder="No limit" /><small>Warns you before going over, e.g. 21.</small></label>
      <label class="switch" style="align-self:center"><input type="checkbox" data-setting="hideSunday" ${s.settings.hideSunday ? raw("checked") : ""} /> Hide Sunday when empty</label></div></div>`);

    patch($("#set-alerts", root), html`<div class="card-head"><h2>Discord alerts</h2></div><div class="card-body">
      <p class="muted">Get a ping when auto-enlist finishes or a watched class opens up. Create a webhook in your Discord server (Channel settings, Integrations, Webhooks) and paste it here.</p>
      <div class="form-row"><label class="field"><span>Webhook link</span><input class="input" data-setting="discordWebhook" value="${s.settings.discordWebhook || ""}" placeholder="https://discord.com/api/webhooks/…" spellcheck="false" /></label>
      <label class="field"><span>Your Discord user ID (optional)</span><input class="input" data-setting="discordUserId" value="${s.settings.discordUserId || ""}" placeholder="e.g. 123456789012345678" inputmode="numeric" /><small>So the alert @mentions you.</small></label></div>
      <div class="form-row"><label class="field"><span>Check watched courses every</span><select class="select" data-setting="watchEveryMin">${[2, 5, 10, 15, 30].map((m) => html`<option value="${m}" ${Number(s.settings.watchEveryMin) === m ? raw("selected") : ""}>${m} minutes</option>`)}</select></label></div>
      <div><button class="btn sm" data-action="test-discord" ${s.settings.discordWebhook ? "" : raw("disabled")}>Send a test message</button></div></div>`);

    patch($("#set-data", root), html`<div class="card-head"><h2>Data</h2></div><div class="card-body">
      <div class="btn-group" style="flex-wrap:wrap"><button class="btn sm" data-action="export">${icon("download", "sm")} Export plans</button><button class="btn sm" data-action="import">${icon("upload", "sm")} Import plans</button><input type="file" id="import-file" accept=".json,application/json" hidden /><button class="btn sm" data-action="clear-cache">${icon("refresh", "sm")} Clear class cache</button><button class="btn sm" data-action="open-portal">${icon("external", "sm")} Open Archers Hub</button><button class="btn sm danger" data-action="clear-term">${icon("trash", "sm")} Delete this term's plans</button></div>
      <p class="faint" style="font-size:12px">ArcherPlan ${s.version ? `v${s.version}` : ""}${s.mode === "dev" ? " · preview mode with sample data" : ""}. Your password is entered on the real Archers Hub page and never stored by ArcherPlan.</p></div>`);
  }
  return { update, unmount: off };
}
