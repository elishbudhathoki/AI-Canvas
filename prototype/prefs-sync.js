// Settings live on this computer's AI Canvas server, not in one browser tab.
// Before the app starts, every saved setting is loaded into localStorage; every later
// change to an AI Canvas setting is mirrored back to the server. So refreshes, new
// windows and other browsers all open with the same writer, models and choices.
(() => {
  const PREFIXES = ["aiCanvas", "ai-canvas-"];
  const mine = (key) => typeof key === "string" && PREFIXES.some((prefix) => key.startsWith(prefix));
  const storage = window.localStorage;
  const proto = Object.getPrototypeOf(storage);
  const setItem = proto.setItem;
  const removeItem = proto.removeItem;

  let pending = {};
  let timer = null;
  function flush(beacon = false) {
    clearTimeout(timer);
    if (!Object.keys(pending).length) return;
    const body = JSON.stringify({ ui: pending });
    pending = {};
    if (beacon && navigator.sendBeacon) { navigator.sendBeacon("/api/preferences", new Blob([body], { type: "application/json" })); return; }
    fetch("/api/preferences", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true }).catch(() => {});
  }
  function queue(changes) {
    Object.assign(pending, changes);
    clearTimeout(timer);
    timer = setTimeout(flush, 250);
  }
  try {
    const request = new XMLHttpRequest();
    request.open("GET", "/api/preferences", false); // local server, a few ms; settings must be in place first
    request.send();
    const saved = JSON.parse(request.responseText || "{}").preferences?.ui || {};
    const local = {};
    for (let i = 0; i < storage.length; i += 1) { const key = storage.key(i); if (mine(key)) local[key] = storage.getItem(key); }
    for (const [key, value] of Object.entries(saved)) if (mine(key) && typeof value === "string") setItem.call(storage, key, value);
    // Settings this browser had before syncing existed are kept and uploaded once.
    const missing = Object.fromEntries(Object.entries(local).filter(([key]) => !(key in saved)));
    if (Object.keys(missing).length) queue(missing);
  } catch { /* offline or old server: the browser's own copy still works */ }

  proto.setItem = function (key, value) {
    setItem.call(this, key, value);
    if (this === storage && mine(key)) queue({ [key]: String(value) });
  };
  proto.removeItem = function (key) {
    removeItem.call(this, key);
    if (this === storage && mine(key)) queue({ [key]: null });
  };
  // Last to run on the way out, so changes other scripts write during unload still go.
  window.addEventListener("pagehide", () => setTimeout(() => flush(true), 0));
  window.addEventListener("pagehide", () => flush(true), { capture: false });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") setTimeout(() => flush(true), 0); });
})();
