// The desktop window: inside ArcherPlan's WebView2 the page draws its own
// title bar, so caption buttons, dragging fallbacks and the frame's theme go
// to the host through postMessage. In a normal browser this is all a no-op.
const webview = globalThis.chrome?.webview || null;

export const inDesktopFrame = Boolean(webview);

export function postWindow(action, extra = {}) {
  try { webview?.postMessage({ type: "window", action, ...extra }); } catch { }
}

/** Host pushes { maximized, active, nativeDrag } on every window state change. */
export function onWindowState(fn) {
  webview?.addEventListener("message", (event) => {
    const data = event.data;
    if (data && data.type === "window") fn(data);
  });
}
