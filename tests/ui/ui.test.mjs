import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><head><meta name=\"archerplan-token\" content=\"t0k\"></head><body></body></html>", { url: "http://127.0.0.1:4173/" });
globalThis.window = dom.window;
globalThis.document = dom.window.document;

const { html, raw, esc, patch } = await import("../../src/ui/dom.mjs");
const bridge = await import("../../src/bridge.mjs");

test("templates escape every interpolation unless marked raw", () => {
  const name = '<img src=x onerror="alert(1)">';
  const out = String(html`<p title="${name}">${name}${raw("<b>ok</b>")}${["<i>", html`<em>${"&"}</em>`]}</p>`);
  assert.ok(!out.includes("<img"), out);
  assert.ok(out.includes("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;"));
  assert.ok(out.includes("<b>ok</b>"));
  assert.ok(out.includes("&lt;i&gt;<em>&amp;</em>"));
  assert.equal(esc("'"), "&#39;");
});

test("patch only touches the DOM when markup changes", () => {
  const el = document.createElement("div");
  assert.equal(patch(el, "<span>a</span>"), true);
  const first = el.firstChild;
  assert.equal(patch(el, "<span>a</span>"), false);
  assert.equal(el.firstChild, first, "same node kept, focus and scroll survive");
  assert.equal(patch(el, "<span>b</span>"), true);
});

test("requests carry the launch token and report failures as data, not exceptions", async () => {
  const seen = [];
  globalThis.fetch = async (url, init) => { seen.push({ url, init }); return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, version: "1" }) }; };
  const ok = await bridge.api.health();
  assert.equal(ok.version, "1");
  assert.equal(seen[0].init.headers["X-ArcherPlan-Token"], "t0k");
  globalThis.fetch = async () => { throw new TypeError("network down"); };
  const off = await bridge.api.session();
  assert.deepEqual([off.ok, off.status], [false, "offline"]);
  globalThis.fetch = async () => ({ ok: false, status: 500, text: async () => "<html>oops" });
  const bad = await bridge.api.terms();
  assert.equal(bad.ok, false);
});

test("save always sends confirm and never a Final Submit flag", async () => {
  let body;
  globalThis.fetch = async (url, init) => { body = JSON.parse(init.body); return { ok: true, status: 200, text: async () => "{\"ok\":true}" }; };
  await bridge.api.save("156", [{ courseCreationId: "1", sectionCreationId: "2", code: "A", section: "S11" }]);
  assert.equal(body.confirm, true);
  assert.ok(!/final/i.test(JSON.stringify(body)));
});

test("event stream reconnects with backoff and keeps handlers", async () => {
  const instances = [];
  class FakeES {
    constructor(url) { this.url = url; this.listeners = {}; instances.push(this); }
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
    emit(type, data) { for (const fn of this.listeners[type] || []) fn({ data: JSON.stringify(data) }); }
    close() { this.closed = true; }
  }
  const statuses = [];
  const events = bridge.connectEvents({ EventSourceImpl: FakeES, onStatus: (s) => statuses.push(s), baseDelay: 5, maxDelay: 20 });
  const got = [];
  events.on("auto-enlist", (job) => got.push(job.phase));
  assert.match(instances[0].url, /token=t0k/);
  instances[0].emit("hello", {});
  instances[0].emit("auto-enlist", { phase: "armed" });
  instances[0].onerror();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(instances.length, 2, "reconnected");
  instances[1].emit("auto-enlist", { phase: "done" });
  assert.deepEqual(got, ["armed", "done"]);
  assert.deepEqual(statuses.slice(0, 2), ["open", "reconnecting"]);
  events.close();
});
