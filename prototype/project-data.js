// Per-project data (chats, runs, graph) lives in the project folder on the AI Canvas server.
// load() reads it; save() is debounced 400ms per project+kind; flush() sends whatever is pending
// (used on tab hide / page close with sendBeacon so nothing is lost on refresh).
(() => {
  "use strict";
  const DELAY = 400;
  const pending = new Map(); // "project\u0000kind" -> { projectId, kind, data, timer }
  const url = (projectId, kind) => `/api/projects/${encodeURIComponent(projectId)}/data/${encodeURIComponent(kind)}`;
  const slot = (projectId, kind) => `${projectId}\u0000${kind}`;

  async function load(projectId, kind) {
    if (!projectId) return {};
    const queued = pending.get(slot(projectId, kind));
    if (queued) return queued.data; // a newer unsent copy wins over what the server has
    try {
      const response = await fetch(url(projectId, kind), { cache: "no-store" });
      if (!response.ok) return {};
      const value = await response.json();
      return value && typeof value === "object" && !Array.isArray(value) ? value : {};
    } catch { return {}; }
  }

  function send(entry, beacon) {
    const body = JSON.stringify(entry.data);
    if (beacon && navigator.sendBeacon) {
      try { if (navigator.sendBeacon(url(entry.projectId, entry.kind), new Blob([body], { type: "application/json" }))) return; } catch { /* fall through */ }
    }
    fetch(url(entry.projectId, entry.kind), { method: "PUT", headers: { "Content-Type": "application/json" }, body, keepalive: body.length < 60000 }).catch(() => {});
  }

  function save(projectId, kind, data) {
    if (!projectId || !data || typeof data !== "object") return;
    const key = slot(projectId, kind);
    const previous = pending.get(key);
    if (previous) clearTimeout(previous.timer);
    const entry = { projectId, kind, data, timer: null };
    entry.timer = setTimeout(() => { pending.delete(key); send(entry, false); }, DELAY);
    pending.set(key, entry);
  }

  function flush(beacon = false) {
    for (const [key, entry] of [...pending]) {
      clearTimeout(entry.timer);
      pending.delete(key);
      send(entry, beacon);
    }
  }

  window.addEventListener("pagehide", () => flush(true));
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flush(true); });
  window.ProjectData = { load, save, flush: () => flush(false) };
})();
