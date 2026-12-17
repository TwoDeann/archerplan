// Tiny rendering toolkit: escaped templates, region patching, event
// delegation, toasts, dialogs, menus. No framework, no build step.

class Raw { constructor(value) { this.value = value; } toString() { return this.value; } }
export const raw = (value) => new Raw(String(value ?? ""));

const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ESC[c]);

function renderValue(value) {
  if (value === null || value === undefined || value === false) return "";
  if (value instanceof Raw) return value.value;
  if (Array.isArray(value)) return value.map(renderValue).join("");
  return esc(value);
}

/** Tagged template: interpolations are escaped unless wrapped in raw()/html``. */
export function html(strings, ...values) {
  let out = strings[0];
  for (let i = 0; i < values.length; i++) out += renderValue(values[i]) + strings[i + 1];
  return new Raw(out);
}

/** Replace an element's content only when the markup changed. */
export function patch(el, markup) {
  if (!el) return false;
  const next = String(markup);
  if (el.__html === next) return false;
  el.__html = next;
  el.innerHTML = next;
  return true;
}

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

/** Delegate events from root to elements with data-action. */
export function delegate(root, type, handlers) {
  const listener = (event) => {
    const target = event.target.closest?.("[data-action]");
    if (!target || !root.contains(target)) return;
    const fn = handlers[target.dataset.action];
    if (fn) fn(event, target, target.dataset);
  };
  root.addEventListener(type, listener);
  return () => root.removeEventListener(type, listener);
}

export function debounce(fn, ms) {
  let timer = null;
  const wrapped = (...args) => { clearTimeout(timer); timer = setTimeout(() => fn(...args), ms); };
  wrapped.cancel = () => clearTimeout(timer);
  return wrapped;
}

export const plural = (n, word, many = word + "s") => `${n} ${n === 1 ? word : many}`;

// ------------------------------------------------------------------ icons
const ICONS = {
  calendar: '<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M16 2.5v3M8 2.5v3M3 9.5h18"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/>',
  send: '<path d="M21.5 2.5 14.6 21l-3.9-8.2-8.2-3.9z"/><path d="M21.5 2.5 10.7 12.8"/>',
  bell: '<path d="M6 8.5a6 6 0 0 1 12 0c0 6.5 2.8 8.5 2.8 8.5H3.2S6 15 6 8.5"/><path d="M10.3 20.5a2 2 0 0 0 3.4 0"/>',
  cap: '<path d="M22 9.5 12 4.5 2 9.5l10 5z"/><path d="M6 11.5v5c3.3 2.6 8.7 2.6 12 0v-5"/><path d="M22 9.5v5"/>',
  sliders: '<path d="M4 20.5v-7M4 9.5v-6M12 20.5v-9M12 7.5v-4M20 20.5v-5M20 11.5v-8M1.5 13.5h5M9.5 7.5h5M17.5 15.5h5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  x: '<path d="M17.5 6.5l-11 11M6.5 6.5l11 11"/>',
  check: '<path d="M20 6.5 9.5 17 4 11.5"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  chevronRight: '<path d="m9 6 6 6-6 6"/>',
  chevronUp: '<path d="m18 15-6-6-6 6"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.2 2"/>',
  warn: '<path d="M10.3 3.9 1.9 18a2 2 0 0 0 1.7 3h16.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9.5v4M12 17h.01"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5M12 16.2h.01"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 16v-4.5M12 8h.01"/>',
  refresh: '<path d="M20.5 12a8.5 8.5 0 0 1-14.8 5.7L3.5 15.5"/><path d="M3.5 12a8.5 8.5 0 0 1 14.8-5.7l2.2 2.2"/><path d="M20.5 3.5v5h-5M3.5 20.5v-5h5"/>',
  external: '<path d="M14.5 3.5h6v6M10 14 20.5 3.5M18 13.5V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h5.5"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  userPlus: '<path d="M15.5 21v-1.5a4 4 0 0 0-4-4h-5a4 4 0 0 0-4 4V21"/><circle cx="9" cy="7.5" r="3.8"/><path d="M19 8v6M22 11h-6"/>',
  trash: '<path d="M3.5 6h17M8.5 6V4.5a1.5 1.5 0 0 1 1.5-1.5h4a1.5 1.5 0 0 1 1.5 1.5V6M18.5 6l-.9 13.1a2 2 0 0 1-2 1.9H8.4a2 2 0 0 1-2-1.9L5.5 6"/>',
  more: '<circle cx="5.5" cy="12" r="1.1"/><circle cx="12" cy="12" r="1.1"/><circle cx="18.5" cy="12" r="1.1"/>',
  arrowUp: '<path d="M12 19V5M5.5 11.5 12 5l6.5 6.5"/>',
  arrowDown: '<path d="M12 5v14M18.5 12.5 12 19l-6.5-6.5"/>',
  layers: '<path d="m12 3 9.5 4.8L12 12.6 2.5 7.8z"/><path d="m2.5 12.2 9.5 4.8 9.5-4.8M2.5 16.4l9.5 4.8 9.5-4.8"/>',
  shuffle: '<path d="M2.5 17.5h1.6a4 4 0 0 0 3.3-1.8l5.2-7.4a4 4 0 0 1 3.3-1.8h5.6"/><path d="m18 2.8 3.5 3.7L18 10.2"/><path d="M2.5 6.5h1.6a4 4 0 0 1 3 1.4M21.5 17.5h-5.6a4 4 0 0 1-3.2-1.6"/><path d="m18 13.8 3.5 3.7-3.5 3.7"/>',
  zap: '<path d="M13 2.5 3.5 14h8l-1 7.5L20 10h-8z"/>',
  lock: '<rect x="4.5" y="10.5" width="15" height="10.5" rx="2"/><path d="M8 10.5V7a4 4 0 0 1 8 0v3.5"/>',
  star: '<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3l-5.6 2.9 1.1-6.2L3 9.6l6.2-.9z"/>',
  monitor: '<rect x="2.5" y="3.5" width="19" height="13" rx="2"/><path d="M8 20.5h8M12 16.5v4"/>',
  book: '<path d="M4 19.5v-14A2.5 2.5 0 0 1 6.5 3H20v18H6.5A2.5 2.5 0 0 1 4 18.5"/><path d="M4 18.5A2.5 2.5 0 0 1 6.5 16H20"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4.5 21v-1a6 6 0 0 1 6-6h3a6 6 0 0 1 6 6v1"/>',
  pencil: '<path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7.5 18.5 3 20l1.5-4.5z"/>',
  copy: '<rect x="8.5" y="8.5" width="12.5" height="12.5" rx="2"/><path d="M15.5 8.5V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v8.5a2 2 0 0 0 2 2h3.5"/>',
  download: '<path d="M20.5 15v4a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-4M7 10.5l5 5 5-5M12 15.5V3"/>',
  upload: '<path d="M20.5 15v4a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12.5"/>',
  panel: '<rect x="3" y="3.5" width="18" height="17" rx="2"/><path d="M9 3.5v17"/>',
  filter: '<path d="M21.5 4h-19l7.5 8.9V19l4 2v-8.1z"/>',
  play: '<path d="M7 4.5v15l12-7.5z"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="1.5"/>',
  home: '<path d="M3.5 10.5 12 3.5l8.5 7V20a1 1 0 0 1-1 1h-5v-6h-5v6h-5a1 1 0 0 1-1-1z"/>',
  grip: '<circle cx="9" cy="6" r="1"/><circle cx="15" cy="6" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="9" cy="18" r="1"/><circle cx="15" cy="18" r="1"/>',
  eye: '<path d="M2.5 12s3.5-7 9.5-7 9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7z"/><circle cx="12" cy="12" r="3"/>',
  listCheck: '<path d="M10.5 6.5H20.5M10.5 12H20.5M10.5 17.5H20.5"/><path d="m3.5 6.5 1.4 1.4 2.6-2.9M3.5 12l1.4 1.4 2.6-2.9M3.5 17.5l1.4 1.4 2.6-2.9"/>',
  minus: '<path d="M5.5 12h13"/>',
  sparkle: '<path d="M12 3.5l1.7 4.6a2 2 0 0 0 1.2 1.2l4.6 1.7-4.6 1.7a2 2 0 0 0-1.2 1.2L12 18.5l-1.7-4.6a2 2 0 0 0-1.2-1.2L4.5 11l4.6-1.7a2 2 0 0 0 1.2-1.2z"/><path d="M19 16.5l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6z"/>',
  wifiOff: '<path d="M2.5 2.5l19 19M8.5 16.5a5 5 0 0 1 7 0M5 13a10 10 0 0 1 5.2-2.7M19 13a10 10 0 0 0-2-1.6M2 8.8a15 15 0 0 1 4.2-2.6M22 8.8A15 15 0 0 0 10.5 5.1M12 20h.01"/>'
};

export function icon(name, cls = "") {
  return raw(`<svg class="icon ${cls}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${ICONS[name] || ICONS.info}</svg>`);
}

// ----------------------------------------------------------------- toasts
let toastHost = null;
export function toast({ title, message = "", tone = "info", timeout = 5200, action } = {}) {
  if (!toastHost) {
    toastHost = document.createElement("div");
    toastHost.className = "toasts";
    toastHost.setAttribute("role", "status");
    toastHost.setAttribute("aria-live", "polite");
    document.body.append(toastHost);
  }
  const node = document.createElement("div");
  node.className = `toast ${tone}`;
  const iconName = tone === "success" ? "check" : tone === "error" ? "alert" : tone === "warn" ? "warn" : "info";
  node.innerHTML = String(html`${icon(iconName)}<div class="toast-text"><strong>${title}</strong>${message ? html`<span>${message}</span>` : ""}</div>${action ? html`<button class="btn sm" data-toast-action>${action.label}</button>` : ""}<button class="btn ghost sm icon-only" data-toast-close aria-label="Dismiss">${icon("x", "sm")}</button>`);
  const close = () => { if (!node.isConnected) return; node.classList.add("leaving"); setTimeout(() => node.remove(), 200); };
  node.querySelector("[data-toast-close]").onclick = close;
  if (action) node.querySelector("[data-toast-action]").onclick = () => { action.run(); close(); };
  toastHost.append(node);
  while (toastHost.children.length > 4) toastHost.firstElementChild.remove();
  if (timeout) setTimeout(close, timeout);
  return close;
}

// ---------------------------------------------------------------- dialogs
const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Open a modal dialog. `render(close)` returns markup; `setup(root, close)`
 * wires events. Resolves with the value passed to close().
 */
export function openDialog({ title, description = "", body = "", footer = "", wide = false, setup, initialFocus, dismissible = true } = {}) {
  return new Promise((resolve) => {
    const previous = document.activeElement;
    const scrim = document.createElement("div");
    scrim.className = "scrim";
    const titleId = `dlg-${Math.random().toString(36).slice(2, 8)}`;
    scrim.innerHTML = String(html`<div class="dialog ${wide ? "wide" : ""}" role="dialog" aria-modal="true" aria-labelledby="${titleId}">
      <div class="dialog-head"><div><h2 id="${titleId}">${title}</h2>${description ? html`<p class="muted">${description}</p>` : ""}</div>${dismissible ? html`<button class="btn ghost sm icon-only" data-close aria-label="Close">${icon("x")}</button>` : ""}</div>
      <div class="dialog-body">${body}</div>
      ${footer ? html`<div class="dialog-foot">${footer}</div>` : ""}
    </div>`);
    const dialog = scrim.firstElementChild;
    let done = false;
    const close = (value) => {
      if (done) return;
      done = true;
      document.removeEventListener("keydown", onKey, true);
      scrim.style.transition = "opacity 140ms ease";
      scrim.style.opacity = "0";
      setTimeout(() => scrim.remove(), 150);
      previous?.focus?.();
      resolve(value);
    };
    const onKey = (event) => {
      if (event.key === "Escape" && dismissible) { event.stopPropagation(); close(undefined); }
      if (event.key === "Tab") {
        const items = [...dialog.querySelectorAll(FOCUSABLE)].filter((el) => el.offsetParent !== null);
        if (!items.length) return;
        const first = items[0], last = items[items.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener("keydown", onKey, true);
    scrim.addEventListener("mousedown", (event) => { if (event.target === scrim && dismissible) close(undefined); });
    scrim.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => close(undefined)));
    document.body.append(scrim);
    setup?.(dialog, close);
    const focusTarget = (initialFocus && dialog.querySelector(initialFocus)) || dialog.querySelector(".dialog-body " + FOCUSABLE) || dialog.querySelector(FOCUSABLE);
    focusTarget?.focus();
  });
}

export function confirmDialog({ title, message, confirmLabel = "Continue", cancelLabel = "Cancel", danger = false, body = "" }) {
  return openDialog({
    title,
    description: message,
    body,
    footer: html`<button class="btn" data-close>${cancelLabel}</button><button class="btn ${danger ? "danger" : "primary"}" data-ok>${confirmLabel}</button>`,
    initialFocus: "[data-ok]",
    setup: (root, close) => { root.querySelector("[data-ok]").onclick = () => close(true); }
  }).then((value) => value === true);
}

// ------------------------------------------------------------------ menus
let openMenuClose = null;
/** Anchored popover menu. items: [{ label, icon, meta, current, danger, run } | "sep" | { heading }] */
export function openMenu(anchor, items, { align = "start", width } = {}) {
  openMenuClose?.();
  const pop = document.createElement("div");
  pop.className = "popover";
  pop.setAttribute("role", "menu");
  if (width) pop.style.minWidth = `${width}px`;
  pop.innerHTML = items.map((item, i) => {
    if (item === "sep") return '<div class="menu-sep"></div>';
    if (item.heading) return String(html`<div class="menu-label">${item.heading}</div>`);
    return String(html`<button class="menu-item ${item.current ? "current" : ""}" role="menuitem" data-i="${i}" ${item.disabled ? raw("disabled") : ""} style="${item.danger ? "color:var(--danger)" : ""}">${item.icon ? icon(item.icon) : item.current !== undefined ? html`<span style="width:16px;display:inline-flex">${item.current ? icon("check") : ""}</span>` : ""}<span>${item.label}</span>${item.meta ? html`<span class="meta">${item.meta}</span>` : ""}</button>`);
  }).join("");
  document.body.append(pop);
  const rect = anchor.getBoundingClientRect();
  const popRect = pop.getBoundingClientRect();
  let left = align === "end" ? rect.right - popRect.width : rect.left;
  left = Math.max(8, Math.min(left, window.innerWidth - popRect.width - 8));
  let top = rect.bottom + 6;
  if (top + popRect.height > window.innerHeight - 8) top = Math.max(8, rect.top - popRect.height - 6);
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;
  const buttons = [...pop.querySelectorAll(".menu-item:not([disabled])")];
  buttons[0]?.focus();
  const close = () => {
    if (!pop.isConnected) return;
    pop.remove();
    document.removeEventListener("mousedown", onDown, true);
    document.removeEventListener("keydown", onKey, true);
    if (openMenuClose === close) openMenuClose = null;
  };
  const onDown = (event) => { if (!pop.contains(event.target) && !anchor.contains(event.target)) close(); };
  const onKey = (event) => {
    if (event.key === "Escape") { event.stopPropagation(); close(); anchor.focus?.(); }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const i = buttons.indexOf(document.activeElement);
      const next = event.key === "ArrowDown" ? (i + 1) % buttons.length : (i - 1 + buttons.length) % buttons.length;
      buttons[next]?.focus();
    }
  };
  pop.addEventListener("click", (event) => {
    const button = event.target.closest(".menu-item");
    if (!button) return;
    const item = items[Number(button.dataset.i)];
    close();
    item?.run?.();
  });
  setTimeout(() => { document.addEventListener("mousedown", onDown, true); document.addEventListener("keydown", onKey, true); });
  openMenuClose = close;
  return close;
}

export function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export function downloadText(filename, text, type = "application/json") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
