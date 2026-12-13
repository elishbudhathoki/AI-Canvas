/* AI Canvas v3 Studio layer: the creation dock, pickers, one-click create, takes,
   selection actions, settings and connections, command palette, toasts, 3D, and the
   Claude (MCP) bridge. app.js owns the canvas; this file owns everything around it. */
(() => {
  "use strict";
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const store = {
    get(key, fallback) { try { const v = localStorage.getItem(key); return v === null ? fallback : JSON.parse(v); } catch { return fallback; } },
    set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ } },
  };
  const KIND_LABEL = { image: "image", video: "video", "3d": "3D model" };
  const KIND_TITLE = { image: "Image", video: "Video", "3d": "3D model" };
  const KIND_SHORT = { image: "Image", video: "Video", "3d": "3D" };
  const KIND_OPTIONS = [
    ["image", "Image", "Still frames, portraits, edits", "1", '<svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="14" rx="3"/><path d="m6.5 16 3.5-3.5 3 3 2-2 2.5 2.5"/><circle cx="15.5" cy="9.5" r="1.3"/></svg>'],
    ["video", "Video", "Motion clips and shots", "2", '<svg viewBox="0 0 24 24"><rect x="3.5" y="6" width="12" height="12" rx="3"/><path d="m15.5 10.5 5-3v9l-5-3"/></svg>'],
    ["3d", "3D model", "Turn an image into .glb", "3", '<svg viewBox="0 0 24 24"><path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Z"/><path d="m4 7.5 8 4.5 8-4.5M12 12v9"/></svg>'],
  ];
  const AUTO_PRIORITY = ["vidlab", "gemini", "fal", "replicate", "openai", "recraft", "huggingface"];
  const KEY_PREFIXES = [["vidlab", "vidlab_sk_"], ["anthropic", "sk-ant-"], ["openrouter", "sk-or-"], ["gemini", "AIza"],
    ["groq", "gsk_"], ["xai", "xai-"], ["huggingface", "hf_"], ["replicate", "r8_"], ["openai", "sk-"]];
  const PROVIDER_COLORS = {
    vidlab: "#1C1C1C", gemini: "#1C1C1C", fal: "#1C1C1C",
    replicate: "#1C1C1C", openai: "#1C1C1C",
    recraft: "#1C1C1C", huggingface: "#1C1C1C",
    comfyui: "#1C1C1C",
  };
  const ASPECTS = [["", "Auto", 1, 1], ["1:1", "Square", 1, 1], ["4:3", "Classic", 4, 3], ["3:4", "Portrait", 3, 4],
    ["16:9", "Wide", 16, 9], ["9:16", "Story", 9, 16], ["21:9", "Cinema", 21, 9]];
  const STYLES = [
    ["", "None", "", "#1C1C1C"],
    ["cinematic", "Cinematic", "cinematic film still, anamorphic lens, motivated dramatic lighting, rich color grade, shallow depth of field", "#1C1C1C"],
    ["product", "Product studio", "premium product photography, seamless backdrop, soft key light with crisp rim light, precise reflections, ultra sharp", "#1C1C1C"],
    ["editorial", "Editorial", "high-fashion editorial photograph, styled wardrobe, confident pose, magazine color grading", "#1C1C1C"],
    ["documentary", "Documentary", "candid documentary photograph, natural available light, authentic texture, 35mm grain", "#1C1C1C"],
    ["anime", "Anime", "anime key visual, clean line art, cel shading, vivid sky, expressive lighting", "#1C1C1C"],
    ["render", "3D render", "high-end 3D render, physically based materials, global illumination, studio HDRI", "#1C1C1C"],
    ["isometric", "Isometric", "isometric diorama, miniature scale, soft ambient occlusion, clean geometry", "#1C1C1C"],
    ["watercolor", "Watercolor", "loose watercolor illustration, paper texture, soft bleeding pigments", "#1C1C1C"],
    ["poster", "Graphic poster", "bold graphic poster design, strong typography space, limited palette, Swiss grid", "#1C1C1C"],
    ["noir", "Noir", "black-and-white film noir, hard shadows, venetian-blind light, high contrast", "#1C1C1C"],
    ["neon", "Neon night", "neon-lit night scene, wet reflective streets, magenta and cyan glow, atmospheric haze", "#1C1C1C"],
  ];

  let A = null; // window.AICanvas, ready after app.js boots
  const ui = { kind: store.get("aiCanvasKind", "image"), hub: null, comfy: null, comfyInspected: null, takes: [],
    agentCursor: null, lastPresence: "", draftAutoSwitched: false,
    skills: [], skillFolders: [], customSkillFolders: [], skillFilter: "all", skillContents: new Map(), activeSkill: null, skillDirty: false,
    pinnedSkills: store.get("aiCanvasPinnedSkills", []), chatSkills: [], slashIndex: 0, slashMatches: [],
    manualRefs: [], chatManualRefs: [], excludedRefKeys: new Set(), lastSelectionSig: "",
    chatNodeExcluded: new Set(), refEnter: { dock: new Set(), chat: new Set() },
    comfyLoras: [], selectedComfyLoras: store.get("aiCanvasComfyLoras", []), updateInfo: null };

  // ------------------------------------------------------------------ errors & toasts
  function humanError(message) {
    let text = String(message || "Something went wrong.");
    text = text.replace(/\[WinError \d+\]\s*/g, "").replace(/\x1b\[[0-9;]*[A-Za-z]/g, "");
    text = text.replace(/'?[A-Za-z]:\\[^'"\n]+'?/g, "a project file").replace(/\/(?:Users|home)\/[^\s'"]+/g, "a project file");
    if (/process cannot access the file/i.test(text)) text = "A project file was busy. Try again.";
    if (/failed to fetch|networkerror/i.test(text)) text = "AI Canvas couldn't reach its local server. Is it still running?";
    return text.length > 200 ? `${text.slice(0, 197)}…` : text;
  }

  const ICONS = { info: "✦", success: "✓", error: "!", busy: "" };
  function toast(title, opts = {}) {
    const host = $("#toasts");
    const item = document.createElement("div");
    item.setAttribute("role", opts.tone === "error" ? "alert" : "status");
    host.prepend(item);
    let timer = null;
    const handle = {
      update(next = {}) {
        const tone = next.tone || "info";
        clearTimeout(timer);
        item.className = `toast ${tone}`;
        item.innerHTML = `<span class="toast-icon">${tone === "busy" ? '<span class="spinner"></span>' : ICONS[tone] || "✦"}</span>
          <div class="toast-copy"><strong></strong><span></span></div>
          <button class="toast-close" type="button" aria-label="Dismiss">×</button><div class="toast-actions"></div>`;
        item.querySelector("strong").textContent = next.title || "";
        item.querySelector(".toast-copy span").textContent = next.body || "";
        const actions = item.querySelector(".toast-actions");
        (next.actions || (next.action ? [next.action] : [])).forEach((action, index) => {
          const button = document.createElement("button");
          button.type = "button";
          button.className = `toast-action${index === 0 ? " primary" : ""}`;
          button.textContent = action.label;
          button.addEventListener("click", () => { action.run(); handle.close(); });
          actions.append(button);
        });
        item.querySelector(".toast-close").addEventListener("click", () => handle.close());
        const timeout = next.timeout ?? (tone === "busy" ? 0 : tone === "error" ? 5500 : (next.action || next.actions?.length) ? 4500 : 2500);
        if (timeout) {
          timer = setTimeout(() => handle.close(), timeout);
          item.onmouseenter = () => clearTimeout(timer);
          item.onmouseleave = () => { timer = setTimeout(() => handle.close(), 1800); };
        }
        return handle;
      },
      close() { clearTimeout(timer); item.classList.add("leaving"); setTimeout(() => item.remove(), 180); if (opts.onClose) { const fn = opts.onClose; opts.onClose = null; fn(); } },
    };
    handle.update({ ...opts, title });
    while (host.children.length > 2) host.lastElementChild.remove();
    return handle;
  }

  // ------------------------------------------------------------------ hub / connections
  async function refreshHubCatalog() {
    try {
      const response = await fetch("/api/hub/refresh", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      if (!response.ok) throw new Error("Refresh failed");
      ui.hub = await response.json();
      if (typeof liveModelsLoaded !== "undefined") liveModelsLoaded.clear();
      if (A?.els?.providerInput?.value) refreshWriterModels(A.els.providerInput.value, true);
      renderHub();
      return ui.hub;
    } catch {
      return loadHub();
    }
  }
  async function loadHub() {
    try {
      const response = await fetch("/api/hub", { cache: "no-store" });
      if (!response.ok) throw new Error("Hub unavailable");
      ui.hub = await response.json();
    } catch {
      ui.hub = ui.hub || { connections: [], catalog: [], mockMode: false, mcp: null, agent: {} };
    }
    renderHub();
    return ui.hub;
  }
  const configuredIds = () => new Set((ui.hub?.connections || []).filter((c) => c.configured).map((c) => c.id));
  const isAvailable = (entry) => (entry?.provider === "comfyui" || entry?.source === "custom_api")
    ? true
    : Boolean(entry?.available) || ui.hub?.mockMode || configuredIds().has(entry?.provider);
  const connectionName = (id) => id === "comfyui"
    ? "Local · ComfyUI Workflows"
    : id === "custom_api"
      ? "Custom APIs"
      : ui.hub?.connections.find((c) => c.id === id)?.name
        || (ui.hub?.mcpServers || []).find((server) => server.id === id)?.name || id;

  function renderHub() {
    const hub = ui.hub;
    if (!hub) return;
    const savedWriter = defaultWriter();
    if (!ui.defaultWriterApplied && savedWriter && [...A.els.providerInput.options].some((option) => option.value === savedWriter)) {
      ui.defaultWriterApplied = true;
      ui.draftAutoSwitched = true;
      if (A.els.providerInput.value !== savedWriter) { A.els.providerInput.value = savedWriter; A.els.providerInput.dispatchEvent(new Event("change")); }
    }
    setTimeout(renderDefaults, 0);
    setTimeout(() => renderMcp(), 0);
    setTimeout(() => refreshWriterModels(A.els.providerInput.value), 0);
    const configured = configuredIds();
    const pill = $("#hubPill");
    pill.classList.toggle("ok", configured.size > 0 || hub.mockMode);
    pill.classList.toggle("attention", !configured.size && !hub.mockMode);
    pill.classList.toggle("claude", Boolean(hub.agent?.agentConnected));
    $("#hubPillText").textContent = hub.mockMode ? "Demo mode" : configured.has("vidlab") ? "VidLab" : configured.size ? `${configured.size} connected` : "Connect AI";
    $("#emptySetup").hidden = configured.size > 0 || hub.mockMode;
    renderConnections();
    renderModelButton();
    renderClaude();
  }

  function capBadges(caps) {
    return `<span class="cap-badges">${caps.map((cap) => `<span class="cap cap-${cap}">${cap === "3d" ? "3D" : cap[0].toUpperCase() + cap.slice(1)}</span>`).join("")}</span>`;
  }
  function connectionRow(connection) {
    const row = document.createElement("div");
    row.className = `connection-row${connection.configured ? " connected" : ""}`;
    row.innerHTML = `
      <div class="connection-main"><div class="connection-title"><strong>${esc(connection.name)}</strong>${capBadges(connection.caps)}</div><small>${esc(connection.blurb)}</small></div>
      <div class="connection-side">${connection.configured
        ? `<span class="connection-state">● Connected${connection.fromEnvironment ? " (env)" : ""}</span>${connection.fromEnvironment ? "" : `<button class="text-button" type="button" data-remove="${connection.id}">Remove</button>`}`
        : `<a class="text-button" href="${esc(connection.keyUrl)}" target="_blank" rel="noopener noreferrer">Get key ↗</a><button class="button secondary small" type="button" data-add="${connection.id}">Add key</button>`}</div>
      <form class="connection-form" data-form="${connection.id}" hidden><input type="password" placeholder="Paste ${esc(connection.name)} key" autocomplete="off" spellcheck="false" aria-label="${esc(connection.name)} key" /><button class="button primary small" type="submit">Save</button></form>`;
    return row;
  }
  function renderConnections() {
    const connections = ui.hub?.connections || [];
    const universal = connections.find((c) => c.id === "vidlab");
    if (universal) {
      $("#universalCard").innerHTML = `
        <div class="universal-card${universal.configured ? " connected" : ""}">
          <div class="uc-copy"><span class="uc-badge">${universal.configured ? "Connected" : "Universal key"}</span>
            <h3>VidLab: one key, every model</h3>
            <p>Nano Banana Pro, GPT Image, Seedream, FLUX, Midjourney, Seedance, Veo, Kling, plus Claude Opus 5.5 for prompt writing. New models appear automatically.</p>${capBadges(universal.caps)}</div>
          <div class="uc-action">${universal.configured
            ? `<span class="connection-state big">● Ready to create</span>${universal.fromEnvironment ? "" : `<button class="text-button" type="button" data-remove="vidlab">Remove key</button>`}`
            : `<form class="uc-form" data-form="vidlab"><input type="password" placeholder="vidlab_sk_…" autocomplete="off" spellcheck="false" aria-label="VidLab key" /><button class="button primary" type="submit">Connect</button></form><a class="text-button" href="${esc(universal.keyUrl)}" target="_blank" rel="noopener noreferrer">Get a VidLab key ↗</a>`}</div>
        </div>`;
    }
    const personal = $("#personalConnections");
    const addons = $("#addonConnections");
    personal.innerHTML = ""; addons.innerHTML = "";
    const claudeRow = document.createElement("div");
    const readyApps = (ui.hub?.localApps || []).filter((app) => app.installed);
    const cliInstalled = readyApps.length > 0;
    claudeRow.className = `connection-row claude-row${cliInstalled ? " connected" : ""}`;
    claudeRow.innerHTML = `<div class="connection-main"><div class="connection-title"><strong>Local AI apps</strong>${capBadges(["text"])}</div>
      <small>${cliInstalled ? `Ready: ${readyApps.map((app) => esc(app.name)).join(", ")}.` : "Claude Code, Codex, Gemini CLI or any command."} Your own subscription writes prompts. No API key.</small></div>
      <div class="connection-side">${cliInstalled ? '<span class="connection-state">● Ready</span>' : ""}<button class="button ${cliInstalled ? "secondary" : "primary"} small" type="button" data-claude-setup>${cliInstalled ? "Options" : "Set up"}</button></div>`;
    claudeRow.querySelector("[data-claude-setup]").addEventListener("click", () => showSettingsSection("claude"));
    personal.append(claudeRow);
    connections.filter((c) => c.tier === "personal").forEach((c) => personal.append(connectionRow(c)));
    connections.filter((c) => c.tier === "addon").forEach((c) => addons.append(connectionRow(c)));
    renderCustomApis();
  }
  function renderCustomApis() {
    const list = $("#customApiList");
    if (!list) return;
    const apis = ui.hub?.customApis || [];
    if (!apis.length) {
      list.innerHTML = "";
      return;
    }
    const roleLabel = { writer: "Prompt writer", image: "Image API", video: "Video API" };
    list.innerHTML = apis.map((api) => `
      <div class="connection-row connected">
        <div class="connection-main">
          <div class="connection-title"><strong>${esc(api.name)}</strong><span class="cap-badge">${esc(roleLabel[api.kind] || api.kind)}</span>${api.loopback ? '<span class="cap-badge">Local</span>' : ""}</div>
          <small>${esc(api.apiBase)}${api.model ? ` · model: ${esc(api.model)}` : ""}</small>
        </div>
        <div class="connection-side">
          <span class="connection-state">● Ready</span>
          <button type="button" class="text-button" data-remove-custom-api="${esc(api.id)}">Remove</button>
        </div>
      </div>`).join("");
    list.querySelectorAll("[data-remove-custom-api]").forEach((btn) => btn.addEventListener("click", async () => {
      const id = btn.dataset.removeCustomApi;
      const res = await fetch(`/api/custom-apis/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (res.ok) {
        await loadHub();
        await A?.checkProviderHealth?.();
        toast("Custom API removed", { timeout: 1800 });
      }
    }));
  }
  async function saveKey(connectionId, apiKey, statusTarget) {
    const say = (text, tone = "") => { if (statusTarget) { statusTarget.textContent = text; statusTarget.dataset.tone = tone; } };
    say("Checking key…");
    try {
      const response = await fetch(`/api/hub/${encodeURIComponent(connectionId)}/credential`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ apiKey }) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Could not save the key.");
      const name = connectionName(connectionId);
      say(`${name} connected${result.validated ? " and verified" : ""}.`, "ok");
      toast(`${name} connected`, { tone: "success", body: result.validated ? "Key verified and stored securely on this device." : "Key stored securely on this device." });
      await loadHub();
      await A?.checkProviderHealth();
      liveModelsLoaded.delete(connectionId);
      refreshWriterModels(connectionId, true);
      return true;
    } catch (error) {
      say(humanError(error.message), "error");
      return false;
    }
  }
  const detectKey = (key) => KEY_PREFIXES.find(([, prefix]) => key.startsWith(prefix))?.[0] || null;

  // ------------------------------------------------------------------ settings & sheets
  function openSettings(section = "overview") {
    closePopover();
    $("#settingsSheet").hidden = false;
    showSettingsSection(section);
    loadHub();
    setTimeout(() => (section === "connections" ? $("#quickKeyInput") : $("#settingsSheet .sheet-close"))?.focus(), 30);
  }
  function showSettingsSection(section) {
    if (section === "overview") { renderOverview(); loadComfy().then(renderOverview); loadLocalApps().then(renderOverview); checkAppUpdates(false); }
    if (section === "mcp") renderMcp();
    if (section === "storage") loadStorage();
    if (section === "claude") loadClaudeCli();
    if (section === "writer") refreshWriterModels(A.els.providerInput.value, true);
    if (section === "skills") loadSkills().then(renderSkillFolderSettings);
    if (section === "comfy") loadComfy();
    if (section === "maps") loadSystemDependencies().then(renderMapModelsSettings);
    $$("#settingsSheet [data-section]").forEach((button) => button.classList.toggle("active", button.dataset.section === section));
    $$("#settingsSheet [data-panel]").forEach((panel) => { panel.hidden = panel.dataset.panel !== section; });
  }
  // Overview: one glance at what works, each tile with the one action that fixes or changes it.
  function renderOverview() {
    const host = $("#overviewTiles");
    if (!host || !A || !ui.hub) return;
    const writerId = A.els.providerInput.value;
    const writerProvider = (A.state.providers || []).find((item) => item.id === writerId);
    const writerOk = writerReady() && !writerOff();
    const glyph = writerGlyph();
    const modelName = A.els.modelInput.selectedOptions?.[0]?.textContent.split(" · ")[0] || "";
    const kindTile = (kind) => {
      const entries = catalogFor(kind).filter(isAvailable);
      const chosen = defaultModel(kind);
      const entry = chosen && chosen !== "auto" ? catalogFor(kind).find((item) => item.id === chosen) : null;
      return { ok: Boolean(entry), value: entry ? entry.label : (entries.length ? "Not selected" : "Nothing connected"),
        sub: entries.length ? `${entries.length} model${entries.length === 1 ? "" : "s"} ready` : "Add a key, an AI service or ComfyUI" };
    };
    const comfy = ui.comfy || {};
    const comfyWorkflows = (comfy.workflows || []).length;
    const services = (ui.hub.connections || []).filter((item) => item.configured).map((item) => item.name);
    const mcp = (ui.hub.mcpServers || []).filter((item) => item.connected).length;
    const tiles = [
      { key: "writer", icon: glyph.text, color: glyph.background, title: "Prompt writer", ok: writerOk,
        value: writerOff() ? "Off · your words go as-is" : `${writerProvider?.name || glyph.label}${modelName ? ` · ${modelName}` : ""}`,
        sub: writerOk ? "Writes prompts from your words and references" : "Not connected yet", action: writerOk ? "Change" : "Connect",
        run: () => (writerOk ? $("#defaultWriter").focus() : showSettingsSection("claude")) },
      { key: "image", icon: "▣", title: "Images", ...kindTile("image"), action: "Models", run: () => $("#defaultModel-image").focus() },
      { key: "video", icon: "▶", title: "Video", ...kindTile("video"), action: "Models", run: () => $("#defaultModel-video").focus() },
      { key: "comfy", icon: "◧", title: "Local GPU · ComfyUI", ok: Boolean(comfy.running || (comfy.installDir && comfyWorkflows)),
        value: comfy.running ? "Running" : comfy.installDir ? "Ready · starts when needed" : (comfy.found || []).length ? "Found on this computer" : "Not set up",
        sub: comfy.installDir ? `${comfyWorkflows} workflow${comfyWorkflows === 1 ? "" : "s"}` : "Free generation on your own graphics card",
        action: comfy.installDir ? "Open" : "Set up", run: () => showSettingsSection("comfy") },
      { key: "services", icon: "⇄", title: "Connected services", ok: services.length + mcp > 0 || Boolean(ui.hub.mockMode),
        value: ui.hub.mockMode ? "Demo mode" : services.length ? services.slice(0, 3).join(", ") + (services.length > 3 ? ` +${services.length - 3}` : "") : "None yet",
        sub: `${services.length} API key${services.length === 1 ? "" : "s"} · ${mcp} MCP server${mcp === 1 ? "" : "s"}`, action: "Manage", run: () => showSettingsSection("connections") },
    ];
    host.innerHTML = tiles.map((tile, index) => `<button type="button" class="overview-tile ${tile.ok ? "ok" : "todo"}" data-tile="${index}">
      <span class="overview-icon" ${tile.color ? `style="background:#1C1C1C;color:#EDEDED"` : ""}>${esc(tile.icon)}</span>
      <span class="overview-main"><small>${esc(tile.title)}</small><strong>${esc(tile.value)}</strong><em>${esc(tile.sub)}</em></span>
      <span class="overview-action">${esc(tile.action)} →</span><i class="overview-state" aria-label="${tile.ok ? "Ready" : "Needs setup"}"></i></button>`).join("");
    host.querySelectorAll("[data-tile]").forEach((button) => button.addEventListener("click", () => tiles[Number(button.dataset.tile)].run()));
    // nav dots: amber where something needs attention
    const attention = { claude: !writerOk && writerId === "claude_cli", comfy: Boolean((comfy.found || []).length && !comfy.installDir),
      mcp: (ui.hub.mcpServers || []).some((item) => item.needsSignIn || item.error), connections: !services.length && !ui.hub.mockMode && !writerOk };
    $$("#settingsSheet [data-nav-dot]").forEach((dot) => { dot.hidden = !attention[dot.dataset.navDot]; });
  }

  const SHEETS = ["#settingsSheet", "#shortcutSheet", "#modelViewerSheet", "#commandPalette", "#folderPickerSheet", "#setupChecklistModal", "#onboardingModal"];
  function closeSheets() {
    SHEETS.forEach((id) => { const el = $(id); if (el) el.hidden = true; });
    $("#modelViewerStage").innerHTML = "";
  }
  const anySheetOpen = () => SHEETS.some((id) => { const el = $(id); return Boolean(el && !el.hidden); });

  // ------------------------------------------------------------------ Setup checklist, dependencies, onboarding & Map models
  let sysDeps = null;
  const installingTargets = new Set();

  async function loadSystemDependencies() {
    try {
      const res = await fetch("/api/system/dependencies", { cache: "no-store" });
      if (!res.ok) return null;
      sysDeps = await res.json();
      if ($("#setupChecklistModal") && !$("#setupChecklistModal").hidden) renderSetupChecklist();
      if ($("#settingsSheet") && !$("#settingsSheet").hidden) renderMapModelsSettings();
      const missingReq = (sysDeps.readiness?.missingRequired || []).length > 0;
      const mapsDot = $('#settingsSheet [data-nav-dot="maps"]');
      if (mapsDot) mapsDot.hidden = Boolean(sysDeps.mapModels?.learnedInstalled);
      if (missingReq && $("#hubPillText") && !$("#hubPillText").dataset.warned) {
        $("#hubPillText").dataset.warned = "1";
      }
      return sysDeps;
    } catch {
      return null;
    }
  }

  async function installDependency(target, logEl = $("#setupInstallLog")) {
    if (!target || installingTargets.has(target)) return false;
    installingTargets.add(target);
    if ($("#setupChecklistModal") && !$("#setupChecklistModal").hidden) renderSetupChecklist();
    if (logEl) { logEl.hidden = false; logEl.textContent = `Starting installation for ${target}…`; }
    const busy = toast(`Installing ${target}…`, { tone: "busy", body: "Downloading into local environment…" });
    try {
      const startRes = await fetch("/api/system/install", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target }),
      });
      const startData = await startRes.json().catch(() => ({}));
      if (!startRes.ok || !startData.job?.id) throw new Error(startData.error || "Could not start installer.");
      const jobId = startData.job.id;
      while (true) {
        await new Promise((r) => setTimeout(r, 850));
        const pollRes = await fetch(`/api/system/install/${encodeURIComponent(jobId)}`, { cache: "no-store" });
        const pollData = await pollRes.json().catch(() => ({}));
        const job = pollData.job || {};
        if (logEl && (job.output || job.error)) logEl.textContent = job.error || job.output;
        if (job.state === "ready") {
          busy?.close?.();
          toast(`${job.name || target} installed`, { tone: "success", timeout: 2600 });
          installingTargets.delete(target);
          await loadSystemDependencies();
          return true;
        }
        if (job.state === "error") throw new Error(job.error || `Failed to install ${target}.`);
      }
    } catch (error) {
      busy?.close?.();
      installingTargets.delete(target);
      toast(`Could not install ${target}`, { tone: "error", body: humanError(error.message) });
      if ($("#setupChecklistModal") && !$("#setupChecklistModal").hidden) renderSetupChecklist();
      return false;
    }
  }

  function renderSetupChecklist() {
    const svcHost = $("#setupServicesList");
    const aiHost = $("#setupAiReadinessList");
    const installAllBtn = $("#setupInstallAllBtn");
    if (!svcHost || !aiHost || !sysDeps) return;

    const services = sysDeps.services || [];
    const missingReq = services.filter((s) => s.required && !s.installed);
    if (installAllBtn) {
      installAllBtn.hidden = missingReq.length === 0;
      installAllBtn.disabled = installingTargets.size > 0;
      installAllBtn.textContent = installingTargets.has("core") ? "Installing…" : `Install all required (${missingReq.length})`;
    }

    svcHost.innerHTML = services.map((s) => {
      const busy = installingTargets.has(s.installTarget);
      const badge = s.installed
        ? '<span class="badge-ready">Installed ✓</span>'
        : `<span class="badge-warn">${s.required ? "Required" : "Optional"}</span>`;
      const action = s.installed
        ? ""
        : `<button type="button" class="button ${s.required ? "primary" : "secondary"} small" data-install-svc="${esc(s.installTarget)}" ${busy ? "disabled" : ""}>${busy ? "Installing…" : "Install"}</button>`;
      return `<div class="connection-row ${s.installed ? "configured" : ""}">
        <div class="connection-copy"><strong>${esc(s.name)}</strong><small>${esc(s.desc)} · ${esc(s.detail)}</small></div>
        <div class="connection-side">${badge}${action}</div>
      </div>`;
    }).join("");

    svcHost.querySelectorAll("[data-install-svc]").forEach((btn) => btn.addEventListener("click", () => {
      installDependency(btn.dataset.installSvc, $("#setupInstallLog"));
    }));

    const r = sysDeps.readiness || {};
    aiHost.innerHTML = `
      <div class="connection-row ${r.hasPromptWriter ? "configured" : ""}">
        <div class="connection-copy"><strong>Prompt Writer</strong><small>${r.hasPromptWriter ? "Ready — drafts structured prompts from your notes & skills." : "Connect your existing Claude Code, Codex, Gemini CLI, or paste an API key."}</small></div>
        <div class="connection-side">
          ${r.hasPromptWriter ? '<span class="badge-ready">Ready ✓</span>' : '<span class="badge-warn">Setup needed</span>'}
          <button type="button" class="button secondary small" data-setup-go="claude">Local AI Apps</button>
          <button type="button" class="button primary small" data-setup-go="connections">API Keys</button>
        </div>
      </div>
      <div class="connection-row ${r.hasImageGenerator ? "configured" : ""}">
        <div class="connection-copy"><strong>Image Generator</strong><small>${r.hasImageGenerator ? "Ready — cloud API, MCP generator, or local ComfyUI is connected." : "Add any Image API key (Fal, Replicate, Gemini, etc.), connect an MCP server, or link local ComfyUI."}</small></div>
        <div class="connection-side">
          ${r.hasImageGenerator ? '<span class="badge-ready">Ready ✓</span>' : '<span class="badge-warn">Setup needed</span>'}
          <button type="button" class="button secondary small" data-setup-go="comfy">ComfyUI GPU</button>
          <button type="button" class="button primary small" data-setup-go="connections">API Keys / MCP</button>
        </div>
      </div>`;
    aiHost.querySelectorAll("[data-setup-go]").forEach((btn) => btn.addEventListener("click", () => {
      closeSheets();
      openSettings(btn.dataset.setupGo);
    }));
  }

  function openSetupChecklist() {
    closePopover();
    const modal = $("#setupChecklistModal");
    if (!modal) return;
    modal.hidden = false;
    loadSystemDependencies().then(renderSetupChecklist);
  }

  function openOnboarding() {
    closePopover();
    const modal = $("#onboardingModal");
    if (!modal) return;
    modal.hidden = false;
  }

  function closeOnboarding() {
    const modal = $("#onboardingModal");
    if (modal) modal.hidden = true;
    store.set("aiCanvasOnboarded", true);
  }

  function promptInstallService(serviceId, message = "") {
    const labelMap = { ffmpeg: "FFmpeg", "yt-dlp": "yt-dlp (Link Downloader)", core: "Core Media Packages", maps: "Learned Map Models" };
    const title = labelMap[serviceId] || serviceId;
    toast(`${title} is not installed`, {
      tone: "error",
      timeout: 9000,
      body: message || `Install ${title} to enable this feature.`,
      action: {
        label: "Install now",
        run: () => {
          openSetupChecklist();
          installDependency(serviceId, $("#setupInstallLog"));
        },
      },
    });
  }

  function renderMapModelsSettings() {
    const m = sysDeps?.mapModels;
    const listHost = $("#mapModelsList");
    if (!m || !listHost) return;
    const dot = $("#mapModelsDot");
    const title = $("#mapModelsTitle");
    const sub = $("#mapModelsSub");
    const installBtn = $("#installMapsBtn");
    const tierSelect = $("#mapsTierSelect");

    if (dot) dot.classList.toggle("ok", Boolean(m.learnedInstalled));
    if (title) title.textContent = m.learnedInstalled ? `Learned maps ready · ${String(m.device || "cpu").toUpperCase()}` : "Using built-in Canny only";
    if (sub) sub.textContent = `Active tier: ${m.effectiveTier === "gpu" ? "Studio GPU (SOTA)" : "Fast CPU"} · Registry v${m.version || "2026"}`;
    if (installBtn) {
      installBtn.hidden = Boolean(m.learnedInstalled);
      installBtn.disabled = installingTargets.has("maps");
      installBtn.textContent = installingTargets.has("maps") ? "Installing…" : "Install Learned Maps";
    }
    if (tierSelect && m.configuredTier) tierSelect.value = m.configuredTier;

    const entries = Object.values(m.maps || {});
    listHost.innerHTML = entries.map((item) => {
      const aux = (item.comfyAuxInstalled || []).length
        ? `<span class="badge-ready">Comfy Aux: ${esc(item.comfyAuxInstalled[0])}</span>`
        : "";
      const cached = item.cached ? '<span class="badge-ready">Cached</span>' : '<span class="badge-warn">On first use</span>';
      return `<div class="connection-row ${item.cached ? "configured" : ""}">
        <div class="connection-copy"><strong>${esc(item.label)}</strong><small>${esc(item.activeLabel)} · <code>${esc(item.repo)}</code></small></div>
        <div class="connection-side">${aux}${cached}</div>
      </div>`;
    }).join("");
  }
  function renderClaude() {
    loadClaudeCli();
    const mcp = ui.hub?.mcp;
    if (mcp) {
      $("#claudeCodeCommand").textContent = mcp.claudeCode;
      $("#claudeDesktopConfig").textContent = JSON.stringify(mcp.claudeDesktop, null, 2);
    }
    const connected = ui.hub?.agent?.agentConnected;
    $("#claudeStatus").classList.toggle("ok", Boolean(connected));
    $("#claudeStatus").lastElementChild.textContent = connected ? "Claude is connected to this canvas." : "Waiting for Claude. Add the server below, then ask Claude about your canvas.";
  }

  // ------------------------------------------------------------------ catalog & model
  const comfyCatalog = () => (ui.comfy?.workflows || [])
    .filter((w) => w.kind === "image" || w.kind === "video")
    .map((w) => {
      const bindings = w.bindings || {};
      const maxImages = (bindings.imageNodeIds || []).length;
      const hasVideo = Boolean(bindings.videoNodeId);
      const params = { prompt: { required: true } };
      if (maxImages > 1) params.images = { max: maxImages };
      else if (maxImages === 1) params.image = { max: 1, required: Boolean(w.needsImage) };
      if (hasVideo) params.video = { max: 1 };
      if (bindings.sizeNodeId) params.aspect_ratio = { options: ["1:1", "16:9", "9:16", "4:3", "3:4"] };
      return {
        id: `comfy:${w.id}`,
        workflowId: w.id,
        kind: w.kind,
        provider: "comfyui",
        label: w.name,
        available: true,
        requiresReference: Boolean(w.needsImage),
        maxImages,
        maxVideos: hasVideo ? 1 : 0,
        multiReference: maxImages > 1,
        acceptsVideo: hasVideo,
        params,
        tags: ["Local ComfyUI"],
      };
    });
  const catalogFor = (kind) => [
    ...comfyCatalog().filter((entry) => entry.kind === kind),
    ...(ui.hub?.catalog || []).filter((entry) => entry.kind === kind && entry.provider !== "comfy"),
  ];
  function autoEntry(kind, hasReference) {
    const entries = catalogFor(kind);
    for (const provider of AUTO_PRIORITY) {
      const hit = entries.find((entry) => entry.provider === provider && isAvailable(entry) && !entry.needsModelId && (hasReference || !entry.requiresReference));
      if (hit) return hit;
    }
    return null;
  }
  function selectedEntry() {
    const value = $("#modelSelect").value;
    return !value || value === "auto" ? null : catalogFor(ui.kind).find((entry) => entry.id === value) || null;
  }
  function renderModelButton() {
    const select = $("#modelSelect");
    const saved = currentModel(ui.kind);
    select.innerHTML = `<option value="">Select model</option>${catalogFor(ui.kind).map((e) => `<option value="${esc(e.id)}">${esc(prettyModelName(e))}</option>`).join("")}`;
    select.value = saved && saved !== "auto" && [...select.options].some((o) => o.value === saved) ? saved : "";
    const entry = selectedEntry();
    const input = $("#modelIdInput");
    input.hidden = !entry?.needsModelId;
    input.value = store.get(`aiCanvasModelId:${entry?.id}`, "");
    input.placeholder = entry?.provider === "replicate" ? "owner/model" : "model id";
    refreshLoraButton();
    updateComposer();
  }
  const favModels = () => new Set(Array.isArray(store.get("aiCanvasFavModels", [])) ? store.get("aiCanvasFavModels", []) : []);
  function toggleFavModel(id) {
    const next = favModels();
    if (next.has(id)) next.delete(id); else next.add(id);
    store.set("aiCanvasFavModels", [...next]);
  }
  const recentModels = (kind) => {
    const raw = store.get(`aiCanvasRecentModels:${kind}`, []);
    return Array.isArray(raw) ? raw.filter((x) => typeof x === "string") : [];
  };
  function recordRecentModel(kind, id) {
    if (!id || id === "auto") return;
    const prev = recentModels(kind).filter((x) => x !== id);
    store.set(`aiCanvasRecentModels:${kind}`, [id, ...prev].slice(0, 6));
  }
  function setModel(value, { remember = true } = {}) {
    $("#modelSelect").value = value;
    ui.sessionModel = { ...(ui.sessionModel || {}), [ui.kind]: value };
    if (remember) store.set(`aiCanvasModel:${ui.kind}`, value);
    recordRecentModel(ui.kind, value);
    renderModelButton();
    if (selectedEntry()?.needsModelId) $("#modelIdInput").focus();
  }

  // ------------------------------------------------------------------ popovers
  let popoverAnchor = null;
  function closePopover() {
    const pop = $("#popover");
    pop.hidden = true;
    pop.classList.remove("is-model-picker");
    popoverAnchor?.setAttribute("aria-expanded", "false");
    popoverAnchor = null;
  }
  function openPopover(anchor, html, { width = 380, onOpen } = {}) {
    if (popoverAnchor === anchor) { closePopover(); return; }
    closePopover();
    const pop = $("#popover");
    pop.innerHTML = html;
    pop.style.width = `${width}px`;
    pop.hidden = false;
    popoverAnchor = anchor;
    anchor.setAttribute("aria-expanded", "true");
    const rect = anchor.getBoundingClientRect();
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
    pop.style.left = `${left}px`;
    const dock = anchor.closest(".dock")?.getBoundingClientRect();
    if (!dock && rect.top < window.innerHeight * 0.5) {
      pop.style.top = `${Math.round(rect.bottom + 8)}px`;
      pop.style.bottom = "auto";
    } else {
      pop.style.bottom = `${window.innerHeight - (dock ? dock.top : rect.top) + 10}px`;
      pop.style.top = "auto";
    }
    onOpen?.(pop);
  }
  function prettyModelName(entry) {
    if (!entry) return "";
    const raw = String(entry.label || entry.model || entry.id || "").trim();
    if (!raw) return "";
    if (raw.includes(" ") && /[A-Z]/.test(raw) && !raw.includes("_")) return raw;
    const s = raw
      .replace(/^(black-forest-labs|bytedance|ideogram-ai|kuaishou|alibaba|google|openai)[/_-]/i, "")
      .replace(/_with_(?=\d+k\b)/gi, "_")
      .replace(/[_-](image|video|raster)$/i, "")
      .replace(/(\d+)p(\d+)/gi, "$1.$2")
      .replace(/([a-z])v(\d)/gi, "$1 v$2")
      .replace(/\bv(\d+)_(\d+)(?=_|$)/gi, "v$1.$2")
      .replace(/flux(\d)/gi, "flux $1")
      .replace(/[_-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    const upper = new Set(["ai", "hd", "sd", "sdxl", "3d", "2k", "4k", "8k", "gpt", "flux", "ltx"]);
    return s.split(" ").map((w) => {
      const low = w.toLowerCase();
      if (upper.has(low)) return low.toUpperCase();
      if (/^v\d/.test(low)) return `v${low.slice(1)}`;
      if (/^\d/.test(low)) return low.toUpperCase();
      return low.charAt(0).toUpperCase() + low.slice(1);
    }).join(" ");
  }

  const BRAND_SVGS = {
    google: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M21.6 12.2c0-.7-.1-1.4-.2-2H12v3.8h5.4c-.2 1.2-.9 2.3-2 3v2.5h3.2c1.9-1.7 3-4.3 3-7.3Z"/><path fill="#34A853" d="M12 22c2.7 0 5-.9 6.6-2.5l-3.2-2.5c-.9.6-2 1-3.4 1-2.6 0-4.8-1.8-5.6-4.1H3.1v2.6C4.7 19.7 8.1 22 12 22Z"/><path fill="#FBBC05" d="M6.4 13.9c-.2-.6-.3-1.2-.3-1.9s.1-1.3.3-1.9V7.5H3.1C2.4 8.9 2 10.4 2 12s.4 3.1 1.1 4.5l3.3-2.6Z"/><path fill="#EA4335" d="M12 6c1.5 0 2.8.5 3.8 1.5l2.9-2.9C17 3 14.7 2 12 2 8.1 2 4.7 4.3 3.1 7.5l3.3 2.6C7.2 7.8 9.4 6 12 6Z"/></svg>',
    flux: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M2.5 19 12 4l9.5 15H18L12 9.4 6 19H2.5Zm6 0L12 13.2 15.5 19h-7Zm9.8-5.5 1.8-1.2 1.4 2.2-1.8 1.2-1.4-2.2Z"/></svg>',
    seedream: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="10" width="2.8" height="8" rx="1.2" fill="#3b82f6"/><rect x="8.6" y="7" width="2.8" height="11" rx="1.2" fill="#2563eb"/><rect x="13.2" y="11" width="2.8" height="7" rx="1.2" fill="#06b6d4"/><rect x="17.8" y="5" width="2.8" height="13" rx="1.2" fill="#38bdf8"/></svg>',
    recraft: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M6.5 4.5h6.8a4.8 4.8 0 0 1 2.2 9.1L18.8 19.5h-3.7l-2.8-5.3H9.8v5.3H6.5V4.5Zm3.3 2.8v4.3h3.3a2.15 2.15 0 0 0 0-4.3H9.8Z"/></svg>',
    ideogram: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M7.5 6h9v2.6h-3.1v6.8h3.1V18h-9v-2.6h3.1V8.6H7.5V6Z"/></svg>',
    openai: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M22.28 9.82a5.98 5.98 0 0 0-.52-4.91 6.05 6.05 0 0 0-6.51-2.9A6.07 6.07 0 0 0 4.98 4.18a5.98 5.98 0 0 0-4 2.9 6.05 6.05 0 0 0 .74 7.1 5.98 5.98 0 0 0 .51 4.91 6.05 6.05 0 0 0 6.51 2.9A5.98 5.98 0 0 0 13.26 24a6.06 6.06 0 0 0 5.77-4.21 5.99 5.99 0 0 0 4-2.9 6.06 6.06 0 0 0-.75-7.07ZM13.26 22.43a4.48 4.48 0 0 1-2.88-1.04l.14-.08 4.78-2.76a.8.8 0 0 0 .39-.68v-6.74l2.02 1.17a.07.07 0 0 1 .04.05v5.58a4.5 4.5 0 0 1-4.49 4.5ZM3.6 18.3a4.47 4.47 0 0 1-.54-3.01l.14.08 4.78 2.76a.77.77 0 0 0 .78 0l5.84-3.37v2.33a.08.08 0 0 1-.03.06L9.74 19.95a4.5 4.5 0 0 1-6.14-1.65ZM2.34 7.9a4.49 4.49 0 0 1 2.37-1.97V11.6a.77.77 0 0 0 .39.68l5.81 3.35-2.02 1.17a.08.08 0 0 1-.07 0l-4.83-2.79A4.5 4.5 0 0 1 2.34 7.9Zm16.6 3.85L13.1 8.36l2.02-1.16a.08.08 0 0 1 .07 0l4.83 2.79a4.49 4.49 0 0 1-.68 8.1v-5.67a.79.79 0 0 0-.4-.67Zm2.01-3.02-.14-.09-4.77-2.78a.78.78 0 0 0-.79 0L9.41 9.23V6.9a.07.07 0 0 1 .03-.06l4.83-2.79a4.5 4.5 0 0 1 6.68 4.66ZM8.31 12.86 6.29 11.7a.08.08 0 0 1-.04-.06V6.07a4.5 4.5 0 0 1 7.38-3.45l-.14.08-4.78 2.76a.8.8 0 0 0-.39.68l-.01 6.72Zm1.1-2.37 2.6-1.5 2.6 1.5v3l-2.6 1.5-2.6-1.5v-3Z"/></svg>',
    kling: '<svg viewBox="0 0 24 24" aria-hidden="true"><ellipse cx="12" cy="12" rx="8.2" ry="4.6" fill="none" stroke="currentColor" stroke-width="1.9" transform="rotate(-28 12 12)"/><ellipse cx="12" cy="12" rx="8.2" ry="4.6" fill="none" stroke="currentColor" stroke-width="1.9" transform="rotate(28 12 12)"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/></svg>',
    midjourney: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" d="M3.5 16.5h17M6 16.5c1.2-5 4.2-8.8 6-11 2.2 3.8 4.5 7.4 5.5 11M5 19.2c4 1 10 1 14 0"/></svg>',
    grok: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M16.2 6.8A6.8 6.8 0 1 0 18.6 14M6.2 17.8 18.8 5.2"/><path fill="currentColor" d="M18.6 4.4a1.2 1.2 0 1 1-1.7 1.7 1.2 1.2 0 0 1 1.7-1.7Z"/></svg>',
    qwen: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="#8b5cf6" stroke-width="2" stroke-linejoin="round" d="M12 3.5 19.4 7.8v8.4L12 20.5l-7.4-4.3V7.8L12 3.5Z"/><path fill="none" stroke="#a78bfa" stroke-width="1.6" stroke-linejoin="round" d="M12 7.2 16 9.6v4.8L12 16.8 8 14.4V9.6L12 7.2Z"/></svg>',
    pixverse: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#a855f7" d="M6.5 4.5h6.2a4.6 4.6 0 0 1 0 9.2H10v5.8H6.5V4.5Z"/><path fill="#ec4899" d="M10 13.7h4.2l3.8 5.8h-4.1L10 13.7Z"/></svg>',
    wan: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="#f97316" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" d="M3.5 8.5c2 0 2.6 7 4.4 7s2.3-6 4.1-6 2.3 6 4.1 6 2.4-7 4.4-7"/></svg>',
    minimax: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="#ec4899" stroke-width="2" stroke-linecap="round" d="M4 12v3m4-7v10m4-12v14m4-11v9m4-5v3"/></svg>',
    luma: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#0284c7" d="M12 3 4 7.5v9L12 21l8-4.5v-9L12 3Z"/><path fill="#38bdf8" d="M12 3v18l8-4.5v-9L12 3Z"/><path fill="#bae6fd" d="M12 3 4 7.5 12 12l8-4.5L12 3Z"/></svg>',
    runway: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4.5" y="4.5" width="15" height="15" rx="3.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M9 15.5V8.5h4a2.2 2.2 0 0 1 0 4.4H9m3.2 0 3.3 2.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    ltx: '<svg viewBox="0 0 24 24" aria-hidden="true"><text x="12" y="15.5" text-anchor="middle" fill="currentColor" font-size="9.5" font-weight="900" font-family="system-ui,sans-serif" letter-spacing="-0.4">LTX</text></svg>',
    comfyui: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="7" cy="8" r="2.3" fill="currentColor"/><circle cx="7" cy="16" r="2.3" fill="currentColor"/><circle cx="17" cy="12" r="2.5" fill="currentColor"/><path d="M9.3 8h3c1.5 0 2 4 2.4 4M9.3 16h3c1.5 0 2-4 2.4-4" fill="none" stroke="currentColor" stroke-width="1.7"/></svg>',
  };

  function modelFamilyInfo(entry) {
    if (!entry) return { id: "other", name: "Other", icon: "◇", tint: "" };
    if (entry.provider === "comfyui" || entry.source === "comfy") return { id: "comfyui", name: "ComfyUI", icon: BRAND_SVGS.comfyui, tint: "" };
    if (entry.provider === "custom_api" || entry.source === "custom_api") return { id: "custom_api", name: "Custom API", icon: "⚡", tint: "" };
    const blob = `${entry.model || ""} ${entry.label || ""} ${(entry.tags || []).join(" ")}`.toLowerCase();
    const families = [
      [/gemini|imagen|\bveo\b|nano.?banana|google/, "google", "Google"],
      [/\bflux/, "flux", "Flux"],
      [/seedream|seedance|bytedance/, "seedream", entry.kind === "video" ? "Seedance" : "Seedream"],
      [/ideogram/, "ideogram", "Ideogram"],
      [/recraft/, "recraft", "Recraft"],
      [/openai|gpt-image|gpt_image|dall-e|\bsora\b/, "openai", "OpenAI"],
      [/kling/, "kling", "Kling"],
      [/midjourney|\bmj\b/, "midjourney", "Midjourney"],
      [/grok|xai/, "grok", "Grok Imagine"],
      [/qwen/, "qwen", "Qwen"],
      [/\bwan\b|wan_|alibaba/, "wan", "Alibaba"],
      [/minimax|hailuo/, "minimax", "MiniMax"],
      [/luma|\bray\b/, "luma", "Ray"],
      [/runway|gen-?[34]/, "runway", "Runway"],
      [/pixverse/, "pixverse", "Pixverse"],
      [/\bltx/, "ltx", "LTX"],
    ];
    for (const [re, id, name] of families) {
      if (re.test(blob)) {
        return { id, name, icon: BRAND_SVGS[id] || name[0].toUpperCase(), tint: "" };
      }
    }
    const groupBlob = `${entry.group || ""} ${connectionName(entry.provider) || ""}`.toLowerCase();
    for (const [re, id, name] of families) {
      if (re.test(groupBlob)) {
        return { id, name, icon: BRAND_SVGS[id] || name[0].toUpperCase(), tint: "" };
      }
    }
    const fallbackName = entry.tags?.[0] || connectionName(entry.provider) || "Models";
    return {
      id: `prov:${entry.provider}`,
      name: fallbackName,
      icon: BRAND_SVGS[entry.provider] || (fallbackName.trim()[0] || "M").toUpperCase(),
      tint: "",
    };
  }

  function modelLogoMarkup(entry) {
    const thumb = entry?.thumbnail || entry?.logoUrl || entry?.iconUrl || "";
    if (typeof thumb === "string" && (/^https?:\/\//i.test(thumb) || thumb.startsWith("/"))) {
      return `<img class="mp-icon-img" src="${esc(thumb)}" alt="" loading="lazy" />`;
    }
    return modelFamilyInfo(entry).icon;
  }

  function modelMetaLine(entry, { showSource = false } = {}) {
    if (!entry) return "";
    const parts = [];
    const price = pickerPriceInfo(entry);
    if (price.text) parts.push(`✦ ${price.text}`);
    const limits = window.GenParams?.caps ? window.GenParams.caps(entry, entry.kind || ui.kind, { auto: false }) : null;
    const maxImgs = limits ? limits.imagesMax : Number(entry.maxImages ?? 0);
    if ((entry.kind || ui.kind) === "video" && entry.acceptsVideo) parts.push("Video in");
    if (maxImgs > 1) parts.push(`${maxImgs} refs`);
    else if (maxImgs === 1 && (entry.requiresReference || entry.promptOptional)) parts.push("1 ref");
    else if (maxImgs === 0 && entry.source !== "mcp" && !entry.promptOptional && (entry.kind || ui.kind) === "image") parts.push("Text only");
    if (entry.source === "mcp" && entry.tool) {
      const t = String(entry.tool).toLowerCase();
      if (/upscal/.test(t)) parts.push("Upscale");
      else if (/remove.*(background|bg)|bg.*remov/.test(t)) parts.push("Remove BG");
      else if (/vectoriz/.test(t)) parts.push("Vectorize");
      else if (/edit|inpaint|erase/.test(t)) parts.push("Edit");
      else if (/background/.test(t)) parts.push("Background");
      else if (/enhance|restore|clarity/.test(t)) parts.push("Enhance");
    }
    if (showSource) parts.push(entry.source === "mcp" ? (entry.group || connectionName(entry.provider)) : connectionName(entry.provider));
    return parts.join(" · ");
  }

  function openModelPicker() {
    const current = $("#modelSelect").value;
    const entries = catalogFor(ui.kind);
    const ready = entries.filter(isAvailable);
    const locked = entries.filter((e) => !isAvailable(e));
    const favs = favModels();

    const readyProviders = [...new Map(ready.map((e) => [
      e.provider,
      e.provider === "comfyui" ? "ComfyUI" : e.source === "mcp" ? (e.group || connectionName(e.provider)) : connectionName(e.provider),
    ])).entries()];
    let sourceFilter = store.get(`aiCanvasModelSource:${ui.kind}`, "all");
    if (sourceFilter !== "all" && !readyProviders.some(([id]) => id === sourceFilter)) sourceFilter = "all";

    const buildFamilies = (list) => {
      const map = new Map();
      list.forEach((entry) => {
        const fam = modelFamilyInfo(entry);
        if (!map.has(fam.id)) map.set(fam.id, { ...fam, items: [] });
        map.get(fam.id).items.push(entry);
      });
      return [...map.values()].sort((a, b) => {
        const aHas = a.items.some((e) => e.id === current) ? 0 : 1;
        const bHas = b.items.some((e) => e.id === current) ? 0 : 1;
        if (aHas !== bHas) return aHas - bHas;
        return b.items.length - a.items.length || a.name.localeCompare(b.name);
      });
    };

    const renderModelRow = (entry, { showSource = false, lockRow = false } = {}) => {
      const name = prettyModelName(entry);
      const meta = lockRow ? `Add ${connectionName(entry.provider)} key` : modelMetaLine(entry, { showSource });
      const selected = current === entry.id;
      const pinned = favs.has(entry.id);
      const logo = modelLogoMarkup(entry);
      const tip = entry.description || pickerPriceInfo(entry).title || name;
      return `<div class="mp-model-row${selected ? " selected" : ""}${lockRow ? " locked" : ""}" data-row-id="${esc(entry.id)}">
        <button type="button" class="mp-model-btn" data-model="${esc(entry.id)}" title="${esc(tip)}">
          <span class="mp-icon">${logo}</span>
          <span class="mp-model-text">
            <strong>${esc(name)}</strong>
            ${meta ? `<small class="mp-meta">${esc(meta)}</small>` : ""}
          </span>
          ${selected ? '<span class="mp-check" aria-hidden="true">✓</span>' : ""}
        </button>
        ${lockRow ? '<span class="mp-lock" aria-hidden="true">🔒</span>' : `<button type="button" class="mp-pin${pinned ? " pinned" : ""}" data-pin-model="${esc(entry.id)}" title="${pinned ? "Unpin" : "Pin"}" aria-label="${pinned ? "Unpin" : "Pin"}">${pinned ? "★" : "☆"}</button>`}
      </div>`;
    };

    const quickEntries = [
      ...ready.filter((e) => favs.has(e.id)),
      ...recentModels(ui.kind).map((id) => ready.find((e) => e.id === id)).filter((e) => e && !favs.has(e.id)),
    ].slice(0, 3);

    const sourceTabsHtml = readyProviders.length > 1
      ? `<div class="mp-sources">${[`<button type="button" class="${sourceFilter === "all" ? "on" : ""}" data-source-tab="all">All</button>`,
          ...readyProviders.map(([id, name]) => `<button type="button" class="${sourceFilter === id ? "on" : ""}" data-source-tab="${esc(id)}">${esc(name)}</button>`)].join("")}</div>`
      : "";

    const html = `<div class="mp-shell">
      <div class="mp-card">
        <div class="mp-search-wrap">
          <svg class="mp-search-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/></svg>
          <input class="mp-search" type="search" placeholder="Search ${KIND_LABEL[ui.kind]} models…" aria-label="Search models" />
          <button type="button" class="mp-refresh" data-refresh-models title="Refresh live models">↻</button>
        </div>
        ${sourceTabsHtml}
        <div class="mp-list" id="mpList"></div>
        <div class="mp-foot">
          <button type="button" data-make-default>Set default</button>
          ${locked.length ? `<button type="button" data-toggle-locked>🔒 ${locked.length} locked</button>` : ""}
          <button type="button" data-open-settings>Connections →</button>
        </div>
      </div>
      <div class="mp-flyout" id="mpFlyout" hidden></div>
    </div>`;

    openPopover($("#modelButton"), html, { width: 304, onOpen(p) {
      p.classList.add("is-model-picker");
      const search = p.querySelector(".mp-search");
      const listEl = p.querySelector("#mpList");
      const flyout = p.querySelector("#mpFlyout");
      const card = p.querySelector(".mp-card");
      let activeFamilyId = null;
      let showingLocked = false;
      let searchIdx = 0;
      search.focus();
      requestAnimationFrame(() => { if (p.isConnected && !p.hidden) search.focus(); });

      const normSearch = (s) => String(s || "")
        .toLowerCase()
        .replace(/(\d+)p(\d+)/g, "$1.$2")
        .replace(/[_/\-]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();

      const scoreModelMatch = (entry, qNorm, tokens, activeSource) => {
        const pretty = normSearch(prettyModelName(entry));
        const fam = normSearch(modelFamilyInfo(entry).name);
        const prov = normSearch(entry.source === "mcp" ? (entry.group || connectionName(entry.provider)) : connectionName(entry.provider));
        const rawBlob = normSearch([
          pretty, fam, prov, entry.label, entry.model, entry.provider, entry.group, entry.tool,
          entry.description, modelMetaLine(entry), ...(Array.isArray(entry.tags) ? entry.tags : []),
        ].join(" "));
        const dotless = rawBlob.replace(/\./g, "");
        if (!tokens.length || !tokens.every((t) => rawBlob.includes(t) || dotless.includes(t.replace(/\./g, "")))) return null;
        let score = isAvailable(entry) ? 1000 : 0;
        if (activeSource !== "all" && entry.provider === activeSource) score += 200;
        if (pretty === qNorm || fam === qNorm) score += 500;
        else if (pretty.startsWith(qNorm) || fam.startsWith(qNorm)) score += 300;
        else if (pretty.includes(qNorm)) score += 180;
        else if (rawBlob.includes(qNorm)) score += 80;
        return score;
      };

      const bindModelClicks = (scope) => {
        scope.querySelectorAll("[data-pin-model]").forEach((btn) => btn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          toggleFavModel(btn.dataset.pinModel);
          closePopover();
          openModelPicker();
        }));
        scope.querySelectorAll("[data-model]").forEach((btn) => btn.addEventListener("click", () => {
          const id = btn.dataset.model;
          const entry = entries.find((e) => e.id === id);
          closePopover();
          if (entry && !isAvailable(entry)) {
            toast(`${prettyModelName(entry)} needs a ${connectionName(entry.provider)} key`, { action: { label: "Add key", run: () => openSettings("connections") } });
            return;
          }
          setModel(id);
        }));
      };

      const positionFlyout = (rowEl) => {
        if (!flyout || flyout.hidden || !card) return;
        const cardRect = card.getBoundingClientRect();
        const flipLeft = cardRect.right + 12 + 316 > window.innerWidth - 12 && cardRect.left - 12 - 316 >= 12;
        flyout.classList.toggle("flip-left", flipLeft);
        if (!rowEl || window.innerWidth <= 660) {
          flyout.style.top = "";
          return;
        }
        const rowRect = rowEl.getBoundingClientRect();
        const desiredTop = Math.max(0, rowRect.top - cardRect.top);
        const maxTop = Math.max(0, cardRect.height - Math.min(flyout.offsetHeight || 260, cardRect.height));
        flyout.style.top = `${Math.min(desiredTop, maxTop)}px`;
      };

      const showFamilyFlyout = (fam, rowEl) => {
        if (!fam || !fam.items.length) { flyout.hidden = true; activeFamilyId = null; return; }
        activeFamilyId = fam.id;
        listEl.querySelectorAll(".mp-family-row").forEach((r) => r.classList.toggle("active", r.dataset.family === fam.id));
        const multiSource = new Set(fam.items.map((e) => e.provider)).size > 1;
        flyout.innerHTML = `<div class="mp-flyout-scroll">${fam.items.map((e) => renderModelRow(e, { showSource: multiSource })).join("")}</div>`;
        flyout.hidden = false;
        bindModelClicks(flyout);
        requestAnimationFrame(() => positionFlyout(rowEl));
      };

      const renderList = () => {
        const qRaw = search.value.trim();
        const qNorm = normSearch(qRaw);
        const tokens = qNorm.split(" ").filter(Boolean);
        const scopedReady = sourceFilter === "all" ? ready : ready.filter((e) => e.provider === sourceFilter);
        if (qRaw) {
          flyout.hidden = true;
          activeFamilyId = null;
          const ranked = [...ready, ...locked]
            .map((e) => ({ e, s: scoreModelMatch(e, qNorm, tokens, sourceFilter) }))
            .filter((item) => item.s !== null)
            .sort((a, b) => b.s - a.s || prettyModelName(a.e).localeCompare(prettyModelName(b.e)));
          const shown = ranked.slice(0, 60).map((item) => item.e);
          searchIdx = Math.max(0, Math.min(searchIdx, Math.max(0, shown.length - 1)));
          listEl.innerHTML = shown.length
            ? `<div class="mp-sec">${ranked.length} result${ranked.length === 1 ? "" : "s"}</div>`
              + shown.map((e) => renderModelRow(e, { showSource: true, lockRow: !isAvailable(e) })).join("")
            : `<p class="mp-empty">No models match “${esc(qRaw)}”.</p>`;
          listEl.querySelectorAll(".mp-model-row").forEach((row, idx) => row.classList.toggle("kb-active", idx === searchIdx));
          bindModelClicks(listEl);
          return;
        }

        if (showingLocked) {
          flyout.hidden = true;
          activeFamilyId = null;
          listEl.innerHTML = `<div class="mp-sec">Locked · connect key to unlock</div>${locked.map((e) => renderModelRow(e, { showSource: true, lockRow: true })).join("")}`;
          bindModelClicks(listEl);
          return;
        }

        const families = buildFamilies(scopedReady);
        if (!families.length) {
          flyout.hidden = true;
          listEl.innerHTML = `<p class="mp-empty">No ${KIND_LABEL[ui.kind]} models connected yet.</p>`;
          return;
        }

        const quickHtml = quickEntries.length && sourceFilter === "all"
          ? `<div class="mp-sec">Quick pick</div>${quickEntries.map((e) => renderModelRow(e)).join("")}`
          : "";
        const famHtml = families.map((fam) => {
          const single = fam.items.length === 1;
          const hasSel = fam.items.some((e) => e.id === current);
          if (single) {
            return renderModelRow(fam.items[0]);
          }
          return `<button type="button" class="mp-family-row${activeFamilyId === fam.id || hasSel ? " active" : ""}" data-family="${esc(fam.id)}">
            <span class="mp-icon">${fam.icon}</span>
            <span class="mp-family-name">${esc(fam.name)}</span>
            <span class="mp-family-right"><span class="mp-family-count">${fam.items.length}</span><span class="mp-chev" aria-hidden="true">›</span></span>
          </button>`;
        }).join("");

        listEl.innerHTML = `${quickHtml}<div class="mp-sec">All ${KIND_LABEL[ui.kind]} models</div>${famHtml}`;
        bindModelClicks(listEl);

        const famById = new Map(families.map((f) => [f.id, f]));
        listEl.querySelectorAll(".mp-family-row").forEach((row) => {
          const fam = famById.get(row.dataset.family);
          row.addEventListener("mouseenter", () => showFamilyFlyout(fam, row));
          row.addEventListener("click", () => {
            if (activeFamilyId === fam.id && !flyout.hidden) { flyout.hidden = true; activeFamilyId = null; row.classList.remove("active"); }
            else showFamilyFlyout(fam, row);
          });
        });

        const selectedFam = families.find((f) => f.items.length > 1 && f.items.some((e) => e.id === current));
        if (selectedFam) {
          const row = listEl.querySelector(`.mp-family-row[data-family="${CSS.escape(selectedFam.id)}"]`);
          showFamilyFlyout(selectedFam, row);
        } else {
          flyout.hidden = true;
        }
      };

      p.querySelectorAll("[data-source-tab]").forEach((tab) => tab.addEventListener("click", () => {
        showingLocked = false;
        sourceFilter = tab.dataset.sourceTab;
        store.set(`aiCanvasModelSource:${ui.kind}`, sourceFilter);
        p.querySelectorAll("[data-source-tab]").forEach((t) => t.classList.toggle("on", t.dataset.sourceTab === sourceFilter));
        renderList();
      }));
      p.querySelector("[data-toggle-locked]")?.addEventListener("click", (ev) => {
        showingLocked = !showingLocked;
        ev.currentTarget.classList.toggle("on", showingLocked);
        renderList();
      });
      const onSearchUpdate = () => { searchIdx = 0; renderList(); };
      search.addEventListener("input", onSearchUpdate);
      search.addEventListener("search", onSearchUpdate);
      search.addEventListener("keydown", (ev) => {
        if (ev.ctrlKey || ev.metaKey) return;
        const hasQuery = Boolean(search.value.trim());
        const rows = [...listEl.querySelectorAll(".mp-model-row")];
        if (ev.key === "Escape") {
          if (search.value) {
            ev.preventDefault();
            ev.stopPropagation();
            search.value = "";
            searchIdx = 0;
            renderList();
          }
          return;
        }
        ev.stopPropagation();
        if (!hasQuery || !rows.length) return;
        if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
          ev.preventDefault();
          const step = ev.key === "ArrowDown" ? 1 : -1;
          searchIdx = (searchIdx + step + rows.length) % rows.length;
          rows.forEach((row, idx) => row.classList.toggle("kb-active", idx === searchIdx));
          rows[searchIdx]?.scrollIntoView({ block: "nearest" });
        } else if (ev.key === "Enter") {
          ev.preventDefault();
          const btn = rows[searchIdx]?.querySelector(".mp-model-btn") || rows[0]?.querySelector(".mp-model-btn");
          btn?.click();
        }
      });
      p.querySelector("[data-refresh-models]")?.addEventListener("click", async (ev) => {
        const btn = ev.currentTarget;
        btn.disabled = true; btn.classList.add("spinning");
        await refreshHubCatalog();
        closePopover();
        openModelPicker();
        toast("Models refreshed", { tone: "success", timeout: 1800 });
      });
      p.querySelector("[data-open-settings]").addEventListener("click", () => openSettings("connections"));
      p.querySelector("[data-make-default]").addEventListener("click", () => {
        closePopover();
        setModel($("#modelSelect").value, { remember: true });
        renderDefaults();
        toast(`Default ${KIND_LABEL[ui.kind]} model saved`, { tone: "success", timeout: 2000 });
      });
      renderList();
    } });
  }
  // ------------------------------------------------------------------ generation settings (shared GenParams)
  // Values persist per model (aiCanvasGen:<id>); Auto keeps its own per kind. `modeSet` records an explicit mode choice;
  // otherwise video follows the references (none: Text, some: First frame).
  const imageSourceCount = (sources) => (sources || []).filter((source) => !source.isVideo).length;
  // Default video mode follows the images attached: 1 → first frame, 2 → first + last, more → references.
  function autoVideoMode(modes, images) {
    const has = (m) => modes.includes(m);
    if (images >= 3 && has("refs")) return "refs";
    if (images === 2 && has("firstlast")) return "firstlast";
    if (images >= 2 && has("refs")) return "refs";
    if (images > 0 && has("first")) return "first";
    return has("text") ? "text" : modes[0] || "text";
  }
  function genCtx(sources = ui.genSources || [], over = {}) {
    const GP = window.GenParams;
    const kind = over.kind || ui.kind;
    if (!GP || kind === "3d") return null;
    const chosen = "chosen" in over ? over.chosen : kind === ui.kind ? selectedEntry() : null;
    const images = imageSourceCount(sources);
    const entry = chosen || over.entry || null;
    const opts = { auto: false };
    const key = `aiCanvasGen:${entry ? entry.id : `none:${kind}`}`;
    let saved = store.get(key, null);
    if (!saved || typeof saved !== "object") saved = { aspect: kind === "image" ? store.get("aiCanvasAspect", "") : undefined, count: kind === "image" ? ui.count : 1 };
    const caps = GP.caps(entry, kind, opts);
    const mode = kind === "video"
      ? (saved.modeSet && caps.modes.includes(saved.mode) ? saved.mode : autoVideoMode(caps.modes, images))
      : "";
    const values = GP.normalize(entry, { ...saved, mode }, kind, opts);
    return { kind, entry, chosen, opts, key, caps, values, saved, images };
  }
  function genSave(ctx, values, changedKey) {
    store.set(ctx.key, { ...values, modeSet: ctx.saved.modeSet || changedKey === "mode" });
    refreshGen();
  }
  function genOptionsFor(ctx) {
    const GP = window.GenParams;
    return GP.toOptions(ctx.entry, ctx.values, ctx.values.mode, ctx.kind, ctx.opts);
  }
  function openAspectPicker() {
    const ctx = genCtx();
    if (!ctx) return;
    const html = `<div class="pop-head"><strong>Settings</strong><small>${esc(ctx.chosen ? (prettyModelName(ctx.chosen) || ctx.chosen.label) : "No model selected")}</small></div><div class="gen-pop"></div>`;
    openPopover($("#aspectButton"), html, { width: 372, onOpen(pop) {
      const box = pop.querySelector(".gen-pop");
      const handle = window.GenParams.render(box, ctx.entry, ctx.values, (values, key) => {
        Object.assign(ctx.values, values);
        ctx.saved = { ...ctx.saved, modeSet: ctx.saved.modeSet || key === "mode" };
        genSave(ctx, values, key);
      }, { kind: ctx.kind, ...ctx.opts });
      void handle;
    } });
  }
  function openStylePicker() {
    const current = $("#styleSelect").value;
    const html = `<div class="pop-head"><strong>Style</strong><small>Added to your prompt when you generate.</small></div><div class="pop-scroll"><div class="pop-styles">${STYLES.map(([id, label, , swatch]) =>
      `<button type="button" class="pop-style${current === id ? " selected" : ""}" data-style="${id}" style="background:${swatch}"><span>${esc(label)}</span></button>`).join("")}</div></div>`;
    openPopover($("#styleButton"), html, { width: 360, onOpen(pop) {
      pop.querySelectorAll("[data-style]").forEach((b) => b.addEventListener("click", () => { $("#styleSelect").value = b.dataset.style; store.set("aiCanvasStyle", b.dataset.style); renderPills(); closePopover(); }));
    } });
  }
  function renderPills() { refreshGen(); }
  // Pill label, hidden legacy controls (#aspectSelect, count pill) and the live cost, from the current model + kind.
  let costTimer = 0, costSeq = 0, costSig = "";
  function refreshGen() {
    const button = $("#aspectButton");
    if (!button || !A) return;
    const ctx = genCtx();
    button.hidden = !ctx;
    $("#dockCost").hidden = !ctx;
    if (!ctx) { costSig = ""; return; }
    const GP = window.GenParams;
    $("#aspectButtonLabel").textContent = GP.summary(ctx.entry, ctx.values, ctx.kind, ctx.opts) || "Auto";
    const select = $("#aspectSelect");
    if (select.value !== ctx.values.aspect) select.value = ctx.values.aspect;
    ui.count = ctx.values.count;
    $("#countButton").textContent = `×${ui.count}`;
    const shape = quoteShape(ctx.values.mode, ctx.kind, ctx.images);
    const videoCount = ctx.kind === "video" ? (ui.genSources || []).filter((source) => source.isVideo).length : 0;
    const sig = JSON.stringify([ctx.entry?.id || "", ctx.kind, genOptionsFor(ctx), ctx.values.count, shape, videoCount]);
    if (sig === costSig) return;
    costSig = sig;
    ui.quote = null;
    const chip = $("#dockCost");
    chip.textContent = "";
    chip.classList.remove("warn");
    chip.title = "";
    clearTimeout(costTimer);
    const run = ++costSeq;
    costTimer = setTimeout(async () => {
      const result = await quote(ctx.entry, ctx.values, ctx.values.mode, { kind: ctx.kind, auto: ctx.opts.auto, ...shape, videoCount, count: ctx.values.count }).catch(() => null);
      if (run !== costSeq || !result) return;
      chip.textContent = result.label || "";
      chip.classList.toggle("warn", result.enough === false);
      chip.title = result.enough === false ? "Not enough VidLab balance" : "Estimated cost of one Generate";
      ui.quote = { sig, price: result.price || 0 };
    }, 300);
  }
  const frameRoles = (sources, mode) => {
    const images = sources.filter((source) => !source.isVideo);
    const roles = new Map();
    if (mode === "first") images.forEach((source, i) => roles.set(source, i === 0 ? "Start" : "Unused"));
    else if (mode === "firstlast") images.forEach((source, i) => roles.set(source, i > 1 ? "Unused" : (i === 0) !== Boolean(ui.frameSwap) ? "Start" : "End"));
    else if (mode === "refs") sources.forEach((source) => roles.set(source, "Ref"));
    else if (mode === "text") sources.forEach((source) => roles.set(source, "Unused"));
    return roles;
  }

  // ------------------------------------------------------------------ references
  const imageAssets = () => A.state.assets.filter((asset) => asset.type === "image");
  const selectedImageAssets = () => A.getSelectedAssets().filter((asset) => asset.type === "image" || asset.type === "video");
  const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
  const cropKey = (asset, annotation) => `${asset.id}:${annotation.id}:${round3(annotation.x)},${round3(annotation.y)},${round3(annotation.width)},${round3(annotation.height)}`;
  const cropThumbCache = new Map();
  const cropThumbPending = new Set();

  function cropPreviewUrl(asset, annotation) {
    if (!asset || !annotation || !A?.cropAnnotation) return asset?.src || "";
    const key = cropKey(asset, annotation);
    if (cropThumbCache.has(key)) return cropThumbCache.get(key);
    if (!cropThumbPending.has(key)) {
      cropThumbPending.add(key);
      A.cropAnnotation(asset, annotation)
        .then((dataUrl) => compactImage(dataUrl, 180))
        .then((thumb) => {
          if (cropThumbCache.size >= 120) {
            const oldest = cropThumbCache.keys().next().value;
            if (oldest !== undefined) cropThumbCache.delete(oldest);
          }
          cropThumbCache.set(key, thumb);
          refsSignature = null;
          chatAttSignature = "";
          updateComposer();
        })
        .catch(() => { /* keep fallback preview if crop fails */ })
        .finally(() => cropThumbPending.delete(key));
    }
    return asset.src;
  }

  function sourcePreviewSrc(source) {
    if (source?.annotation && source?.asset) return cropPreviewUrl(source.asset, source.annotation);
    return source?.src || "";
  }

  // If an image has any annotations drawn on it, never send the full image — send ONLY its annotated crops.
  function expandAssetItems(assets, explicitAnnotations = []) {
    const items = [];
    const seen = new Set();
    const explicitAssetIds = new Set();
    for (const entry of explicitAnnotations) {
      if (!entry?.asset || !entry?.annotation) continue;
      const key = `${entry.asset.id}:${entry.annotation.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      explicitAssetIds.add(entry.asset.id);
      items.push({ asset: entry.asset, annotation: entry.annotation });
    }
    for (const asset of assets) {
      if (!asset) continue;
      if (asset.type === "video") {
        const key = `${asset.id}:video`;
        if (!seen.has(key)) { seen.add(key); items.push({ asset }); }
        continue;
      }
      if (asset.type !== "image") continue;
      const annotations = asset.annotations || [];
      if (annotations.length) {
        if (explicitAssetIds.has(asset.id)) continue;
        const noted = annotations.filter((a) => a.rawInstruction?.trim());
        const chosen = noted.length ? noted : annotations;
        for (const annotation of chosen) {
          const key = `${asset.id}:${annotation.id}`;
          if (!seen.has(key)) { seen.add(key); items.push({ asset, annotation }); }
        }
      } else {
        const key = `${asset.id}:full`;
        if (!seen.has(key)) { seen.add(key); items.push({ asset }); }
      }
    }
    return items;
  }

  const refItemKey = (item) => `${item.asset.id}:${item.annotation ? item.annotation.id : item.asset.type === "video" ? "video" : "full"}`;

  function pruneManualRefs(list = []) {
    const assets = [];
    const annotations = [];
    const kept = [];
    for (const ref of list) {
      const asset = A.findAsset(ref.assetId);
      if (!asset || (asset.type !== "image" && asset.type !== "video")) continue;
      if (ref.annotationId) {
        const annotation = (asset.annotations || []).find((a) => a.id === ref.annotationId);
        if (!annotation) continue;
        annotations.push({ asset, annotation });
      } else {
        assets.push(asset);
      }
      kept.push(ref);
    }
    return { assets, annotations, kept };
  }

  // Bottom prompt bar references come ONLY from items manually dragged into the bar.
  function referencePlan() {
    const { assets, annotations, kept } = pruneManualRefs(ui.manualRefs);
    ui.manualRefs = kept;
    const expanded = expandAssetItems(assets, annotations);
    const items = expanded.filter((item) => !ui.excludedRefKeys.has(refItemKey(item)));
    return { source: items.length ? "attached" : "none", items };
  }

  // One remove / undo / clear path for the prompt bar and the chat composer. Both rows use buildRefChip.
  const inNodesView = () => document.body.classList.contains("view-nodes");
  const nodeSelectedAssetIds = () => (inNodesView() ? (window.AICanvasNodes?.selectedAssetIds?.() || []) : []);
  const refSnap = (bucket) => (bucket === "chat"
    ? { manual: ui.chatManualRefs.map((ref) => ({ ...ref })), excluded: [...ui.chatNodeExcluded] }
    : { manual: ui.manualRefs.map((ref) => ({ ...ref })), excluded: [...ui.excludedRefKeys] });
  function refRestore(bucket, snap) {
    if (bucket === "chat") { ui.chatManualRefs = snap.manual.map((ref) => ({ ...ref })); ui.chatNodeExcluded = new Set(snap.excluded); }
    else { ui.manualRefs = snap.manual.map((ref) => ({ ...ref })); ui.excludedRefKeys = new Set(snap.excluded); }
    refsAfterChange(bucket);
  }
  function refsAfterChange(bucket) {
    refsSignature = null;
    chatAttSignature = "";
    if (bucket === "chat") renderChatAttachments(true);
    else updateComposer();
  }
  // One toast per key: repeats update its text ("2 references removed") instead of stacking.
  // The batch resets when the toast closes; the first action (Undo) stays, so it restores everything.
  const toastBatches = new Map();
  function toastCoalesced(key, titleFor, opts = {}) {
    const batch = toastBatches.get(key);
    if (batch) {
      batch.count += 1;
      batch.handle.update({ ...batch.opts, title: titleFor(batch.count) });
      return batch.handle;
    }
    const next = { count: 1, opts: { ...opts, onClose: () => toastBatches.delete(key) } };
    next.handle = toast(titleFor(1), next.opts);
    toastBatches.set(key, next);
    return next.handle;
  }
  // Removing a chip is silent; Ctrl+Z (in the prompt bar, chat input or chip row) restores the last removal.
  const refUndoStack = [];
  function offerRefUndo(bucket, snap) {
    refUndoStack.push({ bucket, snap });
    if (refUndoStack.length > 30) refUndoStack.shift();
  }
  document.addEventListener("keydown", (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.key.toLowerCase() !== "z" || !refUndoStack.length) return;
    const target = event.target;
    const inBar = target?.closest?.("#objectiveInput, #chatInput, #dockRefs, #chatAttachments") || target === A?.els?.objectiveInput;
    if (!inBar) return;
    const last = refUndoStack[refUndoStack.length - 1];
    if (last.bucket === "chat" ? !target.closest("#chatInput, #chatAttachments") : !target.closest("#objectiveInput, #dockRefs") && target !== A?.els?.objectiveInput) return;
    event.preventDefault();
    event.stopPropagation();
    refUndoStack.pop();
    refRestore(last.bucket, last.snap);
  }, true);
  function collapseThen(el, done) {
    if (!el || !el.isConnected || el.classList.contains("ref-leaving")) { if (!el?.classList.contains("ref-leaving")) done(); return; }
    el.style.width = `${el.offsetWidth}px`;
    void el.offsetWidth;
    el.classList.add("ref-leaving");
    setTimeout(done, 140);
  }
  function removeReferenceSource(source, bucket = "dock", { undo = true } = {}) {
    if (!source?.asset || !A) return;
    const snap = refSnap(bucket);
    const itemKey = refItemKey(source);
    const isChat = bucket === "chat";
    const list = isChat ? ui.chatManualRefs : ui.manualRefs;
    const nextList = [];
    for (const ref of list) {
      if (ref.assetId !== source.asset.id) {
        nextList.push(ref);
        continue;
      }
      if (source.annotation && !ref.annotationId) {
        const siblings = expandAssetItems([source.asset], [])
          .filter((item) => item.annotation && item.annotation.id !== source.annotation.id);
        siblings.forEach((item) => nextList.push({ assetId: source.asset.id, annotationId: item.annotation.id }));
        continue;
      }
      if (source.annotation && ref.annotationId && ref.annotationId !== source.annotation.id) {
        nextList.push(ref);
      }
    }
    if (isChat) {
      ui.chatManualRefs = nextList;
      if (inNodesView() && nodeSelectedAssetIds().includes(source.asset.id)) ui.chatNodeExcluded.add(source.asset.id);
    } else {
      ui.manualRefs = nextList;
      ui.excludedRefKeys.delete(itemKey);
    }
    refsAfterChange(bucket);
    if (undo) offerRefUndo(bucket, snap, "Reference removed");
  }
  function clearReferences(bucket) {
    const snap = refSnap(bucket);
    if (bucket === "chat") {
      ui.chatManualRefs = [];
      nodeSelectedAssetIds().forEach((id) => ui.chatNodeExcluded.add(id));
    } else {
      ui.manualRefs = [];
      ui.excludedRefKeys.clear();
    }
    refsAfterChange(bucket);
    offerRefUndo(bucket, snap, "References cleared");
  }
  const clearAllReferences = () => clearReferences("dock");
  function removeLastReference(bucket) {
    const sources = (bucket === "chat" ? chatSources() : ui.genSources || []).filter((source) => source.asset);
    const last = sources[sources.length - 1];
    if (!last) return false;
    const host = $(bucket === "chat" ? "#chatAttachments" : "#dockRefs");
    const el = [...(host?.querySelectorAll(".ref-chip") || [])].find((chip) => chip.dataset.refKey === last.key);
    collapseThen(el, () => removeReferenceSource(last, bucket));
    return true;
  }
  function refClearButton(bucket) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "ref-clear";
    button.textContent = "Clear";
    button.title = "Remove all references";
    button.addEventListener("click", (event) => { event.stopPropagation(); clearReferences(bucket); });
    return button;
  }
  // The single reference chip. variant "square" = prompt bar thumbnail, "pill" = chat composer.
  function buildRefChip(source, { bucket = "dock", index = 0, variant = "square" } = {}) {
    const square = variant === "square";
    const { asset, annotation } = source;
    const label = source.refName || source.name || "reference";
    const chip = document.createElement("div");
    chip.className = `ref-chip ${square ? "dock-ref" : "chat-att-ref"}`;
    chip.tabIndex = 0;
    chip.setAttribute("role", "group");
    chip.dataset.refIndex = String(index);
    chip.dataset.refKey = source.key || "";
    if (asset && ui.refEnter[bucket]?.has(asset.id)) chip.classList.add("ref-enter");
    const preview = sourcePreviewSrc(source);
    const media = source.isVideo
      ? `<video src="${esc(source.src)}#t=0.5" muted playsinline preload="metadata"></video>`
      : typeof preview === "string" && (!preview.startsWith("data:") || preview.length <= 40000)
        ? `<img alt="" src="${esc(preview)}" />`
        : `<span class="ref-glyph">◇</span>`;
    const x = `<button type="button" class="ref-x" aria-label="Remove ${esc(label)}" title="Remove from references">×</button>`;
    if (square) {
      const badge = source.isVideo ? `V${(source.refName || "").replace(/\D+/g, "") || "1"}` : (source.refName || "").replace(/\D+/g, "") || "1";
      chip.title = source.isVideo
        ? `${source.refName} · ${asset?.name || source.name}. ${ui.kind === "video" ? "Sent to video models that take a video" : "Seen as a contact sheet of its frames"}. Click to show it`
        : `${source.refName} · ${annotation ? `${asset?.name || source.name} (cropped region ${annotation.letter})` : (asset?.name || source.name)}. Click to show it`;
      chip.innerHTML = `<span class="ref-thumb">${media}</span><span class="dock-ref-num">${esc(badge)}</span>${source.isVideo ? '<span class="dock-ref-video">🎞</span>' : ""}${x}`;
    } else {
      chip.title = `${source.refName}: ${source.note}`;
      chip.innerHTML = `<span class="chat-att-thumb-wrap">${media}</span>${source.refName ? `<span class="chat-att-badge">${esc(source.refName)}</span>` : ""}<span class="chat-att-name">${esc(source.name)}</span>${x}`;
    }
    const open = () => { if (asset && !inNodesView()) A.focusCanvasAsset(asset); };
    const remove = () => collapseThen(chip, () => removeReferenceSource(source, bucket));
    chip.addEventListener("click", open);
    chip.addEventListener("keydown", (event) => {
      if (event.target !== chip) return;
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); open(); }
      else if (event.key === "Backspace" || event.key === "Delete") { event.preventDefault(); remove(); }
    });
    chip.querySelector(".ref-x").addEventListener("click", (event) => { event.stopPropagation(); remove(); });
    return chip;
  }

  function attachRefAssets(assetIds = [], target = "dock") {
    if (!A) return 0;
    const toChat = target === "chatTab" || target === "chat";
    const bucket = toChat ? "chat" : "dock";
    const list = toChat ? ui.chatManualRefs : ui.manualRefs;
    let added = 0;
    for (const id of assetIds) {
      const asset = A.findAsset(id);
      if (!asset || (asset.type !== "image" && asset.type !== "video")) continue;
      if (toChat) ui.chatNodeExcluded.delete(asset.id);
      else {
        for (const key of [...ui.excludedRefKeys]) {
          if (key.startsWith(`${asset.id}:`)) ui.excludedRefKeys.delete(key);
        }
      }
      if (!list.some((ref) => ref.assetId === asset.id && !ref.annotationId)) {
        list.push({ assetId: asset.id });
        ui.refEnter[bucket].add(asset.id);
        added += 1;
      }
    }
    refsAfterChange(bucket);
    return added;
  }

  // Drag-to-reference affordance shared by the canvas, the node graph and OS files.
  // begin() arms every valid target, move() returns the target under the pointer, end() returns the drop target.
  const RefDrag = (() => {
    let on = false, active = null, ghost = null, cancelled = false, count = 0, watchdog = null;
    const visible = (el) => { if (!el || el.hidden) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const targets = () => {
      const list = [];
      const dock = $("#dock");
      if (!inNodesView() && visible(dock)) list.push(dock);
      const chat = $("#chatTab");
      if (A && !A.els.shell.classList.contains("panel-collapsed") && visible(chat)) list.push(chat);
      return list;
    };
    const hit = (x, y) => targets().find((el) => { const r = el.getBoundingClientRect(); return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; }) || null;
    function paint() {
      targets().forEach((el) => {
        el.classList.add("ref-drop-armed");
        el.classList.toggle("ref-drop-active", el === active);
        el.dataset.refLabel = el === active ? `Drop to add · ${count}` : "Add as reference";
      });
    }
    function clearTargets() {
      document.querySelectorAll(".ref-drop-armed, .ref-drop-active").forEach((el) => { el.classList.remove("ref-drop-armed", "ref-drop-active"); delete el.dataset.refLabel; });
    }
    function buildGhost(ids) {
      const thumbs = ids.slice(0, 3).map((id, i) => {
        const asset = A?.findAsset(id);
        const media = asset?.type === "video" ? `<video src="${esc(asset.src)}#t=0.5" muted preload="metadata"></video>` : asset?.src ? `<img alt="" src="${esc(asset.src)}" />` : "";
        return `<span class="ref-ghost-thumb" style="left:${i * 6}px;top:${i * 6}px;z-index:${3 - i}">${media}</span>`;
      }).join("");
      ghost = document.createElement("div");
      ghost.className = "ref-ghost";
      ghost.hidden = true;
      ghost.innerHTML = `${thumbs}${count > 1 ? `<span class="ref-ghost-count">${count}</span>` : ""}`;
      document.body.append(ghost);
    }
    function onKey(event) { if (event.key === "Escape" && on) { cancelled = true; active = null; paint(); if (ghost) ghost.hidden = true; } }
    function begin({ assetIds = [], count: n = 0, files = false } = {}) {
      if (on) end();
      on = true; cancelled = false; active = null;
      count = n || assetIds.length || 1;
      if (!files && assetIds.length) buildGhost(assetIds);
      paint();
      window.addEventListener("keydown", onKey, true);
    }
    function move(x, y) {
      if (!on || cancelled) return null;
      const next = hit(x, y);
      if (next !== active) { active = next; paint(); }
      if (ghost) {
        ghost.hidden = !active;
        ghost.style.transform = `translate(${x + 14}px, ${y + 14}px)`;
      }
      clearTimeout(watchdog);
      return active;
    }
    function end() {
      const result = on && !cancelled ? active : null;
      on = false; active = null; cancelled = false;
      clearTimeout(watchdog);
      window.removeEventListener("keydown", onKey, true);
      ghost?.remove(); ghost = null;
      clearTargets();
      return result;
    }
    return { begin, move, end, hit, isOn: () => on, isCancelled: () => cancelled, setWatchdog(fn, ms) { clearTimeout(watchdog); watchdog = setTimeout(fn, ms); } };
  })();
  window.AICanvasRefDrag = RefDrag;

  async function handleRefFileDrop(files, target = "dock") {
    if (!A?.importFileAsset || !files?.length) return;
    const mediaFiles = [...files].filter((file) =>
      file.type.startsWith("image/") || file.type.startsWith("video/")
      || /\.(png|jpe?g|webp|gif|bmp|avif|mp4|webm|mov|m4v|mkv)$/i.test(file.name || ""));
    if (!mediaFiles.length) return;
    const importedIds = [];
    for (const file of mediaFiles) {
      try {
        const asset = await A.importFileAsset(file);
        if (asset?.id) importedIds.push(asset.id);
      } catch (error) {
        toast("Couldn't add file", { tone: "error", body: humanError(error.message) });
      }
    }
    if (importedIds.length) attachRefAssets(importedIds, target);
  }
  // load/error events, not image.decode(): decode() can stall forever while the tab is in the background.
  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.crossOrigin = "anonymous";
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("A reference image couldn't be read."));
      image.src = src;
    });
  }
  async function compactImage(src, maxSide = 2048) {
    const image = await loadImage(src);
    const ratio = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
    canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.9);
  }
  async function buildReferences(items, limit = 16) {
    const references = [];
    for (const { asset, annotation } of items.slice(0, limit)) {
      const source = annotation ? await A.cropAnnotation(asset, annotation) : asset.src;
      references.push({ name: annotation ? `${asset.name} · ${annotation.letter}` : asset.name, imageDataUrl: await compactImage(source) });
    }
    return references;
  }

  // ------------------------------------------------------------------ dock
  function setKind(kind) {
    ui.kind = kind;
    store.set("aiCanvasKind", kind);
    $$(".kind-switch [data-kind]").forEach((button) => {
      const active = button.dataset.kind === kind;
      button.classList.toggle("active", active);
      button.setAttribute("aria-checked", String(active));
    });
    const meta = KIND_OPTIONS.find(([id]) => id === kind) || KIND_OPTIONS[0];
    if ($("#kindGlyph")) $("#kindGlyph").innerHTML = meta[4];
    if ($("#kindButtonLabel")) $("#kindButtonLabel").textContent = KIND_SHORT[kind] || "Image";
    A.els.objectiveInput.placeholder = { image: "Describe the image you want to create…", video: "Describe the shot: subject, motion, camera…", "3d": "Select an image on the canvas, then generate a 3D model…" }[kind];
    closePopover();
    renderModelButton();
  }
  function openKindPicker() {
    const current = ui.kind;
    const html = `<div class="pop-head"><strong>Output format</strong><small>Choose what Generate creates.</small></div>
      <div class="pop-scroll">${KIND_OPTIONS.map(([id, title, hint, key, icon]) => `
        <button type="button" class="pop-item${id === current ? " selected" : ""}" data-kind-pick="${id}">
          <span class="pop-item-avatar kind-opt-icon">${icon}</span>
          <span class="pop-item-main"><strong>${esc(title)}</strong><small>${esc(hint)}</small></span>
          <kbd>${key}</kbd>
        </button>`).join("")}
      </div>`;
    openPopover($("#kindButton"), html, { width: 260, onOpen(pop) {
      pop.querySelectorAll("[data-kind-pick]").forEach((btn) => btn.addEventListener("click", () => {
        setKind(btn.dataset.kindPick);
        closePopover();
      }));
    } });
  }
  function modelRefLimits(entry = null, kind = ui.kind) {
    const resolved = entry || selectedEntry() || null;
    if (window.GenParams?.caps) {
      const caps = window.GenParams.caps(resolved, kind, { auto: false });
      return {
        entry: resolved,
        imagesMax: Math.max(0, Number(caps.imagesMax ?? (kind === "3d" ? 1 : 16))),
        videosMax: Math.max(0, Number(caps.videosMax ?? 0)),
        requiresImage: Boolean(caps.requiresImage),
        requiresVideo: Boolean(caps.requiresVideo),
        summary: resolved && window.GenParams.constraintSummary ? window.GenParams.constraintSummary(resolved, kind, { auto: false }) : "",
      };
    }
    return { entry: resolved, imagesMax: kind === "3d" ? 1 : 16, videosMax: kind === "video" ? 3 : 0, requiresImage: false, requiresVideo: false, summary: "" };
  }
  let refsSignature = null;
  function renderDockRefs(sources) {
    const limits = modelRefLimits(null, ui.kind);
    const gctx = ui.kind === "video" ? genCtx(sources) : null;
    const roles = gctx && gctx.caps.modes.length > 1 ? frameRoles(sources, gctx.values.mode) : new Map();
    if (ui.kind === "video") {
      let vidSeen = 0;
      sources.forEach((source) => {
        if (source.isVideo) {
          vidSeen += 1;
          if (limits.videosMax === 0 || vidSeen > limits.videosMax) roles.set(source, "Unused");
        }
      });
    } else {
      let imgSeen = 0;
      sources.forEach((source) => {
        if (source.isVideo) {
          roles.set(source, "Unused");
        } else {
          imgSeen += 1;
          if (imgSeen > limits.imagesMax) roles.set(source, "Unused");
        }
      });
    }
    const signature = `${limits.imagesMax}:${limits.videosMax}:` + sources.map((s) => `${s.refName}:${s.key}:${cropThumbCache.has(s.annotation ? cropKey(s.asset, s.annotation) : "") ? "c" : "r"}:${roles.get(s) || ""}`).join(",");
    if (signature === refsSignature) return;
    // a new set of references starts in the natural order (Start, then End)
    const refKeys = sources.map((s) => s.key).join(",");
    if (refKeys !== ui.frameSwapKeys) { ui.frameSwapKeys = refKeys; ui.frameSwap = false; }
    refsSignature = signature;
    const host = $("#dockRefs");
    host.innerHTML = "";
    sources.slice(0, 4).forEach((source, index) => {
      const chip = buildRefChip(source, { bucket: "dock", index, variant: "square" });
      const role = roles.get(source);
      if (role) {
        const swappable = gctx?.values?.mode === "firstlast" && (role === "Start" || role === "End");
        const tag = document.createElement(swappable ? "button" : "span");
        tag.className = `dock-ref-role role-${role.toLowerCase()}`;
        tag.textContent = role;
        if (swappable) {
          tag.type = "button";
          tag.title = `${role} frame. Click to swap Start and End`;
          tag.addEventListener("click", (event) => { event.stopPropagation(); ui.frameSwap = !ui.frameSwap; refsSignature = null; updateComposer(); });
        } else {
          const mLabel = limits.entry?.label || "This model";
          tag.title = role === "Unused"
            ? (source.isVideo ? `Not sent · ${mLabel} doesn't accept video input` : limits.imagesMax === 0 ? `Not sent · ${mLabel} is text-only` : `Not sent · ${mLabel} accepts up to ${limits.imagesMax} reference${limits.imagesMax === 1 ? "" : "s"}`)
            : role === "Start" ? "Start frame" : "Reference";
        }
        chip.append(tag);
      }
      host.append(chip);
    });
    if (sources.length > 4) {
      const more = document.createElement("span");
      more.className = "dock-ref dock-ref-more";
      more.textContent = `+${sources.length - 4}`;
      more.title = `${sources.length} active references`;
      host.append(more);
    }
    if (sources.length >= 3) host.append(refClearButton("dock"));
    ui.refEnter.dock.clear();
  }
  // While the bar holds a chat prompt, its chips show that prompt's handles (@image3 stays @image3);
  // chips added later get the next free numbers.
  function boxAIHandles(sources, parent) {
    const box = ui.boxAI;
    if (parent || !box?.sources?.length || box.text !== A.els.objectiveInput.value.trim()) return sources;
    const idOf = (x) => `${x.asset?.id}:${x.annotation?.id || ""}`;
    const cited = new Map(box.sources.map((x) => [idOf(x), x]));
    const extra = assignThreadHandles(sources.filter((x) => x.asset && !cited.has(idOf(x))), box.sources.map((x) => ({ refName: x.refName, isVideo: x.isVideo, assetId: x.asset.id, annotationId: x.annotation?.id || null })));
    const num = (x) => (x.isVideo ? 1000 : 0) + (Number(String(x.refName || "").match(/\d+/)?.[0]) || 999);
    return sources.map((x) => {
      const hit = cited.get(idOf(x)) || extra.find((e) => idOf(e) === idOf(x));
      return hit ? { ...x, refName: hit.refName, label: hit.refName, exportFilename: hit.exportFilename } : x;
    }).sort((x, y) => num(x) - num(y));
  }
  function updateComposer() {
    if (!A) return;
    renderWriterButton();
    const plan = referencePlan();
    const parent = threadParent();
    if (parent?.asset) plan.items = plan.items.filter(({ asset }) => asset.id !== parent.asset.id);
    const { sources: built } = referenceSources({ items: plan.items, parent, kind: ui.kind });
    const sources = boxAIHandles(built, parent);
    ui.genSources = sources;
    renderDockRefs(sources);
    refreshGen();
    const count = sources.length;
    $("#dockThread").hidden = !parent;
    if (parent) {
      $("#dockThreadThumb").src = parent.asset?.src || parent.thumb || "";
      $("#dockThreadThumb").hidden = !(parent.asset?.src || parent.thumb) || parent.kind === "video";
    }
    const placeholder = parent ? "What should change? e.g. make it night, closer, softer light…" : { image: "Describe the image you want to create…", video: "Describe the shot: subject, motion, camera…", "3d": "Select an image on the canvas, then generate a 3D model…" }[ui.kind];
    if (A.els.objectiveInput.placeholder !== placeholder) A.els.objectiveInput.placeholder = placeholder;
    const entry = selectedEntry();
    $("#modelButtonLabel").textContent = entry ? prettyModelName(entry) : "Select model";
    $("#modelAvatar").innerHTML = entry ? modelLogoMarkup(entry) : "◇";
    $("#modelAvatar").style.background = entry ? "rgba(255,255,255,.08)" : "";
    const draft = (A.state.aiDraft?.finalPrompt || "").trim();
    $("#dockAiPrompt").hidden = true; // the bar itself shows the prompt now
    $("#dockAiPromptText").textContent = draft.replace(/\s+/g, " ");
    const rawText = A.els.objectiveInput.value.trim();
    const hasAiPrompt = Boolean(rawText && (
      (ui.boxAI && ui.boxAI.text === rawText)
      || (A.state.aiDraft?.finalPrompt && A.state.aiDraft.finalPrompt.trim() === rawText)
    ));
    const previewBtn = $("#previewButton");
    const createBtn = $("#studioCreateButton");
    if (previewBtn) {
      previewBtn.classList.toggle("is-primary", !hasAiPrompt);
      previewBtn.classList.toggle("is-secondary", hasAiPrompt);
    }
    if (createBtn) {
      createBtn.classList.toggle("is-primary", hasAiPrompt);
      createBtn.classList.toggle("is-secondary", !hasAiPrompt);
    }
    const hint = [];
    if (count) hint.push(`${count} reference${count === 1 ? "" : "s"} from ${plan.source === "selection" ? "your selection" : plan.source === "focus" ? "focus" : plan.source === "attached" ? "attached items" : "marked regions"}`);
    const activeLimits = modelRefLimits(entry, ui.kind);
    if (entry && activeLimits.summary) hint.push(activeLimits.summary);
    if (ui.kind === "3d" && !count) hint.push("Select an image to turn into 3D");
    else if (!entry && !ui.hub?.mockMode) hint.push(catalogFor(ui.kind).some(isAvailable) ? "Select a model before generating" : "Add a key in Settings to create");
    else if (!entry) hint.push("Select a model before generating");
    else if (ui.boxAI && A.els.objectiveInput.value.trim()) {
      const idOf = (x) => `${x.asset?.id}:${x.annotation?.id || ""}`;
      const changed = ui.boxAI.text === A.els.objectiveInput.value.trim() && ui.boxAI.sources
        ? [...new Set(ui.boxAI.sources.map(idOf))].sort().join() !== [...new Set(sources.filter((x) => x.asset).map(idOf))].sort().join()
        : ui.boxAI.refs !== sourcesKey(sources);
      hint.push(`✦ Written by ${ui.boxAI.writer}. Enter sends it as-is${changed ? " · references changed since, press Get prompt to rewrite" : ""}`);
    } else hint.push(autoWrite() && writerReady() ? `Enter: ${writerName()} writes the prompt, then generates` : "Enter sends your words as-is · Shift+Enter for a new line");
    renderWriterButton();
    renderChatAttachments();
    $("#composerHint").textContent = hint.join(" · ");
    const panelOpen = !A.els.shell.classList.contains("panel-collapsed");
    $("#drawerToggle").classList.toggle("active", panelOpen);
    const running = ui.takes.filter((t) => t.status === "running").length;
    $("#takesBadge").hidden = panelOpen || !running;
    $("#takesBadge").textContent = String(running);
  }
  function autoGrow() {
    const input = A.els.objectiveInput;
    input.style.height = "auto";
    input.style.height = `${Math.min(132, input.scrollHeight)}px`;
  }
  function openDrawer(tab = "chat") {
    if (A.els.shell.classList.contains("panel-collapsed")) A.togglePanel(false);
    A.setActivePanelTab(tab, true);
    store.set("aiCanvasDrawer", true);
    updateComposer();
  }
  function toggleDrawer() {
    const collapsed = !A.els.shell.classList.contains("panel-collapsed");
    A.togglePanel(collapsed);
    store.set("aiCanvasDrawer", !collapsed);
    updateComposer();
  }

  // ------------------------------------------------------------------ prompt pipeline
  // Two AI roles: the WRITER turns words + references + notes into one prompt (Enhance stops here),
  // and the GENERATOR (VidLab and friends) turns that prompt + references into media (Generate does both).
  const styleSuffix = () => (STYLES.find(([id]) => id === $("#styleSelect").value)?.[2] || "");
  function withStyle(prompt) {
    const style = styleSuffix();
    return style && prompt && !prompt.includes(style) ? `${prompt}\n\nStyle: ${style}.` : prompt;
  }
  const autoWrite = () => !writerOff();
  function writerReady() {
    if (ui.hub?.mockMode || A.state.mockMode) return true;
    const provider = A.state.providers.find((item) => item.id === A.els.providerInput.value);
    return Boolean(provider?.configured);
  }
  const writerName = () => A.state.providers.find((item) => item.id === A.els.providerInput.value)?.name || "your prompt writer";
  const sourcesKey = (sources, kind = ui.kind) => `${kind}|${sources.map((source) => source.key).join("|")}`;

  function videoImageLimit() {
    const entry = selectedEntry();
    if (!entry) return 16;
    if (entry.multiReference || entry.provider === "vidlab") return 16;
    return 1;
  }

  function videoExt(asset) {
    const byMime = { "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov", "video/x-matroska": "mkv" };
    if (byMime[asset?.mimeType]) return byMime[asset.mimeType];
    const m = String(asset?.name || asset?.sourceFile || "").match(/\.([a-z0-9]{2,5})(?:$|\?)/i);
    return m?.[1]?.toLowerCase() || "mp4";
  }

  // Resolve the ordered list of references the generator and export package receive (@image1, ..., @video1).
  function referenceSources({ items, parent, kind, enforceModelLimits = false, entry = null }) {
    const sources = [];
    if (parent?.kind === "image" && (parent.asset?.src || parent.thumb)) {
      sources.push({ key: `take:${parent.id}`, takeId: parent.id, src: parent.asset?.src || parent.thumb, name: "Current result",
        note: "The current result. Keep what works and apply the requested change." });
    }
    for (const { asset, annotation } of items) {
      if (!asset) continue;
      if (asset.type === "video" && !annotation) {
        sources.push({ key: `${asset.id}:video:${(asset.videoInstruction || "").trim()}`, asset, isVideo: true, src: asset.src,
          name: `${asset.name} (whole video)`,
          note: `Whole video "${asset.name}"${asset.videoInstruction ? `: ${asset.videoInstruction}` : ": use only what the brief asks for (for example its motion, camera or pacing)."}` });
        continue;
      }
      const fromVideo = asset.frameOf ? ` (a still frame at ${clock(asset.frameOf.time)} of the video "${asset.frameOf.name}")` : "";
      const key = annotation
        ? `${cropKey(asset, annotation)}:${(annotation.rawInstruction || "").trim()}`
        : `${asset.id}:full`;
      sources.push({ key, asset, annotation, isCrop: Boolean(annotation), src: asset.src,
        name: annotation ? `${asset.name} · region ${annotation.letter}` : asset.name,
        note: (annotation?.rawInstruction || (asset.generation ? "Earlier result: use only what the brief asks for." : "No note: use only what the brief asks for from this image.")) + fromVideo });
    }
    const limits = enforceModelLimits ? modelRefLimits(entry, kind) : { imagesMax: 16, videosMax: 3 };
    const imageLimit = kind === "3d" ? 1 : enforceModelLimits ? limits.imagesMax : (kind === "video" ? Math.max(1, videoImageLimit()) : 16);
    const videoLimit = kind === "3d" ? 0 : enforceModelLimits ? limits.videosMax : 3;
    const images = sources.filter((source) => !source.isVideo).slice(0, imageLimit);
    const videos = sources.filter((source) => source.isVideo).slice(0, videoLimit);
    images.forEach((source, index) => {
      source.refName = `@image${index + 1}`;
      source.exportFilename = `image${index + 1}.png`;
      source.label = source.refName;
    });
    videos.forEach((source, index) => {
      source.refName = `@video${index + 1}`;
      source.exportFilename = `video${index + 1}.${videoExt(source.asset)}`;
      source.label = source.refName;
    });
    const kept = [...images, ...videos];
    return { sources: kept, dropped: Math.max(0, sources.length - kept.length) };
  }
  function serializeSources(sources) {
    return sources.map((source) => ({
      assetId: source.asset?.id || null,
      annotationId: source.annotation?.id || null,
      isVideo: Boolean(source.isVideo),
      takeId: source.takeId || null,
      refName: source.refName || "",
      exportFilename: source.exportFilename || "",
    }));
  }
  function resolveSourceSpecs(specs) {
    if (!Array.isArray(specs) || !specs.length) return null;
    const items = [];
    for (const spec of specs) {
      if (spec.takeId || !spec.assetId) continue;
      const asset = A.findAsset(spec.assetId);
      if (!asset) continue;
      const annotation = spec.annotationId ? (asset.annotations || []).find((a) => a.id === spec.annotationId) : null;
      if (spec.annotationId && !annotation) continue;
      items.push({ asset, annotation });
    }
    return items.length ? items : null;
  }
  async function sourceImage(source, maxSide) {
    if (source.isVideo) return A.buildVideoContactSheet(source.asset, 6);
    return compactImage(source.annotation ? await A.cropAnnotation(source.asset, source.annotation) : source.src, maxSide);
  }
  function legendPrompt({ brief, sources, parent }) {
    const lines = [];
    if (parent?.finalPrompt) lines.push(parent.finalPrompt, "", `Change: ${brief}`);
    else lines.push(brief);
    const notes = sources.map((source) => `${source.refName}: ${source.note}`);
    if (notes.length) lines.push("", "References:", ...notes);
    return lines.join("\n").trim();
  }
  function writerObjective({ brief, sources, parent, kind }) {
    sources = sources || [];
    const parts = [];
    if (parent?.finalPrompt) {
      parts.push(`Refine an earlier ${KIND_LABEL[parent.kind] || kind} prompt.`, `PREVIOUS PROMPT:\n${parent.finalPrompt}`, `REQUESTED CHANGE:\n${brief}`);
      if (parent.brief && parent.brief !== brief) parts.push(`ORIGINAL BRIEF:\n${parent.brief}`);
    } else {
      parts.push(brief || (sources?.length ? "Create the strongest result from the references." : "Create a strong, specific prompt."));
    }
    parts.push(`Output type: ${KIND_LABEL[kind]}.${kind === "video" ? " Describe subject, action, camera movement and pacing." : ""}`);
    if (sources.length) {
      parts.push(`The ${KIND_LABEL[kind]} model and export package receive these references in exact order (${sources.map((s) => `${s.refName} -> ${s.exportFilename || s.refName}`).join(", ")}). In finalPrompt, ALWAYS refer to them using their exact @-handles: ${sources.map((s) => s.refName).join(", ")}.`);
      parts.push("THE USER'S NOTE FOR EACH REFERENCE (follow exactly):\n" + sources.map((source) => `${source.refName}${source.isCrop ? " (cropped region only)" : ""}: ${source.note}`).join("\n")
        + "\nEach cropped attachment already shows ONLY the marked region. Take from each reference only what its note asks for, nothing else. "
        + "If a note limits an image to one aspect (for example only its colors), do not carry over its subject, style, composition or lighting. "
        + "In the final prompt, state clearly with its exact handle (e.g. @image1, @video1) what to take from each reference and what to ignore.");
    }
    else parts.push("No reference images are attached: write purely from the user's words, and do not use @-handles or mention references.");
    const style = styleSuffix();
    if (style) parts.push(`Apply this style: ${style}.`);
    parts.push("Keep the final prompt under 250 words and self-contained.");
    return parts.join("\n\n");
  }
  let activeWriter = null;
  const isStoppedError = (error) => Boolean(error && (error.stopped || error.name === "StoppedError" || error.name === "AbortError"));
  function syncWriterStopUI() {
    const running = Boolean(activeWriter || ui.chatBusy);
    const btn = $("#previewButton");
    if (btn) {
      btn.disabled = false;
      btn.classList.toggle("is-stop", running);
      if (running) {
        const label = $("#previewLabel");
        const glyph = $("#writerGlyph");
        if (label) label.textContent = "Stop";
        if (glyph) { glyph.textContent = "■"; glyph.style.background = ""; }
        btn.title = "Stop prompt writer";
      } else {
        renderWriterButton();
      }
    }
    const send = $("#chatSend");
    if (send) {
      send.classList.toggle("is-stop", running);
      if (running) {
        send.disabled = false;
        send.title = "Stop generating";
        send.setAttribute("aria-label", "Stop");
        send.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none"/></svg>';
      } else {
        const input = $("#chatInput");
        const hasRefs = chatSources().length > 0;
        send.disabled = !input?.value.trim() && !ui.chatSkills.length && !hasRefs;
        send.title = "Send (Enter)";
        send.setAttribute("aria-label", "Send");
        send.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 7v5a3 3 0 0 1-3 3H6m0 0 4-4m-4 4 4 4"/></svg>';
      }
    }
  }
  async function stopWriter() {
    const current = activeWriter;
    if (!current) return false;
    current.stopped = true;
    current.controller.abort();
    fetch(`/api/draft/${encodeURIComponent(current.id)}/cancel`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    }).catch(() => {});
    return true;
  }
  async function runWriter({ brief, sources = [], parent, kind, session = null, objective = null, withSummary = false, extraSkillIds = [], transcript = "", signal = null }) {
    const draftId = `draft-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const controller = new AbortController();
    const writerToken = { id: draftId, controller, stopped: false };
    activeWriter = writerToken;
    syncWriterStopUI();
    let onExtAbort = null;
    if (signal) {
      if (signal.aborted) { stopWriter(); throw stoppedError(); }
      onExtAbort = () => { stopWriter(); };
      signal.addEventListener("abort", onExtAbort, { once: true });
    }
    try {
      const references = [];
      sources = sources || [];
      for (const source of sources) {
        if (controller.signal.aborted || writerToken.stopped) throw stoppedError();
        references.push({ filename: source.refName,
          instruction: source.isVideo ? `${source.note} This image is a contact sheet sampled across the whole video; the video itself goes to the video model as ${source.refName}.` : source.note,
          imageDataUrl: await sourceImage(source, 1536) });
      }
      if (controller.signal.aborted || writerToken.stopped) throw stoppedError();
      const skills = await skillInstructions(extraSkillIds);
      if (controller.signal.aborted || writerToken.stopped) throw stoppedError();
      const base = A.draftPayloadBase();
      const sessionId = RESUMABLE.has(A.els.providerInput.value) ? (session || parent?.writerSession || null) : null;
      const response = await fetch("/api/draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          ...base,
          draftId,
          draftingInstructions: skills.text || base.draftingInstructions,
          objective: objective || writerObjective({ brief, sources, parent, kind }),
          references,
          sessionId,
          ...(sessionId && transcript ? { transcript } : {}),
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (controller.signal.aborted || writerToken.stopped || result.cancelled) throw stoppedError();
      if (!response.ok) throw new Error(result.error || "The prompt writer didn't answer.");
      const prompt = String(result.finalPrompt || "").trim();
      const summary = String(result.summary || "").trim();
      if (!prompt && !(withSummary && summary)) throw new Error("The prompt writer returned an empty prompt.");
      return { prompt, writer: result.model || writerName(), summary,
        session: RESUMABLE.has(A.els.providerInput.value) ? result.responseId || null : null, skillNames: skills.names,
        sessionReset: Boolean(result.sessionReset) };
    } catch (error) {
      if (controller.signal.aborted || writerToken.stopped || isStoppedError(error)) throw stoppedError();
      throw error;
    } finally {
      if (signal && onExtAbort) signal.removeEventListener("abort", onExtAbort);
      if (activeWriter?.id === draftId) activeWriter = null;
      syncWriterStopUI();
    }
  }

  // Decide the final prompt for a generation. Never blocks on the writer: falls back to a legend.
  async function composePrompt({ brief, sources, parent, kind, busy, forceWriter = false, signal = null }) {
    const draft = A.state.aiDraft;
    const signature = sourcesKey(sources);
    // Reuse an AI prompt only while it still matches what's on screen (same words, same references).
    void draft; void signature;
    if (!brief && !sources.length) return { prompt: "" };
    if ((autoWrite() || forceWriter) && writerReady()) {
      busy?.update({ tone: "busy", title: "Writing the prompt", body: `${writerName()} is reading ${sources.length ? `${sources.length} reference${sources.length === 1 ? "" : "s"} and your words` : "your words"}…` });
      try {
        const written = await runWriter({ brief, sources, parent, kind, signal });
        return { prompt: withStyle(written.prompt), writer: written.writer, session: written.session };
      } catch (error) {
        if (forceWriter || isStoppedError(error)) throw error;
        toast("Used your words and notes as-is", { body: `${humanError(error.message)} Generation continues without the writer.`, timeout: 7000 });
      }
    }
    return { prompt: withStyle(legendPrompt({ brief, sources, parent })), writer: null };
  }

  function snapshotTurnRefs(sources) {
    return sources.map((source) => {
      const cached = source.annotation ? cropThumbCache.get(cropKey(source.asset, source.annotation)) : null;
      const rawThumb = cached || (source.isVideo ? "" : (typeof source.src === "string" && !source.src.startsWith("data:") ? source.src : ""));
      return {
        refName: source.refName || "",
        name: source.name || "",
        isCrop: Boolean(source.annotation),
        isVideo: Boolean(source.isVideo),
        thumb: rawThumb && rawThumb.length <= 24000 ? rawThumb : "",
      };
    });
  }

  async function writePrompt(extra = {}) {
    if (!A) return;
    const button = $("#previewButton");
    const kind = ui.kind;
    const parent = null;
    const items = extra.assets ? expandAssetItems(extra.assets) : referencePlan().items;
    const brief = A.els.objectiveInput.value.trim();
    const { sources } = referenceSources({ items, parent, kind });
    openDrawer("chat");
    if (!writerReady()) {
      renderChat();
      toast("Choose a prompt writer", { tone: "error", body: "Claude (your subscription), VidLab or Gemini can write prompts.", action: { label: "Open settings", run: () => openSettings("claude") } });
      return;
    }
    if (!brief && !sources.length) {
      renderChat();
      $("#chatInput")?.focus();
      toast("Write an idea or drag references to the bar", { body: "Drag images or videos into the prompt bar, type your idea, then click Get prompt." });
      return;
    }
    // Each Get prompt from the bottom bar starts a clean chat thread so previous context never bleeds in.
    if (chatState().messages?.length) {
      startNewChatThread({ silent: true });
    } else {
      ui.chatManualRefs = [];
    }
    const chat = chatState();
    if (sources.length) registerThreadSources(chat, sources);
    const extraSkillIds = [...ui.chatSkills];
    ui.chatSkills = [];
    renderChatAttachments(true);
    const activeSkillNames = [...new Set([...ui.pinnedSkills, ...extraSkillIds])]
      .map((id) => ui.skills.find((s) => s.id === id)?.name)
      .filter(Boolean);
    const refs = snapshotTurnRefs(sources);
    const userText = brief || "Write a prompt from my references.";
    chat.messages.push(
      { role: "user", text: userText, refs, skills: activeSkillNames, at: Date.now() },
      { role: "pending", label: `${writerName()} is reading ${sources.length ? `${sources.length} reference${sources.length === 1 ? "" : "s"}` : "your request"}…` }
    );
    ui.chatBusy = true;
    renderChat();
    syncWriterStopUI();
    try {
      const objective = `${writerObjective({ brief, sources, parent, kind })}\n\nAlso put a crisp conversational note in \`summary\`: start with one short sentence summarizing what you did, and if refining an earlier prompt, add brief Markdown bullet points under **What changed**.`;
      const written = await runWriter({ brief, sources, parent, kind, session: chat.session, objective, withSummary: true, extraSkillIds });
      chat.messages = chat.messages.filter((m) => m.role !== "pending");
      if (written.session) chat.session = written.session;
      chat.refs = sourcesKey(sources);
      const original = A.els.objectiveInput.value;
      const threadSources = resolveThreadRegistrySources(chat);
      const cited = filterSourcesReferencedInPrompt(written.prompt, threadSources);
      const activeExportSources = cited.length ? cited : sources;
      const sourceSpecs = serializeSources(activeExportSources);
      if (written.prompt) {
        A.els.objectiveInput.value = written.prompt;
        autoGrow();
        ui.boxAI = { writer: written.writer, refs: sourcesKey(activeExportSources, kind), text: written.prompt, session: written.session, threadId: chat.id, sources: activeExportSources, sourceSpecs, parent, kind };
        A.setDraft(written.prompt, { provider: written.writer, model: written.writer });
      }
      chat.messages.push({
        role: "assistant",
        text: written.summary || "Here's your prompt — ready to generate or refine.",
        prompt: written.prompt,
        writer: written.writer,
        skills: written.skillNames,
        refCount: sources.length,
        sourceSpecs,
        threadId: chat.id,
        kind,
        applied: Boolean(written.prompt),
        at: Date.now(),
      });
      saveChat();
      renderChat();
      toast("Prompt ready in Chat", { tone: "success", timeout: 4000, body: `By ${written.writer}.`,
        actions: [{ label: "Generate", run: () => create() }, { label: "Export", run: () => A.exportPackage() }, { label: "Undo", run: () => { A.els.objectiveInput.value = original; ui.boxAI = null; autoGrow(); updateComposer(); } }] });
    } catch (error) {
      chat.messages = chat.messages.filter((m) => m.role !== "pending");
      if (isStoppedError(error)) {
        saveChat();
        renderChat();
        toast("Stopped prompt writer", { timeout: 1800 });
      } else {
        chat.messages.push({ role: "error", text: humanError(error.message), retryBrief: brief });
        saveChat();
        renderChat();
        toast("Couldn't write the prompt", { tone: "error", body: humanError(error.message), action: { label: "Try again", run: () => writePrompt(extra) } });
      }
    } finally {
      ui.chatBusy = false;
      renderChat();
      updateComposer();
      syncWriterStopUI();
    }
  }



  // ------------------------------------------------------------------ markdown & skills
  const SKILL_BADGES = {
    claude: { label: "Claude", short: "C", color: "#1C1C1C" },
    codex: { label: "Codex", short: "X", color: "#1C1C1C" },
    gemini: { label: "Gemini", short: "G", color: "#1C1C1C" },
    shared: { label: "Agents", short: "A", color: "#1C1C1C" },
    canvas: { label: "AI Canvas", short: "✦", color: "#1C1C1C" },
    custom: { label: "Custom", short: "★", color: "#1C1C1C" },
  };
  function inlineMarkdown(text) {
    return esc(text)
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\*([^*\n]+)\*/g, "<em>$1</em>");
  }
  function renderMarkdown(text) {
    const raw = String(text || "").replace(/\r\n/g, "\n").trim();
    if (!raw) return "";
    const blocks = [];
    const tokens = raw.split(/(```[\s\S]*?```)/g);
    for (const part of tokens) {
      if (!part) continue;
      if (part.startsWith("```") && part.endsWith("```")) {
        const body = part.slice(3, -3).replace(/^[a-z0-9_-]*\n/i, "");
        blocks.push(`<pre class="md-code"><code>${esc(body)}</code></pre>`);
        continue;
      }
      const lines = part.split("\n");
      let i = 0;
      while (i < lines.length) {
        const line = lines[i];
        if (!line.trim()) { i += 1; continue; }
        const heading = line.match(/^(#{1,3})\s+(.+)$/);
        if (heading) {
          const level = heading[1].length + 2;
          blocks.push(`<h${level}>${inlineMarkdown(heading[2])}</h${level}>`);
          i += 1; continue;
        }
        if (/^>\s?/.test(line)) {
          const quote = [];
          while (i < lines.length && /^>\s?/.test(lines[i])) { quote.push(lines[i].replace(/^>\s?/, "")); i += 1; }
          blocks.push(`<blockquote>${inlineMarkdown(quote.join("\n")).replace(/\n/g, "<br>")}</blockquote>`);
          continue;
        }
        if (/^\s*[-*]\s+/.test(line)) {
          const items = [];
          while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) { items.push(`<li>${inlineMarkdown(lines[i].replace(/^\s*[-*]\s+/, ""))}</li>`); i += 1; }
          blocks.push(`<ul>${items.join("")}</ul>`);
          continue;
        }
        if (/^\s*\d+\.\s+/.test(line)) {
          const items = [];
          while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) { items.push(`<li>${inlineMarkdown(lines[i].replace(/^\s*\d+\.\s+/, ""))}</li>`); i += 1; }
          blocks.push(`<ol>${items.join("")}</ol>`);
          continue;
        }
        const para = [];
        while (i < lines.length && lines[i].trim() && !/^(#{1,3}\s+|>\s?|\s*[-*]\s+|\s*\d+\.\s+)/.test(lines[i])) {
          para.push(lines[i]);
          i += 1;
        }
        blocks.push(`<p>${inlineMarkdown(para.join("\n")).replace(/\n/g, "<br>")}</p>`);
      }
    }
    return blocks.join("");
  }

  function stripFrontMatter(content) {
    return String(content || "").replace(/^\uFEFF?---\s*\r?\n[\s\S]*?\r?\n---\s*(?:\r?\n|$)/, "").trim();
  }
  async function fetchSkillContent(id, { fresh = false } = {}) {
    if (!fresh && ui.skillContents.has(id)) return ui.skillContents.get(id);
    const response = await fetch(`/api/skills/${encodeURIComponent(id)}`, { cache: "no-store" });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Couldn't open that skill.");
    ui.skillContents.set(id, data);
    return data;
  }
  function updatePinnedBadge() {
    const valid = ui.pinnedSkills.filter((id) => ui.skills.some((s) => s.id === id));
    if (ui.skills.length && valid.length !== ui.pinnedSkills.length) {
      ui.pinnedSkills = valid;
      store.set("aiCanvasPinnedSkills", valid);
    }
    const badge = $("#skillsPinnedCount");
    if (badge) {
      badge.hidden = valid.length === 0;
      badge.textContent = String(valid.length);
    }
  }
  async function loadSkills() {
    try {
      const response = await fetch("/api/skills", { cache: "no-store" });
      if (!response.ok) throw new Error("Skills unavailable");
      const data = await response.json();
      ui.skills = data.skills || [];
      ui.skillFolders = data.folders || [];
      ui.customSkillFolders = data.customFolders || [];
    } catch {
      ui.skills = ui.skills || [];
    }
    updatePinnedBadge();
    for (const id of ui.pinnedSkills) {
      if (ui.skills.some((s) => s.id === id) && !ui.skillContents.has(id)) fetchSkillContent(id).catch(() => {});
    }
    renderSkills();
    renderChatAttachments();
    renderSkillFolderSettings();
  }
  async function openLocalSkillFolder(folderPath) {
    try {
      const response = await fetch("/api/system/open-folder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: folderPath }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Could not open folder.");
      if (data.desktopIsolated) {
        openFolderBrowser({
          mode: "view",
          initialPath: data.folder || folderPath,
          title: "Local folder",
          subtitle: "Inspect folder contents or copy path",
          banner: data.error,
        });
        return;
      }
      toast("Opened folder in Explorer", { timeout: 1400 });
    } catch (error) {
      toast("Couldn't open folder", { tone: "error", body: humanError(error.message) });
    }
  }
  const folderBrowserState = { mode: "pick", currentPath: "", selectedPath: "", parentPath: null, onSelect: null };
  async function loadFolderBrowserDir(dirPath = "") {
    const list = $("#folderPickerList");
    const pathInput = $("#folderPickerPath");
    const upBtn = $("#folderPickerUp");
    const quick = $("#folderPickerQuick");
    const drives = $("#folderPickerDrives");
    const selectBtn = $("#folderPickerSelect");
    if (!list) return;
    list.innerHTML = `<p class="muted" style="padding:18px">Loading folders…</p>`;
    try {
      const params = new URLSearchParams({
        path: dirPath || "",
        includeFiles: folderBrowserState.mode === "view" ? "1" : "0",
      });
      const response = await fetch(`/api/system/list-dirs?${params.toString()}`, { cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Could not read folder.");
      folderBrowserState.currentPath = data.path;
      folderBrowserState.selectedPath = data.path;
      folderBrowserState.parentPath = data.parent || null;
      if (pathInput) pathInput.value = data.path;
      if (upBtn) upBtn.disabled = !data.parent;
      if (selectBtn) {
        selectBtn.textContent = "Select this folder";
        selectBtn.disabled = false;
      }
      if (quick) {
        quick.innerHTML = (data.quickLinks || []).map((item) => `
          <button type="button" class="folder-quick-item${item.path === data.path ? " active" : ""}" data-browse-path="${esc(item.path)}">${esc(item.label)}</button>`).join("");
        quick.querySelectorAll("[data-browse-path]").forEach((btn) => btn.addEventListener("click", () => {
          loadFolderBrowserDir(btn.dataset.browsePath);
        }));
      }
      if (drives) {
        drives.innerHTML = (data.drives || []).map((d) => `
          <button type="button" class="folder-drive-chip" data-browse-path="${esc(d)}">${esc(d.replace(/\\$/, ""))}</button>`).join("");
        drives.querySelectorAll("[data-browse-path]").forEach((btn) => btn.addEventListener("click", () => {
          loadFolderBrowserDir(btn.dataset.browsePath);
        }));
      }
      const dirRows = (data.dirs || []).map((dir) => `
        <button type="button" class="folder-row" data-dir-path="${esc(dir.path)}">
          <span class="folder-row-icon" aria-hidden="true">📁</span>
          <span class="folder-row-name">${esc(dir.name)}</span>
          ${dir.skillCount ? `<span class="folder-row-badge">${dir.skillCount} skill${dir.skillCount === 1 ? "" : "s"}</span>` : ""}
        </button>`).join("");
      const fileRows = (data.files || []).map((file) => `
        <div class="folder-row file">
          <span class="folder-row-icon" aria-hidden="true">📄</span>
          <span class="folder-row-name">${esc(file.name)}</span>
          <span class="folder-row-size">${formatBytes(file.size)}</span>
        </div>`).join("");
      list.innerHTML = dirRows + fileRows || `<p class="muted" style="padding:18px">This folder is empty.</p>`;
      list.querySelectorAll("[data-dir-path]").forEach((row) => {
        row.addEventListener("click", () => {
          list.querySelectorAll(".folder-row.selected").forEach((el) => el.classList.remove("selected"));
          row.classList.add("selected");
          folderBrowserState.selectedPath = row.dataset.dirPath;
          if (selectBtn) {
            const name = row.querySelector(".folder-row-name")?.textContent || "folder";
            selectBtn.textContent = `Select "${name}"`;
          }
        });
        row.addEventListener("dblclick", () => loadFolderBrowserDir(row.dataset.dirPath));
      });
    } catch (error) {
      list.innerHTML = `<p class="muted" style="padding:18px;color:var(--err)">${esc(humanError(error.message))}</p>`;
    }
  }
  function openFolderBrowser({ mode = "pick", initialPath = "", title = "Browse folders", subtitle = "", banner = "", onSelect = null } = {}) {
    const sheet = $("#folderPickerSheet");
    if (!sheet) return;
    folderBrowserState.mode = mode;
    folderBrowserState.onSelect = onSelect;
    $("#folderPickerTitle").textContent = title;
    $("#folderPickerSubtitle").textContent = subtitle || (mode === "view" ? "Local directory contents" : "Single-click to select · double-click to open");
    const bannerEl = $("#folderPickerBanner");
    if (bannerEl) {
      bannerEl.hidden = !banner;
      bannerEl.textContent = banner || "";
    }
    const selectBtn = $("#folderPickerSelect");
    if (selectBtn) selectBtn.hidden = mode !== "pick";
    sheet.hidden = false;
    loadFolderBrowserDir(initialPath || "");
  }
  async function pickLocalFolder({ title = "Choose folder", initialDir = "", subtitle = "", onSelect } = {}) {
    try {
      const response = await fetch("/api/system/pick-folder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ initialDir, title }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok && !data.desktopIsolated) {
        if (data.path && typeof onSelect === "function") await onSelect(data.path);
        return;
      }
    } catch { /* fall back to in-app browser */ }
    openFolderBrowser({ mode: "pick", initialPath: initialDir, title, subtitle, onSelect });
  }
  // Background ComfyUI chip ("Local GPU"): shown while it runs; polls every 10s only while shown or a local run is active.
  const gpu = { timer: null, menu: null };
  const localRunActive = () => [...liveRuns.values()].some((entry) => entry.local);
  function comfyChipSync() {
    const chip = $("#gpuChip");
    if (!chip) return;
    const shown = Boolean(ui.comfy?.running);
    const busy = localRunActive();
    chip.hidden = !shown;
    chip.classList.toggle("busy", busy);
    chip.title = busy ? "Running on your GPU" : "Local ComfyUI is running";
    if (!shown) closeGpuMenu();
    const need = shown || busy;
    if (need && !gpu.timer) { gpu.timer = setInterval(pollGpu, 10000); if (!shown) pollGpu(); }
    if (!need && gpu.timer) { clearInterval(gpu.timer); gpu.timer = null; }
  }
  async function pollGpu() {
    try {
      const response = await fetch("/api/comfy/status", { cache: "no-store" });
      if (response.ok) ui.comfy = await response.json();
    } catch { /* offline */ }
    comfyChipSync();
  }
  function closeGpuMenu() {
    gpu.menu?.remove();
    gpu.menu = null;
  }
  function toggleGpuMenu() {
    if (gpu.menu) { closeGpuMenu(); return; }
    const chip = $("#gpuChip");
    const managed = Boolean(ui.comfy?.managed);
    const menu = document.createElement("div");
    menu.className = "gpu-menu";
    menu.setAttribute("role", "menu");
    menu.innerHTML = `${managed ? "" : "<small>Started outside AI Canvas</small>"}<button type="button" role="menuitem" data-gpu="free">Free VRAM</button>${managed ? '<button type="button" role="menuitem" data-gpu="stop">Stop ComfyUI</button>' : ""}`;
    const box = chip.getBoundingClientRect();
    menu.style.top = `${Math.round(box.bottom + 6)}px`;
    menu.style.right = `${Math.max(8, Math.round(window.innerWidth - box.right))}px`;
    document.body.append(menu);
    gpu.menu = menu;
    menu.addEventListener("click", async (event) => {
      const action = event.target.closest("[data-gpu]")?.dataset.gpu;
      if (!action) return;
      closeGpuMenu();
      try {
        if (action === "free") {
          const response = await fetch("/api/comfy/free", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
          toast(response.ok ? "GPU memory freed" : "Couldn't free VRAM", { tone: response.ok ? "success" : "error", timeout: 1800 });
        } else {
          await Promise.all([...liveRuns.entries()].filter(([, entry]) => entry.local).map(([id]) => stopRun(id)));
          const response = await fetch("/api/comfy/stop", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
          if (response.ok) { ui.comfy = await response.json(); toast("ComfyUI stopped", { timeout: 1800 }); }
          comfyChipSync();
          if (typeof renderComfySettings === "function") renderComfySettings();
        }
      } catch { toast("Couldn't reach AI Canvas' server", { tone: "error" }); }
    });
  }
  document.addEventListener("pointerdown", (event) => { if (gpu.menu && !gpu.menu.contains(event.target) && !event.target.closest("#gpuChip")) closeGpuMenu(); });
  document.addEventListener("keydown", (event) => { if (event.key === "Escape") closeGpuMenu(); });
  function refreshLoraButton() {
    const btn = $("#loraButton");
    if (!btn) return;
    const entry = selectedEntry();
    const isComfy = entry?.provider === "comfyui";
    btn.hidden = !isComfy;
    const active = (ui.selectedComfyLoras || []).filter((l) => l && l.name);
    const badge = $("#loraCountBadge");
    if (badge) {
      badge.hidden = active.length === 0;
      badge.textContent = String(active.length);
    }
    btn.title = active.length ? `Local LoRAs active: ${active.map((l) => l.name).join(", ")}` : "Local ComfyUI LoRAs";
  }
  async function loadComfyLoras() {
    try {
      const res = await fetch("/api/comfy/loras", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        ui.comfyLoras = Array.isArray(data.loras) ? data.loras : [];
      }
    } catch { /* offline */ }
    renderComfyLorasSettings();
    refreshLoraButton();
    return ui.comfyLoras;
  }
  function renderComfyLorasSettings() {
    const host = $("#comfyLorasList");
    if (!host) return;
    const list = ui.comfyLoras || [];
    host.innerHTML = list.length
      ? list.map((name) => `<span class="comfy-lora-tag" title="${esc(name)}">${esc(name)}</span>`).join("")
      : '<p class="muted">No local LoRAs found in ComfyUI/models/loras yet.</p>';
  }
  async function openLoraPicker() {
    if (!ui.comfyLoras.length) await loadComfyLoras();
    const loras = ui.comfyLoras || [];
    const activeMap = new Map((ui.selectedComfyLoras || []).map((l) => [l.name, Number(l.strength ?? 0.8)]));
    const rowsHtml = loras.length
      ? loras.map((name) => {
          const on = activeMap.has(name);
          const val = on ? activeMap.get(name) : 0.8;
          return `<div class="pop-lora-row" data-lora-search="${esc(name.toLowerCase())}">
            <label title="${esc(name)}"><input type="checkbox" data-lora-toggle="${esc(name)}"${on ? " checked" : ""} /><span>${esc(name)}</span></label>
            <input type="range" class="pop-lora-slider" min="0.1" max="2.0" step="0.05" value="${val}" data-lora-strength="${esc(name)}"${on ? "" : " disabled"} />
            <span class="pop-lora-val">${Number(val).toFixed(2)}</span>
          </div>`;
        }).join("")
      : '<p class="pop-empty">No LoRAs found in ComfyUI/models/loras.</p>';
    const html = `<div class="pop-head"><div class="pop-head-row"><strong>Local LoRAs</strong><button type="button" class="text-button" data-lora-refresh>Refresh</button></div><small>Stacked onto your ComfyUI checkpoint when generating.</small></div>
      <input class="pop-search" type="search" placeholder="Filter ${loras.length} LoRAs…" aria-label="Filter LoRAs" />
      <div class="pop-scroll">${rowsHtml}</div>
      <div class="pop-foot"><button type="button" data-lora-clear>Clear all</button><button type="button" data-lora-settings>ComfyUI settings →</button></div>`;
    openPopover($("#loraButton"), html, { width: 390, onOpen(pop) {
      const sync = () => {
        const next = [];
        pop.querySelectorAll("[data-lora-toggle]").forEach((cb) => {
          const name = cb.dataset.loraToggle;
          const slider = pop.querySelector(`[data-lora-strength="${CSS.escape(name)}"]`);
          if (slider) slider.disabled = !cb.checked;
          if (cb.checked) next.push({ name, strength: Number(slider?.value || 0.8) });
        });
        ui.selectedComfyLoras = next;
        store.set("aiCanvasComfyLoras", next);
        refreshLoraButton();
      };
      const search = pop.querySelector(".pop-search");
      search?.focus();
      search?.addEventListener("input", () => {
        const q = search.value.trim().toLowerCase();
        pop.querySelectorAll("[data-lora-search]").forEach((r) => { r.hidden = Boolean(q && !r.dataset.loraSearch.includes(q)); });
      });
      pop.querySelectorAll("[data-lora-toggle]").forEach((cb) => cb.addEventListener("change", sync));
      pop.querySelectorAll("[data-lora-strength]").forEach((slider) => slider.addEventListener("input", () => {
        const valSpan = slider.nextElementSibling;
        if (valSpan) valSpan.textContent = Number(slider.value).toFixed(2);
        sync();
      }));
      pop.querySelector("[data-lora-clear]")?.addEventListener("click", () => {
        ui.selectedComfyLoras = [];
        store.set("aiCanvasComfyLoras", []);
        closePopover();
        refreshLoraButton();
      });
      pop.querySelector("[data-lora-refresh]")?.addEventListener("click", async () => {
        await loadComfyLoras();
        closePopover();
        openLoraPicker();
      });
      pop.querySelector("[data-lora-settings]")?.addEventListener("click", () => openSettings("comfy"));
    } });
  }
  async function loadComfy() {
    try {
      const response = await fetch("/api/comfy/status", { cache: "no-store" });
      if (response.ok) ui.comfy = await response.json();
    } catch { /* offline */ }
    comfyChipSync();
    renderComfySettings();
    renderModelButton();
    loadComfyLoras();
  }
  function renderComfySettings() {
    const c = ui.comfy;
    if (!c) return;
    const dot = $("#comfyStatusDot");
    const title = $("#comfyStatusTitle");
    const sub = $("#comfyStatusSub");
    const startBtn = $("#comfyStartBtn");
    const stopBtn = $("#comfyStopBtn");
    const freeBtn = $("#comfyFreeVramBtn");
    if (dot) dot.style.background = c.running ? "var(--ok)" : "var(--faint)";
    if (title) title.textContent = c.running
      ? (c.managed ? `ComfyUI running in background (PID ${c.managedPid})` : "ComfyUI connected")
      : (c.installDir ? "ComfyUI stopped · ready for background launch" : "ComfyUI not configured yet");
    if (sub) sub.textContent = c.serverUrl || "http://127.0.0.1:8188";
    if (startBtn) startBtn.hidden = Boolean(c.running);
    if (stopBtn) stopBtn.hidden = !c.managed;
    if (freeBtn) freeBtn.hidden = !c.running;
    if ($("#comfyInstallDir") && document.activeElement !== $("#comfyInstallDir")) $("#comfyInstallDir").value = c.installDir || "";
    if ($("#comfyServerUrl") && document.activeElement !== $("#comfyServerUrl")) $("#comfyServerUrl").value = c.serverUrl || "http://127.0.0.1:8188";
    if ($("#comfyExtraArgs") && document.activeElement !== $("#comfyExtraArgs")) $("#comfyExtraArgs").value = c.extraArgs || "";
    if ($("#comfyAutoStart")) $("#comfyAutoStart").checked = Boolean(c.autoStart);

    const found = $("#comfyFound");
    if (found) {
      const first = (c.found || [])[0];
      found.hidden = !first || Boolean(c.installDir);
      if (first) {
        found.innerHTML = `<div><strong>ComfyUI found on this computer</strong><small>${esc(first.installDir)}</small></div><button type="button" class="button primary small" data-use-found>Use it</button>`;
        found.querySelector("[data-use-found]").addEventListener("click", async () => {
          const response = await fetch("/api/comfy/config", { method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ installDir: first.installDir, pythonPath: first.pythonPath }) });
          if (response.ok) { ui.comfy = await response.json(); renderComfySettings(); renderOverview(); toast("ComfyUI connected", { tone: "success", body: "It starts silently in the background when you generate.", timeout: 2600 }); }
        });
      }
    }
    const starter = $("#comfyStarter");
    if (starter) starter.hidden = !c.installDir || (c.workflows || []).some((wf) => wf.starter);
    const list = $("#comfyWorkflowList");
    if (!list) return;
    renderComfyLorasSettings();
    const workflows = c.workflows || [];
    if (!workflows.length) {
      list.innerHTML = `<p class="muted">No workflows yet. Add the starter workflows above, or import any ComfyUI workflow exported in API format.</p>`;
      return;
    }
    list.innerHTML = workflows.map((wf) => `
      <div class="skill-folder-row">
        <div class="skill-folder-meta">
          <span><strong>${esc(wf.name)}</strong> <small class="cap-badge">${esc(wf.kind === "video" ? "Video gen" : wf.kind === "tool" ? "1-click tool" : "Image gen")}</small></span>
          <small>${wf.nodeCount || 0} nodes · ${(wf.bindings?.imageNodeIds || []).length} image in${wf.bindings?.promptNodeId ? " · prompt wired" : ""}</small>
        </div>
        <div class="skill-folder-actions">
          <button type="button" class="button ghost small" data-delete-comfy-wf="${esc(wf.id)}">Remove</button>
        </div>
      </div>`).join("");
    list.querySelectorAll("[data-delete-comfy-wf]").forEach((btn) => btn.addEventListener("click", async () => {
      const response = await fetch(`/api/comfy/workflows/${encodeURIComponent(btn.dataset.deleteComfyWf)}`, { method: "DELETE" });
      if (response.ok) {
        ui.comfy = await response.json();
        renderComfySettings();
        renderModelButton();
        toast("Workflow shortcut removed", { timeout: 1600 });
      }
    }));
  }
  async function runComfyToolWorkflow(workflowId, asset) {
    if (!asset || !A?.state.currentProject?.id) return;
    const wf = (ui.comfy?.workflows || []).find((w) => w.id === workflowId);
    if (!wf) return;
    const projectId = A.state.currentProject.id;
    const busy = toast(`Running ${wf.name}`, { tone: "busy", body: "Queueing local ComfyUI workflow…" });
    const pos = A.findFreeCanvasSpot({ width: asset.width, height: asset.height, anchor: asset, preferredSide: "right", gap: 32 });
    const previewKey = `comfy-${Date.now().toString(36)}`;
    A.createPendingPreview(previewKey, wf.name, {
      badge: "COMFYUI",
      label: "Running locally…",
      stoppable: true, local: true,
      x: pos.x,
      y: pos.y,
      width: pos.width,
      height: pos.height,
      sourceSrc: asset.src,
    });
    const live = runBegin(previewKey, { local: true });
    try {
      const promptText = A.els.objectiveInput.value.trim();
      const references = [];
      const videoReferences = [];
      if (asset.type === "video") {
        videoReferences.push({ name: asset.name, sourceFile: asset.sourceFile });
        const thumb = await sourceImage({ asset, annotation: null, isVideo: true, src: asset.src }, 1536).catch(() => "");
        if (thumb) references.push({ name: asset.name, imageDataUrl: thumb });
      } else {
        references.push({ name: asset.name, imageDataUrl: await compactImage(asset.src, 2048) });
      }
      const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/comfy/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: live.controller.signal,
        body: JSON.stringify({ workflowId, prompt: promptText, references, videoReferences, loras: ui.selectedComfyLoras || [], aspectRatio: $("#aspectSelect")?.value || "", runId: previewKey }),
      });
      live.requested = true;
      const result = await response.json().catch(() => ({}));
      if (result.cancelled || live.stopped) throw stoppedError();
      if (!response.ok) throw new Error(result.error || "ComfyUI workflow failed.");
      await placeMedia(result.media, { x: pos.x, y: pos.y, pendingKey: previewKey, anchor: asset });
      busy.update({ tone: "success", title: `${wf.name} ready`, body: "Added beside the source on your canvas." });
      loadComfy();
    } catch (error) {
      if (error.stopped || error.name === "AbortError" || live.stopped) busy.close();
      else busy.update({ tone: "error", title: `${wf.name} didn't finish`, body: humanError(error.message) });
    } finally {
      A.removePendingPreview(previewKey);
      runEnd(previewKey);
    }
  }
  function renderSkillFolderSettings() {
    const customList = $("#customSkillFolderList");
    const defaultList = $("#defaultSkillFolderList");
    const newFolderSelect = $("#skillsNewFolder");
    if (customList) {
      const items = ui.customSkillFolders || [];
      if (!items.length) {
        customList.innerHTML = `<p class="muted">No custom skill folders added yet.</p>`;
      } else {
        customList.innerHTML = items.map((folder, index) => `
          <div class="skill-folder-row">
            <div class="skill-folder-meta">
              <code>${esc(folder.path)}</code>
              <small class="${folder.exists ? "ok" : "warn"}">${folder.exists ? `Found · ${folder.count} skill${folder.count === 1 ? "" : "s"}` : "Folder not found on disk"}</small>
            </div>
            <div class="skill-folder-actions">
              <button type="button" class="button secondary small" data-open-skill-folder="${esc(folder.path)}"${folder.exists ? "" : " disabled"}>Open</button>
              <button type="button" class="button ghost small" data-remove-skill-folder="${index}">Remove</button>
            </div>
          </div>`).join("");
        customList.querySelectorAll("[data-open-skill-folder]").forEach((btn) => btn.addEventListener("click", () => {
          openLocalSkillFolder(btn.dataset.openSkillFolder);
        }));
        customList.querySelectorAll("[data-remove-skill-folder]").forEach((btn) => btn.addEventListener("click", () => {
          const idx = Number(btn.dataset.removeSkillFolder);
          const next = (ui.customSkillFolders || []).filter((_, i) => i !== idx).map((f) => f.path);
          saveCustomSkillFolders(next);
        }));
      }
    }
    if (defaultList) {
      const defaults = (ui.skillFolders || []).filter((f) => f.source !== "custom");
      defaultList.innerHTML = defaults.map((folder) => `
        <div class="skill-folder-row compact">
          <div class="skill-folder-meta">
            <span><strong>${esc(folder.label)}</strong> · <code>${esc(folder.path)}</code></span>
            <small class="${folder.exists ? "ok" : ""}">${folder.exists ? "Active" : "Not created"}</small>
          </div>
          ${folder.exists || folder.source === "canvas" ? `<button type="button" class="button ghost small" data-open-skill-folder="${esc(folder.path)}">Open</button>` : ""}
        </div>`).join("");
      defaultList.querySelectorAll("[data-open-skill-folder]").forEach((btn) => btn.addEventListener("click", () => {
        openLocalSkillFolder(btn.dataset.openSkillFolder);
      }));
    }
    if (newFolderSelect) {
      const prev = newFolderSelect.value;
      const customOpts = (ui.customSkillFolders || []).filter((f) => f.exists);
      newFolderSelect.innerHTML = `<option value="">AI Canvas (local skills folder)</option>${customOpts.map((f) => `<option value="${esc(f.path)}">Custom · ${esc(f.path)}</option>`).join("")}`;
      if ([...newFolderSelect.options].some((opt) => opt.value === prev)) newFolderSelect.value = prev;
    }
  }
  async function saveCustomSkillFolders(folders) {
    const status = $("#customSkillFolderStatus");
    try {
      const response = await fetch("/api/skills/folders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ folders }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Could not save custom skill folders.");
      ui.skills = data.skills || [];
      ui.skillFolders = data.folders || [];
      ui.customSkillFolders = data.customFolders || [];
      updatePinnedBadge();
      renderSkills();
      renderChatAttachments();
      renderSkillFolderSettings();
      if (status) status.textContent = `Loaded ${ui.skills.length} skill${ui.skills.length === 1 ? "" : "s"} total.`;
    } catch (error) {
      if (status) status.textContent = humanError(error.message);
      toast("Couldn't save skill folders", { tone: "error", body: humanError(error.message) });
    }
  }
  function togglePinSkill(id) {
    if (ui.pinnedSkills.includes(id)) ui.pinnedSkills = ui.pinnedSkills.filter((item) => item !== id);
    else {
      ui.pinnedSkills = [...ui.pinnedSkills, id];
      fetchSkillContent(id).catch(() => {});
    }
    store.set("aiCanvasPinnedSkills", ui.pinnedSkills);
    updatePinnedBadge();
    renderSkills();
    renderChatAttachments();
    if (ui.activeSkill?.id === id) renderSkillPinButton(id);
  }
  async function skillInstructions(extraIds = []) {
    const ids = [...new Set([...ui.pinnedSkills, ...extraIds])].filter((id) => ui.skills.some((s) => s.id === id));
    const blocks = [];
    const names = [];
    for (const id of ids) {
      try {
        const skill = await fetchSkillContent(id);
        const body = stripFrontMatter(skill.content);
        if (body) {
          blocks.push(`SKILL: ${skill.name} (${skill.sourceLabel})\n${body}`);
          names.push(skill.name);
        }
      } catch { /* ignore unreadable skill */ }
    }
    const extra = A?.els.formatInput?.value.trim() || "";
    if (extra) blocks.push(extra);
    return { text: blocks.join("\n\n---\n\n"), names };
  }
  function renderSkillPinButton(id) {
    const button = $("#skillEditorPin");
    if (!button) return;
    const pinned = ui.pinnedSkills.includes(id);
    button.classList.toggle("on", pinned);
    button.textContent = pinned ? "Pinned" : "Pin";
    button.setAttribute("aria-pressed", String(pinned));
  }
  function renderSkills() {
    const list = $("#skillsList");
    const filters = $("#skillsFilters");
    if (!list || !filters) return;
    const sources = [...new Map(ui.skills.map((s) => [s.source, s.sourceLabel])).entries()];
    const chips = [["all", `All (${ui.skills.length})`]];
    if (ui.pinnedSkills.length) chips.push(["pinned", `Pinned (${ui.pinnedSkills.length})`]);
    sources.forEach(([id, label]) => chips.push([id, label]));
    if (ui.skillFilter !== "all" && !chips.some(([id]) => id === ui.skillFilter)) ui.skillFilter = "all";
    filters.innerHTML = chips.map(([id, label]) =>
      `<button type="button" class="skill-filter${ui.skillFilter === id ? " on" : ""}" data-skill-filter="${esc(id)}">${esc(label)}</button>`).join("");
    filters.querySelectorAll("[data-skill-filter]").forEach((btn) => btn.addEventListener("click", () => {
      ui.skillFilter = btn.dataset.skillFilter;
      renderSkills();
    }));

    const q = ($("#skillsSearch")?.value || "").trim().toLowerCase();
    const visible = ui.skills.filter((skill) => {
      if (ui.skillFilter === "pinned" && !ui.pinnedSkills.includes(skill.id)) return false;
      if (!["all", "pinned"].includes(ui.skillFilter) && skill.source !== ui.skillFilter) return false;
      if (!q) return true;
      return `${skill.name} ${skill.slug} ${skill.description} ${skill.sourceLabel}`.toLowerCase().includes(q);
    });
    if (!visible.length) {
      list.innerHTML = `<div class="skills-empty"><strong>${ui.skills.length ? "No matching skills" : "No local skills found yet"}</strong>
        <small>${ui.skills.length ? "Try another filter or search term." : "Click New above or drop a .md file here to create prompt-writing rules. Any skills in ~/.claude, ~/.codex or ~/.gemini appear automatically."}</small></div>`;
      return;
    }
    list.innerHTML = "";
    visible.forEach((skill) => {
      const badge = SKILL_BADGES[skill.source] || SKILL_BADGES.canvas;
      const pinned = ui.pinnedSkills.includes(skill.id);
      const card = document.createElement("article");
      card.className = `skill-card${pinned ? " pinned" : ""}`;
      card.draggable = true;
      card.dataset.skillId = skill.id;
      card.innerHTML = `
        <span class="skill-grip" aria-hidden="true" title="Drag onto Chat">⋮⋮</span>
        <span class="skill-src" style="background:${badge.color}" title="${esc(skill.sourceLabel)}">${esc(badge.short)}</span>
        <div class="skill-card-main">
          <div class="skill-card-top"><strong>${esc(skill.name)}</strong><code>/${esc(skill.slug)}</code></div>
          <small>${esc(skill.description || skill.path)}</small>
        </div>
        <div class="skill-card-actions">
          <button type="button" class="skill-pin${pinned ? " on" : ""}" data-pin title="${pinned ? "Unpin (stop always using)" : "Pin to always use when writing prompts"}">${pinned ? "Pinned" : "Pin"}</button>
          <button type="button" class="skill-use" data-use-skill title="Use in next chat message">Use</button>
        </div>`;
      card.addEventListener("click", (event) => {
        if (event.target.closest("[data-pin], [data-use-skill]")) return;
        openSkillEditor(skill.id);
      });
      card.querySelector("[data-pin]").addEventListener("click", (event) => { event.stopPropagation(); togglePinSkill(skill.id); });
      card.querySelector("[data-use-skill]").addEventListener("click", (event) => { event.stopPropagation(); attachChatSkill(skill.id, { open: true }); });
      card.addEventListener("dragstart", (event) => {
        event.dataTransfer.setData("application/x-aicanvas-skill", skill.id);
        event.dataTransfer.setData("text/plain", `/${skill.slug}`);
        event.dataTransfer.effectAllowed = "copy";
        card.classList.add("skill-dragging");
        $('[data-tab="chat"]')?.classList.add("drag-target");
        $("#chatTab")?.classList.add("drag-target");
      });
      card.addEventListener("dragend", () => {
        card.classList.remove("skill-dragging");
        $('[data-tab="chat"]')?.classList.remove("drag-target");
        $("#chatTab")?.classList.remove("drag-target");
        const hint = $("#chatDropHint");
        if (hint) hint.hidden = true;
      });
      list.append(card);
    });
  }
  async function openSkillEditor(id) {
    try {
      const skill = await fetchSkillContent(id, { fresh: true });
      ui.activeSkill = skill;
      ui.skillDirty = false;
      const badge = SKILL_BADGES[skill.source] || SKILL_BADGES.canvas;
      $("#skillsBrowse").hidden = true;
      $("#skillEditor").hidden = false;
      $("#skillEditorGlyph").textContent = badge.short;
      $("#skillEditorGlyph").style.background = badge.color;
      $("#skillEditorName").textContent = skill.name;
      $("#skillEditorPath").textContent = `${skill.sourceLabel} · ${skill.path}`;
      $("#skillEditorText").value = skill.content || "";
      $("#skillEditorText").readOnly = !skill.editable;
      $("#skillSave").disabled = !skill.editable;
      $("#skillEditorDirty").hidden = true;
      $("#skillEditorStatus").textContent = skill.editable ? "Saves to original file · backup kept first" : "Read-only file";
      renderSkillPinButton(skill.id);
      $$("[data-skill-view]").forEach((btn) => btn.classList.toggle("on", btn.dataset.skillView === "edit"));
      $("#skillEditorText").hidden = false;
      $("#skillEditorPreview").hidden = true;
      $("#skillEditorText").focus();
    } catch (error) {
      toast("Couldn't open skill", { tone: "error", body: humanError(error.message) });
    }
  }
  async function saveSkillEditor() {
    if (!ui.activeSkill) return;
    const content = $("#skillEditorText").value;
    const button = $("#skillSave");
    button.disabled = true;
    try {
      const response = await fetch(`/api/skills/${encodeURIComponent(ui.activeSkill.id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content, modified: ui.activeSkill.modified }),
      });
      const result = await response.json().catch(() => ({}));
      if (response.status === 409) {
        toast("Skill changed on disk", { tone: "error", body: result.error || "Reload it before saving.", action: { label: "Reload", run: () => openSkillEditor(ui.activeSkill.id) } });
        return;
      }
      if (!response.ok) throw new Error(result.error || "Save failed.");
      ui.activeSkill = result;
      ui.skillContents.set(result.id, result);
      ui.skillDirty = false;
      $("#skillEditorDirty").hidden = true;
      $("#skillEditorStatus").textContent = "Saved · backup kept";
      await loadSkills();
      toast(`Saved ${result.name}`, { tone: "success", timeout: 2200 });
    } catch (error) {
      toast("Couldn't save skill", { tone: "error", body: humanError(error.message) });
    } finally {
      button.disabled = !ui.activeSkill?.editable;
    }
  }
  function attachChatSkill(skillId, { open = false } = {}) {
    if (!ui.skills.some((s) => s.id === skillId)) return;
    if (!ui.chatSkills.includes(skillId)) ui.chatSkills = [...ui.chatSkills, skillId];
    if (open) openDrawer("chat");
    renderChatAttachments();
    $("#chatInput")?.focus();
  }
  function closeSlashMenu() {
    const menu = $("#chatSlashMenu");
    if (menu) menu.hidden = true;
    ui.slashMatches = [];
    ui.slashIndex = 0;
  }
  function openSlashMenu(query = "", { all = false } = {}) {
    const menu = $("#chatSlashMenu");
    if (!menu) return;
    const q = query.trim().toLowerCase();
    ui.slashMatches = ui.skills.filter((s) => all || !q || `${s.name} ${s.slug} ${s.description}`.toLowerCase().includes(q)).slice(0, 8);
    if (!ui.slashMatches.length) {
      menu.innerHTML = `<div class="chat-slash-empty">${ui.skills.length ? "No matching skills" : "No skills yet — open Skills to create one"}</div>`;
      menu.hidden = false;
      return;
    }
    ui.slashIndex = Math.min(ui.slashIndex, ui.slashMatches.length - 1);
    menu.hidden = false;
    menu.innerHTML = ui.slashMatches.map((skill, idx) => {
      const badge = SKILL_BADGES[skill.source] || SKILL_BADGES.canvas;
      return `<button type="button" class="chat-slash-item${idx === ui.slashIndex ? " active" : ""}" data-slash-id="${esc(skill.id)}">
        <span class="skill-src" style="background:${badge.color}">${esc(badge.short)}</span>
        <span class="chat-slash-main"><strong>/${esc(skill.slug)}</strong><small>${esc(skill.name)}${skill.description ? ` · ${esc(skill.description)}` : ""}</small></span>
        <span class="chat-slash-src">${esc(skill.sourceLabel)}</span>
      </button>`;
    }).join("");
    menu.querySelectorAll("[data-slash-id]").forEach((btn, idx) => {
      btn.addEventListener("mousemove", () => { if (ui.slashIndex !== idx) { ui.slashIndex = idx; menu.querySelectorAll(".chat-slash-item").forEach((el, i) => el.classList.toggle("active", i === idx)); } });
      btn.addEventListener("click", () => pickSlashSkill(btn.dataset.slashId));
    });
  }
  function pickSlashSkill(skillId) {
    const input = $("#chatInput");
    if (input) {
      const pos = input.selectionStart ?? input.value.length;
      const before = input.value.slice(0, pos);
      const after = input.value.slice(pos);
      const replaced = before.replace(/(?:^|\s)\/[a-z0-9_-]*$/i, (match) => (match.startsWith(" ") || match.startsWith("\n") ? match[0] : ""));
      input.value = replaced + after;
      input.dispatchEvent(new Event("input"));
    }
    closeSlashMenu();
    attachChatSkill(skillId);
  }

  // ------------------------------------------------------------------ chat with the prompt writer (side panel)
  // Multi-thread conversation history per project. Claude Code and Codex keep their real resumable session IDs;
  // other writers get recent messages per thread. When a reply changes the prompt, it goes straight to the bar.
  function makeChatThread(seed = {}) {
    const now = Date.now();
    const glyph = writerGlyph();
    return {
      id: seed.id || `chat-${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      title: seed.title || "New chat",
      session: seed.session || null,
      refs: seed.refs || "",
      refRegistry: Array.isArray(seed.refRegistry) ? seed.refRegistry : [],
      messages: Array.isArray(seed.messages) ? seed.messages : [],
      writer: seed.writer || (writerReady() ? glyph.label : ""),
      writerGlyph: seed.writerGlyph || glyph.text,
      writerColor: seed.writerColor || glyph.background,
      createdAt: seed.createdAt || now,
      updatedAt: seed.updatedAt || now,
    };
  }
  function makeSourceRecordNote(asset, annotation, isVideo) {
    if (isVideo) {
      return `Whole video "${asset.name}"${asset.videoInstruction ? `: ${asset.videoInstruction}` : ": use only what the brief asks for (for example its motion, camera or pacing)."}`;
    }
    const fromVideo = asset.frameOf ? ` (a still frame at ${clock(asset.frameOf.time)} of the video "${asset.frameOf.name}")` : "";
    return (annotation?.rawInstruction || (asset.generation ? "Earlier result: use only what the brief asks for." : "No note: use only what the brief asks for from this image.")) + fromVideo;
  }
  function registerThreadSources(chat, sources = []) {
    if (!chat) return;
    if (!Array.isArray(chat.refRegistry)) chat.refRegistry = [];
    for (const source of sources) {
      if (!source?.asset?.id || !source.refName) continue;
      const assetId = source.asset.id;
      const annotationId = source.annotation?.id || null;
      const entry = {
        refName: source.refName,
        exportFilename: source.exportFilename || (source.isVideo ? `${source.refName.replace(/^@/, "")}.${videoExt(source.asset)}` : `${source.refName.replace(/^@/, "")}.png`),
        assetId,
        annotationId,
        isVideo: Boolean(source.isVideo),
        name: source.name || source.asset.name,
        note: source.note || "",
      };
      const idx = chat.refRegistry.findIndex((item) => item.refName === entry.refName
        || (item.assetId === assetId && (item.annotationId || null) === annotationId));
      if (idx >= 0) chat.refRegistry[idx] = { ...chat.refRegistry[idx], ...entry };
      else chat.refRegistry.push(entry);
    }
  }
  function resolveThreadRegistrySources(chat) {
    const registry = Array.isArray(chat?.refRegistry) ? chat.refRegistry : [];
    const out = [];
    for (const entry of registry) {
      const asset = entry?.assetId ? A?.findAsset(entry.assetId) : null;
      if (!asset) continue;
      const annotation = entry.annotationId ? (asset.annotations || []).find((a) => a.id === entry.annotationId) : null;
      if (entry.annotationId && !annotation) continue;
      const isVideo = Boolean(entry.isVideo || asset.type === "video");
      const note = makeSourceRecordNote(asset, annotation, isVideo) || entry.note || "";
      out.push({
        key: annotation ? `${cropKey(asset, annotation)}:${note}` : `${asset.id}:${isVideo ? "video" : "full"}`,
        asset,
        annotation,
        isCrop: Boolean(annotation),
        isVideo,
        src: asset.src,
        name: annotation ? `${asset.name} · region ${annotation.letter}` : (isVideo ? `${asset.name} (whole video)` : asset.name),
        note,
        refName: entry.refName,
        exportFilename: entry.exportFilename,
        label: entry.refName,
      });
    }
    return out;
  }
  function assignThreadHandles(items = [], registry = []) {
    let maxImg = 0;
    let maxVid = 0;
    for (const entry of registry) {
      const num = Number(String(entry.refName || "").match(/\d+/)?.[0]) || 0;
      if (/video/i.test(entry.refName || "") || entry.isVideo) maxVid = Math.max(maxVid, num);
      else maxImg = Math.max(maxImg, num);
    }
    const out = [];
    for (const item of items) {
      if (!item?.asset) continue;
      const isVideo = item.asset.type === "video" && !item.annotation;
      const existing = registry.find((entry) => entry.assetId === item.asset.id
        && (entry.annotationId || null) === (item.annotation?.id || null));
      let refName;
      let exportFilename;
      if (existing?.refName) {
        refName = existing.refName;
        exportFilename = existing.exportFilename || (isVideo ? `${refName.replace(/^@/, "")}.${videoExt(item.asset)}` : `${refName.replace(/^@/, "")}.png`);
      } else if (isVideo) {
        maxVid += 1;
        refName = `@video${maxVid}`;
        exportFilename = `video${maxVid}.${videoExt(item.asset)}`;
      } else {
        maxImg += 1;
        refName = `@image${maxImg}`;
        exportFilename = `image${maxImg}.png`;
      }
      const note = makeSourceRecordNote(item.asset, item.annotation, isVideo);
      out.push({
        key: item.annotation ? `${cropKey(item.asset, item.annotation)}:${note}` : `${item.asset.id}:${isVideo ? "video" : "full"}`,
        asset: item.asset,
        annotation: item.annotation || null,
        isCrop: Boolean(item.annotation),
        isVideo,
        src: item.asset.src,
        name: item.annotation ? `${item.asset.name} · region ${item.annotation.letter}` : (isVideo ? `${item.asset.name} (whole video)` : item.asset.name),
        note,
        refName,
        exportFilename,
        label: refName,
      });
    }
    return out;
  }
  function promptCitesSource(prompt, source) {
    if (!prompt || !source) return false;
    if (source.exportFilename && prompt.includes(source.exportFilename)) return true;
    if (source.refName) {
      const escaped = source.refName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (new RegExp(`${escaped}\\b`, "i").test(prompt)) return true;
    }
    const m = String(source.exportFilename || source.refName || "").match(/^@?(image|video)(\d+)(?:\.[a-z0-9]+)?$/i);
    if (m) {
      const [, kind, num] = m;
      return new RegExp(`(?:@\\s*${kind}\\s*${num}\\b|\\b${kind}\\s*${num}\\b)`, "i").test(prompt);
    }
    return false;
  }
  function filterSourcesReferencedInPrompt(prompt, candidates = []) {
    const out = [];
    const seen = new Set();
    for (const entry of candidates) {
      if (!entry?.asset) continue;
      const idKey = entry.refName || `${entry.asset.id}:${entry.annotation?.id || "full"}`;
      if (seen.has(idKey)) continue;
      if (promptCitesSource(prompt, entry)) {
        seen.add(idKey);
        out.push(entry);
      }
    }
    return out;
  }
  function chatStoreState() {
    const project = A?.state.currentProject?.id || "none";
    if (ui.chatStore?.project !== project) {
      // Synchronous callers get an empty store right away; the project's chats.json fills it in
      // (and re-renders) as soon as it arrives. Nothing is saved while loading.
      ui.chatStore = { ...normalizeChatStore(project, null), loading: project !== "none" };
      if (project !== "none") loadChatStore(project);
    }
    return ui.chatStore;
  }
  function normalizeChatStore(project, saved) {
    const threads = Array.isArray(saved?.threads) && saved.threads.length
      ? saved.threads.map((t) => makeChatThread({ ...t, title: t.title || "New chat" }))
      : [makeChatThread()];
    const activeId = threads.some((t) => t.id === saved?.activeId) ? saved.activeId : threads[0].id;
    return { project, activeId, threads };
  }
  // Chats this browser kept before they moved into the project folder.
  function browserOnlyChats(project) {
    const saved = store.get(`aiCanvasChats:${project}`, null);
    if (Array.isArray(saved?.threads) && saved.threads.length) return saved;
    const legacy = store.get(`aiCanvasChat:${project}`, null);
    if (legacy && ((legacy.messages && legacy.messages.length) || legacy.session)) {
      const firstUser = (legacy.messages || []).find((m) => m.role === "user")?.text || "";
      const migrated = makeChatThread({
        title: firstUser ? firstUser.slice(0, 48).trim() : "Previous chat",
        session: legacy.session || null,
        refs: legacy.refs || "",
        messages: legacy.messages || [],
      });
      return { activeId: migrated.id, threads: [migrated] };
    }
    return null;
  }
  function dropBrowserKeys(keys) {
    try { keys.forEach((key) => localStorage.removeItem(key)); } catch { /* private mode */ }
  }
  async function loadChatStore(project) {
    let saved = null;
    try { saved = await window.ProjectData?.load(project, "chats"); } catch { saved = null; }
    const onServer = Array.isArray(saved?.threads) && saved.threads.length > 0;
    if (!onServer) {
      saved = browserOnlyChats(project);
      if (saved) window.ProjectData?.save(project, "chats", saved);
    } else {
      dropBrowserKeys([`aiCanvasChats:${project}`, `aiCanvasChat:${project}`]); // the folder owns them now
    }
    const provisional = ui.chatStore;
    if (provisional?.project !== project) return; // switched project while loading
    const loaded = { ...normalizeChatStore(project, saved), loading: false };
    for (const thread of provisional.threads) { // started typing before the load finished
      if (thread.messages?.length) { loaded.threads.unshift(thread); loaded.activeId = thread.id; }
    }
    ui.chatStore = loaded;
    if (provisional.threads.some((t) => t.messages?.length)) saveChat();
    renderChat();
    updateChatHistoryBadge();
  }
  function chatState() {
    const cs = chatStoreState();
    let active = cs.threads.find((t) => t.id === cs.activeId);
    if (!active) {
      active = makeChatThread();
      cs.threads.unshift(active);
      cs.activeId = active.id;
    }
    active.project = cs.project;
    return active;
  }
  function threadTitleFromMessages(messages) {
    const firstUser = (messages || []).find((m) => m.role === "user" && m.text)?.text || "";
    const clean = firstUser.replace(/\s+/g, " ").trim();
    if (!clean) return "New chat";
    return clean.length > 46 ? `${clean.slice(0, 45).trim()}…` : clean;
  }
  function formatRelativeTime(ts) {
    const diff = Math.max(0, Date.now() - (Number(ts) || Date.now()));
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return "just now";
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    if (days < 30) return `${days}d ago`;
    return new Date(ts).toLocaleDateString();
  }
  function updateChatHistoryBadge() {
    const cs = chatStoreState();
    const count = cs.threads.filter((t) => t.messages?.some((m) => m.role !== "pending")).length;
    const badge = $("#chatHistoryCount");
    if (badge) {
      badge.hidden = count < 1;
      badge.textContent = String(count);
    }
  }
  function saveChat() {
    const cs = chatStoreState();
    const active = chatState();
    const clean = (active.messages || []).filter((m) => m.role !== "pending").slice(-200);
    active.messages = clean;
    if ((!active.title || active.title === "New chat") && clean.length) {
      active.title = threadTitleFromMessages(clean);
    }
    if (clean.length) {
      const glyph = writerGlyph();
      active.writer = writerReady() ? glyph.label : (active.writer || "");
      active.writerGlyph = glyph.text;
      active.writerColor = glyph.background;
      active.updatedAt = Date.now();
    }
    const serialized = cs.threads
      .filter((t) => t.id === cs.activeId || (t.messages && t.messages.length))
      .slice(0, 100)
      .map((t) => ({
        id: t.id,
        title: t.title || "New chat",
        session: t.session || null,
        refs: t.refs || "",
        refRegistry: Array.isArray(t.refRegistry) ? t.refRegistry : [],
        messages: (t.messages || []).filter((m) => m.role !== "pending").slice(-200).map(({ _editing, _undo, _undoUntil, _note, applied, ...rest }) => rest),
        writer: t.writer || "",
        writerGlyph: t.writerGlyph || "✦",
        writerColor: t.writerColor || "#1C1C1C",
        createdAt: t.createdAt || Date.now(),
        updatedAt: t.updatedAt || Date.now(),
      }));
    if (!cs.loading && cs.project !== "none") window.ProjectData?.save(cs.project, "chats", { activeId: cs.activeId, threads: serialized });
    updateChatHistoryBadge();
    if ($("#chatHistoryDrawer") && !$("#chatHistoryDrawer").hidden) renderChatHistory();
  }
  function toggleChatHistory(force = null) {
    const drawer = $("#chatHistoryDrawer");
    const toggleBtn = $("#chatHistoryToggle");
    if (!drawer) return;
    const nextOpen = force === null ? drawer.hidden : Boolean(force);
    drawer.hidden = !nextOpen;
    if (toggleBtn) {
      toggleBtn.classList.toggle("active", nextOpen);
      toggleBtn.setAttribute("aria-expanded", String(nextOpen));
    }
    if (nextOpen) {
      if ($("#chatHistorySearch")) $("#chatHistorySearch").value = "";
      renderChatHistory();
      setTimeout(() => $("#chatHistorySearch")?.focus(), 0);
    }
  }
  function startNewChatThread({ silent = false } = {}) {
    const cs = chatStoreState();
    const current = chatState();
    ui.chatManualRefs = [];
    if (!current.messages?.length) {
      toggleChatHistory(false);
      renderChatAttachments(true);
      $("#chatInput")?.focus();
      return;
    }
    saveChat();
    const fresh = makeChatThread();
    cs.threads.unshift(fresh);
    cs.activeId = fresh.id;
    ui.chatSkills = [];
    toggleChatHistory(false);
    saveChat();
    renderChat();
    $("#chatInput")?.focus();
    if (!silent) toast("Started a new chat thread", { timeout: 1400 });
  }
  function switchChatThread(threadId) {
    const cs = chatStoreState();
    if (!cs.threads.some((t) => t.id === threadId)) return;
    cs.activeId = threadId;
    ui.chatSkills = [];
    ui.chatManualRefs = [];
    toggleChatHistory(false);
    saveChat();
    renderChat();
    $("#chatInput")?.focus();
  }
  function deleteChatThread(threadId) {
    const cs = chatStoreState();
    const removed = cs.threads.find((t) => t.id === threadId);
    const wasActive = cs.activeId === threadId;
    cs.threads = cs.threads.filter((t) => t.id !== threadId);
    if (removed?.messages?.length) {
      toast("Thread deleted", { timeout: 4000, action: { label: "Undo", run: () => {
        if (cs.threads.some((t) => t.id === removed.id)) return;
        cs.threads.push(removed);
        if (wasActive) cs.activeId = removed.id;
        saveChat(); renderChat(); renderChatHistory();
      } } });
    }
    if (!cs.threads.length) cs.threads.push(makeChatThread());
    if (!cs.threads.some((t) => t.id === cs.activeId)) cs.activeId = cs.threads[0].id;
    saveChat();
    renderChat();
    renderChatHistory();
  }
  let renamingThreadId = null;
  function renderChatHistory() {
    const list = $("#chatHistoryList");
    if (!list) return;
    const cs = chatStoreState();
    const query = ($("#chatHistorySearch")?.value || "").trim().toLowerCase();
    const visible = cs.threads
      .filter((t) => t.id === cs.activeId || (t.messages && t.messages.length))
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .filter((t) => !query || (t.title || "").toLowerCase().includes(query)
        || (t.messages || []).some((m) => (m.text || "").toLowerCase().includes(query)));
    if (!visible.length) {
      list.innerHTML = `<div class="chat-history-empty">${query ? "No matching threads." : "No saved threads yet. Start chatting below."}</div>`;
      return;
    }
    list.innerHTML = visible.map((t) => {
      const msgCount = (t.messages || []).filter((m) => m.role === "user" || m.role === "assistant").length;
      const isActive = t.id === cs.activeId;
      const sessionBadge = t.session ? `<span class="chat-history-session" title="Resumable CLI session">↺ Session</span>` : "";
      if (renamingThreadId === t.id) {
        return `<form class="chat-history-item active editing" data-rename-form="${esc(t.id)}">
          <input type="text" class="chat-history-rename-input" value="${esc(t.title)}" maxlength="80" aria-label="Rename thread" />
          <button type="submit" class="button primary small">Save</button>
        </form>`;
      }
      return `<div class="chat-history-item${isActive ? " active" : ""}" data-thread-id="${esc(t.id)}" role="button" tabindex="0">
        <span class="writer-glyph tiny" style="background:${esc(t.writerColor || "#1C1C1C")}">${esc(t.writerGlyph || "✦")}</span>
        <div class="chat-history-copy">
          <strong>${esc(t.title || "New chat")}</strong>
          <small>${esc(t.writer || "Prompt writer")} · ${msgCount} msg${msgCount === 1 ? "" : "s"} · ${formatRelativeTime(t.updatedAt)} ${sessionBadge}</small>
        </div>
        <div class="chat-history-actions">
          <button type="button" data-thread-rename="${esc(t.id)}" title="Rename thread" aria-label="Rename thread">✎</button>
          <button type="button" data-thread-delete="${esc(t.id)}" title="Delete thread" aria-label="Delete thread">×</button>
        </div>
      </div>`;
    }).join("");
    list.querySelectorAll("[data-thread-id]").forEach((row) => {
      row.addEventListener("click", (event) => {
        if (event.target.closest(".chat-history-actions")) return;
        switchChatThread(row.dataset.threadId);
      });
      row.addEventListener("keydown", (event) => {
        if (event.key === "Enter") { event.preventDefault(); switchChatThread(row.dataset.threadId); }
      });
    });
    list.querySelectorAll("[data-thread-rename]").forEach((btn) => btn.addEventListener("click", (event) => {
      event.stopPropagation();
      renamingThreadId = btn.dataset.threadRename;
      renderChatHistory();
      const box = list.querySelector(".chat-history-rename-input");
      box?.focus();
      box?.select();
    }));
    list.querySelectorAll("[data-thread-delete]").forEach((btn) => btn.addEventListener("click", (event) => {
      event.stopPropagation();
      deleteChatThread(btn.dataset.threadDelete);
    }));
    list.querySelectorAll("[data-rename-form]").forEach((form) => {
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        const t = cs.threads.find((item) => item.id === form.dataset.renameForm);
        const val = form.querySelector("input")?.value.trim();
        if (t && val) t.title = val;
        renamingThreadId = null;
        saveChat();
        renderChatHistory();
      });
      form.querySelector("input")?.addEventListener("keydown", (event) => {
        if (event.key === "Escape") { event.stopPropagation(); renamingThreadId = null; renderChatHistory(); }
      });
    });
  }
  function renderChatHead() {
    if (!A || !$("#chatTitle")) return;
    const glyph = writerGlyph();
    for (const target of [$("#chatGlyph"), $("#chatTabGlyph")]) {
      if (!target) continue;
      target.textContent = glyph.text;
      target.style.background = glyph.background;
    }
    const modelText = A.els.modelInput?.selectedOptions?.[0]?.textContent.split(" · ")[0] || "";
    $("#chatTitle").textContent = writerReady() ? glyph.label : "Select writer";
    $("#chatSub").textContent = !writerReady()
      ? "Set up"
      : (modelText || (RESUMABLE.has(A.els.providerInput.value) ? "Session" : ""));
    if ($("#chatInput")) $("#chatInput").placeholder = writerReady() ? "Reply… (/ for skills)" : "Choose a writer above to start chatting…";
    updateChatHistoryBadge();
  }
  function updateChatScrollButton() {
    const log = $("#chatLog");
    const btn = $("#chatScrollDown");
    if (!log || !btn) return;
    const away = log.scrollHeight - log.scrollTop - log.clientHeight > 72;
    btn.hidden = !away;
  }
  let chatAttSignature = "";
  function renderChatAttachments(force = false) {
    const host = $("#chatAttachments");
    const ctx = $("#chatContext");
    if (!host || !A) return;
    const sources = chatSources();
    const sig = [
      sources.map((s) => `${s.refName}:${s.key}:${cropThumbCache.has(s.annotation ? cropKey(s.asset, s.annotation) : "") ? "c" : "r"}`).join(","),
      (chatState().refRegistry || []).length,
      ui.pinnedSkills.join(","),
      ui.chatSkills.join(","),
      A.els.objectiveInput.value.trim() ? "1" : "0",
      ui.chatBusy ? "b" : "i",
      inNodesView() ? "n" : "c",
    ].join("|");
    const send = $("#chatSend");
    const input = $("#chatInput");
    const running = Boolean(ui.chatBusy || activeWriter);
    if (send && input) send.disabled = !running && (!input.value.trim() && !ui.chatSkills.length && !sources.length);
    syncWriterStopUI();
    if (!force && sig === chatAttSignature) return;
    chatAttSignature = sig;
    const chips = [];
    const refNodes = sources.slice(0, 4).map((source, index) => buildRefChip(source, { bucket: "chat", index, variant: "pill" }));
    if (sources.length > 4) chips.push(`<span class="chat-att-more">+${sources.length - 4}</span>`);
    if (ui.pinnedSkills.length) {
      chips.push(`<button type="button" class="chat-skill-pill pinned" data-open-skills title="Pinned skills active on every prompt">✦ ${ui.pinnedSkills.length} pinned</button>`);
    }
    ui.chatSkills.forEach((id) => {
      const skill = ui.skills.find((s) => s.id === id);
      if (!skill) return;
      chips.push(`<span class="chat-skill-pill">/${esc(skill.slug)}<button type="button" data-remove-skill="${esc(id)}" aria-label="Remove ${esc(skill.name)}">×</button></span>`);
    });
    host.innerHTML = chips.join("");
    host.prepend(...refNodes);
    if (sources.length >= 3) host.insertBefore(refClearButton("chat"), host.querySelector(".chat-skill-pill"));
    ui.refEnter.chat.clear();
    host.hidden = !host.firstChild;
    host.querySelector("[data-open-skills]")?.addEventListener("click", () => openDrawer("skills"));
    host.querySelectorAll("[data-remove-skill]").forEach((btn) => btn.addEventListener("click", () => {
      ui.chatSkills = ui.chatSkills.filter((item) => item !== btn.dataset.removeSkill);
      renderChatAttachments();
    }));
    if (ctx) {
      const parts = [];
      const threadCount = (chatState().refRegistry || []).length;
      if (sources.length) parts.push(`${sources.length} new ref${sources.length === 1 ? "" : "s"}`);
      else if (threadCount) parts.push(`${threadCount} thread ref${threadCount === 1 ? "" : "s"} · drag here to add`);
      if (inNodesView()) parts.push("→ Prompt node");
      else if (A.els.objectiveInput.value.trim()) parts.push("syncs to bar");
      ctx.textContent = parts.join(" · ");
    }
  }
  function renderChat() {
    if (!A || !$("#chatLog")) return;
    renderChatHead();
    renderChatAttachments();
    const chat = chatState();
    const glyph = writerGlyph();
    const log = $("#chatLog");
    if (!chat.messages.length) {
      log.innerHTML = `<div class="chat-empty"><span class="writer-glyph big" style="background:${glyph.background}">${esc(glyph.text)}</span>
        <strong>${esc(glyph.label)}</strong>
        <small>Reads your canvas references, notes and skills, writes prompts you can edit inline, and sends straight to Generate.${ui.pinnedSkills.length ? ` <b>${ui.pinnedSkills.length} skill${ui.pinnedSkills.length === 1 ? "" : "s"}</b> pinned.` : ""}</small>
        <div class="chat-starters">${["Write a prompt for a striking image", "Make it more cinematic", "Give me 3 different directions", "What would improve this?"]
          .map((text) => `<button type="button" data-starter="${esc(text)}">${esc(text)}</button>`).join("")}</div></div>`;
      log.querySelectorAll("[data-starter]").forEach((button) => button.addEventListener("click", () => sendChat(button.dataset.starter)));
      updateChatScrollButton();
      return;
    }
    log.innerHTML = chat.messages.map((message, index) => {
      if (message.role === "user") {
        const refs = (message.refs || []).length
          ? `<div class="chat-turn-refs">${message.refs.slice(0, 4).map((ref) => `<span class="chat-turn-ref">${ref.thumb ? `<img src="${esc(ref.thumb)}" alt="" />` : `<span>${ref.isVideo ? "🎞" : "◇"}</span>`}${ref.refName ? `<span class="chat-att-badge">${esc(ref.refName)}</span>` : ""}<span>${esc(ref.name)}</span></span>`).join("")}${message.refs.length > 4 ? `<span class="chat-turn-ref">+${message.refs.length - 4}</span>` : ""}</div>`
          : "";
        const skills = (message.skills || []).length
          ? `<div class="chat-turn-skills">${message.skills.map((s) => `<span class="chat-skill-pill">${esc(s)}</span>`).join("")}</div>`
          : "";
        return `<div class="chat-turn user"><div class="chat-user-card">${refs}${skills}<div class="chat-user-text">${renderMarkdown(message.text)}</div></div></div>`;
      }
      if (message.role === "error") {
        return `<div class="chat-turn error"><div class="chat-error-card">${renderMarkdown(message.text)}</div></div>`;
      }
      if (message.role === "system") {
        return `<div class="chat-turn system" style="text-align:center;font-size:11px;color:var(--muted);padding:6px 0">${esc(message.text)}</div>`;
      }
      if (message.role === "pending") {
        return `<div class="chat-turn assistant"><div class="chat-status-line pending"><span>${esc(message.label || "Thinking…")}</span></div></div>`;
      }
      const metaBits = [];
      if (message.refCount) metaBits.push(`${message.refCount} reference${message.refCount === 1 ? "" : "s"}`);
      if (message.skills?.length) metaBits.push(message.skills.join(", "));
      const writerLabel = message.writer || glyph.label;
      const summaryText = `Drafted with ${writerLabel}${metaBits.length ? ` · ${metaBits.join(" · ")}` : ""}`;
      const detailLines = [
        `<span>Writer: ${esc(writerLabel)}</span>`,
        message.refCount ? `<span>References read: ${message.refCount}</span>` : "",
        message.skills?.length ? `<span>Skills: ${esc(message.skills.join(", "))}</span>` : "",
      ].filter(Boolean).join("");
      const disclosure = `<details class="chat-disclosure"><summary><span>${esc(summaryText)}</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></summary><div class="chat-disclosure-body">${detailLines}</div></details>`;
      const promptCard = isRealPrompt(message.prompt) ? `<div class="chat-prompt">
        <div class="chat-prompt-head"><span>Prompt</span>
          <span class="chat-prompt-actions">
            <button type="button" data-copy="${index}">Copy</button>
            <button type="button" data-edit="${index}">${message._editing ? "Cancel" : "Edit"}</button>
            <button type="button" data-export="${index}" title="Export prompt and references">Export</button>
            ${useButtonHtml(message, index)}
          </span>
        </div>
        ${message._editing
          ? `<div class="chat-prompt-editor"><textarea class="chat-prompt-edit" rows="5" data-edit-box="${index}">${esc(message.prompt)}</textarea><div class="chat-prompt-editor-foot"><button type="button" class="button primary small" data-save-edit="${index}">Save &amp; use</button></div></div>`
          : `<pre>${esc(message.prompt)}</pre>`}
        ${message._note ? `<div class="chat-prompt-note">${esc(message._note)}</div>` : ""}
      </div>` : "";
      const footer = message.text
        ? `<div class="chat-turn-foot"><button type="button" data-copy-reply="${index}">Copy reply</button><span>${esc(writerLabel)}</span></div>`
        : "";
      return `<div class="chat-turn assistant">${disclosure}${message.text ? `<div class="chat-prose">${renderMarkdown(message.text)}</div>` : ""}${promptCard}${footer}</div>`;
    }).join("");
    log.querySelectorAll("[data-edit]").forEach((button) => button.addEventListener("click", () => {
      const msg = chat.messages[Number(button.dataset.edit)];
      if (!msg) return;
      msg._editing = !msg._editing;
      renderChat();
      if (msg._editing) log.querySelector(`[data-edit-box="${button.dataset.edit}"]`)?.focus();
    }));
    log.querySelectorAll("[data-save-edit]").forEach((button) => button.addEventListener("click", () => {
      const idx = Number(button.dataset.saveEdit);
      const msg = chat.messages[idx];
      const box = log.querySelector(`[data-edit-box="${idx}"]`);
      if (!msg || !box) return;
      msg.prompt = box.value.trim() || msg.prompt;
      msg._editing = false;
      useChatPrompt(msg, { quiet: true, node: true });
    }));
    log.querySelectorAll("[data-use]").forEach((button) => button.addEventListener("click", () => useChatPrompt(chat.messages[Number(button.dataset.use)], { node: true, quiet: true })));
    log.querySelectorAll("[data-copy]").forEach((button) => button.addEventListener("click", () => { A.copyTextToClipboard(chat.messages[Number(button.dataset.copy)].prompt); toast("Prompt copied", { timeout: 1200 }); }));
    log.querySelectorAll("[data-copy-reply]").forEach((button) => button.addEventListener("click", () => {
      const msg = chat.messages[Number(button.dataset.copyReply)];
      if (msg?.text) { A.copyTextToClipboard(msg.text); toast("Reply copied", { timeout: 1200 }); }
    }));
    log.querySelectorAll("[data-export]").forEach((button) => button.addEventListener("click", () => {
      const msg = chat.messages[Number(button.dataset.export)];
      useChatPrompt(msg, { quiet: true, noFocus: true });
      A.exportPackage();
    }));
    log.querySelectorAll("[data-undo-use]").forEach((button) => button.addEventListener("click", () => undoChatUse(chat.messages[Number(button.dataset.undoUse)])));
    log.scrollTop = log.scrollHeight;
    updateChatScrollButton();
  }
  // Chat follow-ups attach ONLY references manually dragged into the chat panel (never bottom bar refs).
  function chatSources(chat = chatState()) {
    const { assets, annotations, kept } = pruneManualRefs(ui.chatManualRefs);
    ui.chatManualRefs = kept;
    // In the Nodes view the selected image/video nodes are the references.
    for (const id of nodeSelectedAssetIds()) {
      const asset = A.findAsset(id);
      if (!asset || (asset.type !== "image" && asset.type !== "video") || ui.chatNodeExcluded.has(id) || assets.some((a) => a.id === id) || annotations.some((a) => a.asset.id === id)) continue;
      assets.push(asset);
    }
    const items = expandAssetItems(assets, annotations);
    return items.length ? assignThreadHandles(items, chat?.refRegistry || []) : [];
  }
  function useButtonHtml(message, index) {
    const state = message.applied;
    const label = state === "bar" ? "In bar" : state === "graph" ? "In graph" : "";
    if (!label) return `<button type="button" class="primary" data-use="${index}">Use</button>`;
    const undo = message._undo && Date.now() < (message._undoUntil || 0) ? `<button type="button" class="chat-use-undo" data-undo-use="${index}">Undo</button>` : "";
    return `${undo}<button type="button" class="chat-use-applied" data-use="${index}" title="Use again">${label} \u2713</button>`;
  }
  function undoChatUse(message) {
    const snap = message?._undo;
    if (!snap) return;
    A.els.objectiveInput.value = snap.text;
    ui.boxAI = snap.boxAI;
    autoGrow();
    refRestore("dock", snap.refs);
    message.applied = false; message._undo = null; message._undoUntil = 0; message._note = "";
    updateComposer(); renderChat();
  }
  const isRealPrompt = (text) => { const t = String(text || "").trim(); return t.length >= 20 || t.split(/\s+/).length >= 3; };
  function useChatPrompt(message, { quiet = false, node = false, noFocus = false } = {}) {
    if (!message?.prompt) return;
    const kind = message.kind || ui.kind;
    const chat = (message.threadId && chatStoreState().threads.find((t) => t.id === message.threadId)) || chatState();
    const registrySources = resolveThreadRegistrySources(chat);
    const specFallback = resolveSourceSpecs(message.sourceSpecs) || [];
    let cited = filterSourcesReferencedInPrompt(message.prompt, registrySources);
    if (!cited.length && specFallback.length) cited = assignThreadHandles(specFallback, []);
    // Skip anything that is no longer on this canvas (deleted asset or annotation).
    if (kind === "3d") cited = cited.filter((s) => s.asset?.type === "image");
    const total = new Set(cited.map((s) => s.key)).size;
    cited = cited.filter((s) => s.asset && A.findAsset(s.asset.id) && (!s.annotation || (A.findAsset(s.asset.id).annotations || []).some((n) => n.id === s.annotation.id)));
    const handleNum = (s) => Number(String(s.refName || "").match(/\d+/)?.[0]) || 999;
    cited = [...cited.filter((s) => !s.isVideo).sort((x, y) => handleNum(x) - handleNum(y)), ...cited.filter((s) => s.isVideo).sort((x, y) => handleNum(x) - handleNum(y))];
    // resolveThreadRegistrySources already dropped deleted assets, so count those from the raw registry.
    const gone = (chat.refRegistry || []).filter((e) => e?.refName && promptCitesSource(message.prompt, e)).filter((e) => {
      const asset = A.findAsset(e.assetId);
      return !asset || (e.annotationId && !(asset.annotations || []).some((n) => n.id === e.annotationId));
    }).length;
    const missing = Math.max(gone, total - cited.length);
    const markApplied = (state) => chatState().messages.forEach((m) => { if (m.role === "assistant") m.applied = m === message ? state : false; });
    const noteFor = (count, extra = "") => [count ? `${count} reference${count === 1 ? "" : "s"} no longer on the canvas` : "", extra].filter(Boolean).join(" \u00b7 ");
    if (node && inNodesView() && window.AICanvasNodes?.usePrompt) {
      const assetIds = [...new Set(cited.map((s) => s.asset.id))];
      const result = window.AICanvasNodes.usePrompt(message.prompt, { assetIds, kind, messageId: message.id || (message.id = `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`) });
      markApplied("graph");
      message._undo = null;
      message._note = noteFor(missing, result?.trimmed ? `Using ${Math.max(0, assetIds.length - result.trimmed)} of ${assetIds.length} references` : "");
      saveChat(); renderChat();
      return;
    }
    if (kind !== ui.kind) setKind(kind);
    const previousText = A.els.objectiveInput.value;
    const previousAI = ui.boxAI;
    const previousRefs = refSnap("dock");
    const hadOther = Boolean(previousText.trim() && previousText !== message.prompt) || previousRefs.manual.length > 0;
    // A chat prompt carries its own references: don't let a selected result turn it into an edit.
    ui.threadOverride = null;
    if (threadParent()) A.selectIds([], []);
    A.els.objectiveInput.value = message.prompt;
    autoGrow();
    ui.manualRefs = cited.map((s) => (s.annotation ? { assetId: s.asset.id, annotationId: s.annotation.id } : { assetId: s.asset.id }));
    ui.excludedRefKeys = new Set();
    refsAfterChange("dock");
    ui.boxAI = {
      writer: message.writer,
      refs: sourcesKey(cited, kind),
      text: message.prompt,
      session: chat.session,
      threadId: chat.id,
      sources: cited,
      sourceSpecs: serializeSources(cited),
      kind,
    };
    A.setDraft(message.prompt, { provider: message.writer, model: message.writer });
    markApplied("bar");
    message._undo = hadOther ? { text: previousText, boxAI: previousAI, refs: previousRefs } : null;
    message._undoUntil = hadOther ? Date.now() + 6000 : 0;
    message._note = noteFor(missing);
    if (hadOther) setTimeout(() => { if (message._undo && Date.now() >= (message._undoUntil || 0)) renderChat(); }, 6100);
    saveChat(); renderChat(); updateComposer();
    if (!noFocus) { const input = A.els.objectiveInput; input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
  }
  function extractPromptFromSummary(summary) {
    const raw = String(summary || "").trim();
    if (!raw) return "";
    const fenced = raw.match(/(?:^|\n)```(?:prompt|text|markdown)?\s*\n([\s\S]{15,}?)\n```/i);
    if (fenced?.[1]?.trim()) return fenced[1].trim();
    const headed = raw.match(/(?:^|\n)(?:\*\*|#{1,3}\s*)(?:Updated\s+)?(?:Final\s+)?Prompt(?:\*\*)?\s*:?\s*\n+([\s\S]+?)(?=\n+(?:\*\*|#{1,3}\s)|\n{2,}(?:What changed|Options|Notes?)\b|$)/i);
    if (headed?.[1]?.trim()) return headed[1].trim().replace(/^["'`]|["'`]$/g, "").trim();
    return "";
  }
  function chatObjective(text, chat, current, newSources = [], threadSources = []) {
    newSources = newSources || []; threadSources = threadSources || [];
    const resumable = RESUMABLE.has(A.els.providerInput.value) && chat.session;
    const history = resumable ? "" : chat.messages.filter((m) => m.role === "user" || m.role === "assistant").slice(-12)
      .map((m) => m.role === "user" ? `USER: ${m.text}` : `YOU: ${m.text || ""}${m.prompt ? `\n[prompt you wrote]\n${m.prompt}` : ""}`).join("\n\n");
    return [
      "You are chatting with the user in the side panel of AI Canvas, a visual canvas for image, video and 3D generation. You help them get the best prompt.",
      "CRITICAL OUTPUT CONTRACT: Always respond with valid JSON matching the schema (`summary` and `finalPrompt`). "
        + "Put your conversational reply in `summary` (natural, crisp Markdown — start with one short sentence, then brief bullet points under **What changed** or **Options** when refining). Do NOT put the prompt only inside `summary`. "
        + "Whenever your reply writes, fixes, proposes, or refines a generation prompt, ALWAYS put the full ready-to-run prompt text in `finalPrompt` (this populates the user's Prompt Bar automatically). "
        + "Only leave `finalPrompt` unchanged (equal to CURRENT PROMPT, or empty string if none) if the user strictly asked a non-editing question.",
      `Output type: ${KIND_LABEL[ui.kind]}.`,
      history ? `CONVERSATION SO FAR:\n${history}` : "",
      current ? `CURRENT PROMPT IN THE BAR (may include the user's own edits; keep them unless asked otherwise):\n${current}` : "The prompt bar is empty.",
      threadSources.length ? `REFERENCES IN THIS THREAD (preserve these exact @-handles in finalPrompt for any reference still used; omit a handle if the user asks to drop it): ${threadSources.map((s) => `${s.refName} (${s.exportFilename || s.refName})`).join(", ")}.` : "",
      !newSources.length && !threadSources.length ? "No reference images are attached to this conversation: work from the words alone and do not use @-handles or mention references." : "",
      newSources.length ? "NEWLY ATTACHED REFERENCES IN THIS MESSAGE (incorporate as requested; each cropped image already shows only the marked region):\n" + newSources.map((source) => `${source.refName}${source.isCrop ? " (cropped region only)" : ""}: ${source.note}`).join("\n") : "",
      `USER'S MESSAGE:\n${text}`,
    ].filter(Boolean).join("\n\n");
  }
  // Sent with every resumed turn so the server can seed a fresh session if the old one has expired.
  function resumeTranscript(chat, current, threadSources) {
    const turns = chat.messages.filter((m) => m.role === "user" || m.role === "assistant").slice(0, -1).slice(-20)
      .map((m) => m.role === "user" ? `USER: ${m.text}` : `YOU: ${m.text || ""}`).join("\n\n");
    const prompts = chat.messages.filter((m) => m.role === "assistant" && m.prompt).slice(-3).map((m) => m.prompt);
    return [
      turns ? `LAST TURNS:\n${turns}` : "",
      prompts.length ? `PROMPTS YOU WROTE (latest last):\n${prompts.map((p, i) => `${i + 1}. ${p}`).join("\n")}` : "",
      current ? `CURRENT PROMPT IN THE BAR:\n${current}` : "",
      threadSources.length ? `REFERENCE NOTES:\n${threadSources.map((s) => `${s.refName}: ${s.note}`).join("\n")}` : "",
    ].filter(Boolean).join("\n\n");
  }
  async function sendChat(text) {
    text = String(text || "").trim();
    const chat = chatState();
    const newSources = chatSources(chat);
    const extraSkillIds = [...ui.chatSkills];
    if ((!text && !extraSkillIds.length && !newSources.length) || ui.chatBusy) return;
    if (!writerReady()) { toast("Choose a prompt writer", { tone: "error", action: { label: "Open settings", run: () => openSettings("claude") } }); return; }
    if (!text) text = newSources.length ? "Incorporate the newly attached references into the prompt." : "Apply these skill rules to write or refine the prompt.";
    ui.chatSkills = [];
    ui.chatManualRefs = [];
    nodeSelectedAssetIds().forEach((id) => ui.chatNodeExcluded.add(id));
    chatAttSignature = "";
    const current = A.els.objectiveInput.value.trim();
    if (newSources.length) registerThreadSources(chat, newSources);
    const threadSources = resolveThreadRegistrySources(chat);
    const skillNames = [...new Set([...ui.pinnedSkills, ...extraSkillIds])]
      .map((id) => ui.skills.find((s) => s.id === id)?.name)
      .filter(Boolean);
    chat.messages.push(
      { role: "user", text, refs: snapshotTurnRefs(newSources), skills: skillNames, at: Date.now() },
      { role: "pending", label: `${writerName()} is thinking…` }
    );
    ui.chatBusy = true;
    const input = $("#chatInput");
    if (input) { input.value = ""; input.style.height = "auto"; }
    closeSlashMenu();
    renderChat();
    syncWriterStopUI();
    try {
      const written = await runWriter({ brief: text, sources: newSources, kind: ui.kind, session: chat.session,
        objective: chatObjective(text, chat, current, newSources, threadSources), withSummary: true, extraSkillIds,
        transcript: chat.session ? resumeTranscript(chat, current, threadSources) : "" });
      chat.messages = chat.messages.filter((m) => m.role !== "pending");
      if (written.sessionReset) chat.messages.push({ role: "system", text: "Continued in a new session", at: Date.now() });
      chat.session = written.session || chat.session;
      chat.refs = sourcesKey(threadSources, ui.kind);
      const promptOut = String(written.prompt || "").trim() || extractPromptFromSummary(written.summary);
      const changed = Boolean(promptOut && promptOut !== current);
      // An unchanged echo of the bar, or a fragment, is not a new prompt: the reply text says why.
      const hasPrompt = Boolean(promptOut && promptOut !== current && isRealPrompt(promptOut));
      const latestThreadSources = resolveThreadRegistrySources(chat);
      const cited = hasPrompt ? filterSourcesReferencedInPrompt(promptOut, latestThreadSources) : [];
      const sourceSpecs = serializeSources(cited);
      const message = {
        role: "assistant",
        text: written.summary || (hasPrompt ? "Here's your updated prompt." : "No change to the prompt."),
        prompt: hasPrompt ? promptOut : "",
        writer: written.writer,
        skills: written.skillNames,
        refCount: newSources.length,
        sourceSpecs,
        threadId: chat.id,
        kind: ui.kind,
        applied: false,
        id: `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
        at: Date.now(),
      };
      chat.messages.push(message);
      saveChat();
      if (ui.boxAI) ui.boxAI.session = chat.session;
    } catch (error) {
      chat.messages = chat.messages.filter((m) => m.role !== "pending");
      if (isStoppedError(error)) {
        if (input && !input.value.trim()) input.value = text;
        saveChat();
        toast("Stopped prompt writer", { timeout: 1800 });
      } else {
        chat.messages.push({ role: "error", text: humanError(error.message) });
        saveChat();
      }
    } finally {
      ui.chatBusy = false;
      renderChat();
      syncWriterStopUI();
      $("#chatInput")?.focus();
    }
  }
  // Get prompt / MCP joins the same conversation.
  function chatRecord(text, prompt, writer, session, extra = {}) {
    const chat = chatState();
    if (session) chat.session = session;
    chat.messages.push(
      { role: "user", text: text || "Write a prompt.", refs: extra.refs || [], skills: extra.skills || [], at: Date.now() },
      { role: "assistant", text: extra.summary || "", prompt, writer, skills: extra.skills || [], applied: true, at: Date.now() }
    );
    saveChat();
    renderChat();
  }
  function openChat(prefill = "") {
    openDrawer("chat");
    renderChat();
    if (prefill) $("#chatInput").value = prefill;
    setTimeout(() => $("#chatInput").focus(), 50);
  }

  // ------------------------------------------------------------------ threads
  function takeById(id) { return ui.takes.find((take) => take.id === id) || null; }
  function threadParent() {
    if (ui.threadOverride) return ui.threadOverride;
    const selected = A.getSelectedAssets();
    if (selected.length !== 1 || A.getSelectedAnnotations().length) return null;
    const asset = selected[0];
    if (!asset.generation) return null;
    const take = takeById(asset.generation.takeId);
    return { id: take?.id || asset.generation.takeId || asset.id, kind: take?.kind || (asset.type === "video" ? "video" : asset.modelSrc ? "3d" : "image"),
      finalPrompt: take?.finalPrompt || take?.prompt || asset.generation.prompt || "", brief: take?.brief || "",
      model: take?.modelLabel || asset.generation.model, asset, thumb: asset.src, writerSession: take?.writerSession || null };
  }
  function threadChain(take) {
    const chain = [];
    const seen = new Set();
    for (let current = take; current && !seen.has(current.id); current = takeById(current.parentTakeId)) {
      seen.add(current.id);
      chain.unshift(current);
    }
    return chain;
  }
  function continueFrom(take) {
    const asset = take.assetId && A.findAsset(take.assetId);
    if (asset) { ui.threadOverride = null; A.selectItem({ type: "asset", assetId: asset.id }); A.focusCanvasAsset(asset); }
    else ui.threadOverride = { id: take.id, kind: take.kind, finalPrompt: take.finalPrompt || take.prompt, brief: take.brief, model: take.modelLabel, thumb: take.thumb };
    A.els.objectiveInput.value = "";
    autoGrow();
    A.els.objectiveInput.focus();
    updateComposer();
  }
  function renderThread(take) {
    const view = $("#threadView");
    if (!take) { view.hidden = true; return; }
    const chain = threadChain(take);
    view.hidden = false;
    view.innerHTML = `<div class="thread-head"><strong>Thread · ${chain.length} step${chain.length === 1 ? "" : "s"}</strong><button class="dock-x" type="button" data-thread-close aria-label="Close thread">×</button></div>`;
    chain.forEach((step) => {
      const block = document.createElement("div");
      block.className = "thread-step";
      const media = step.status === "done" && step.thumb ? (step.kind === "video" ? `<video src="${esc(step.thumb)}" muted preload="metadata"></video>` : `<img src="${esc(step.thumb)}" alt="" />`) : "";
      block.innerHTML = `${step.brief ? `<div class="bubble you">${esc(step.brief)}</div>` : ""}
        <details class="bubble ai"><summary><span>✦ ${esc(step.writer ? `Prompt by ${step.writer}` : "Prompt (your words + notes)")}</span></summary><p>${esc(step.finalPrompt || step.prompt || "")}</p></details>
        <div class="bubble result">${media || `<span class="muted">${step.status === "failed" ? esc(humanError(step.error)) : "Creating…"}</span>`}
          <div class="thread-actions"><span>${esc(step.modelLabel || "")}</span><button class="text-button" type="button" data-continue>Continue from here</button><button class="text-button" type="button" data-copy>Copy prompt</button></div></div>`;
      block.querySelector("[data-continue]").addEventListener("click", () => continueFrom(step));
      block.querySelector("[data-copy]").addEventListener("click", async () => { await A.copyTextToClipboard(step.finalPrompt || step.prompt || ""); toast("Prompt copied", { tone: "success", timeout: 2000 }); });
      view.append(block);
    });
    view.querySelector("[data-thread-close]").addEventListener("click", () => { view.hidden = true; ui.threadShown = null; });
    ui.threadShown = take.id;
  }

  // ------------------------------------------------------------------ runs (server-owned ledger) and History
  // The server writes runs.json while it generates; this side only reads it, reconciles the canvas with it,
  // ui.takes stays as the in-memory thread model for this session only.
  const RUN_STALE_MS = 20 * 60 * 1000;
  const runsUi = { project: null, runs: [], filter: "all", timer: null, pending: new Set(), mine: new Set(), placing: new Set() };
  runsUi.hidden = new Set(); // cloud runs the user stopped waiting for: no pending card, result still lands via reconcile
  // Live runs started from this page (prompt bar + nodes): the one place Stop works from.
  const liveRuns = new Map(); // runId -> { local, controller, stopping, stopped, requested }
  function runBegin(id, { local = false } = {}) {
    const entry = { local, controller: new AbortController(), stopping: false, stopped: false, requested: false };
    liveRuns.set(id, entry);
    runsUi.mine.add(id);
    runsChanged();
    return entry;
  }
  function runEnd(id) {
    if (liveRuns.delete(id)) runsChanged();
  }
  const stoppedError = () => Object.assign(new Error("Stopped"), { name: "StoppedError", stopped: true });
  function runsChanged() {
    const button = $("#studioCreateButton");
    if (button) {
      const active = liveRuns.size > 0;
      button.classList.toggle("is-stop", active);
      const label = $("#studioCreateLabel");
      if (label) label.textContent = active ? "■ Stop" : "Generate";
      const kbd = button.querySelector("kbd");
      if (kbd) kbd.hidden = active;
    }
    comfyChipSync();
    window.dispatchEvent(new CustomEvent("aicanvas:runs"));
  }
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  async function stopRun(id) {
    const entry = liveRuns.get(id);
    if (!entry) { A?.removePendingPreview(id); runsUi.pending.delete(id); return false; }
    if (entry.stopping) return true;
    entry.stopping = true;
    entry.stopped = true;
    const projectId = A.state.currentProject?.id;
    if (entry.local) {
      for (let attempt = 0; attempt < (entry.requested ? 4 : 1); attempt += 1) {
        try {
          const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/runs/${encodeURIComponent(id)}/cancel`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
          if (response.ok) break;
        } catch { break; }
        await sleep(400); // the server may not have registered the run yet
      }
      toastCoalesced("stopped", (n) => (n > 1 ? `Stopped ${n} runs` : "Stopped"), { timeout: 1800 });
    } else {
      runsUi.mine.delete(id);
      runsUi.hidden.add(id);
      toastCoalesced("cloud-stop", () => "Can't stop a cloud job — it finishes in the background", { timeout: 3500 });
    }
    entry.controller.abort();
    A.removePendingPreview(id);
    runsUi.pending.delete(id);
    return true;
  }
  async function stopAllRuns() {
    await Promise.all([...liveRuns.keys()].map((id) => stopRun(id)));
  }
  const isLiveRun = (run) => run.status === "running" && Date.now() - (run.startedAt || 0) < RUN_STALE_MS;
  const isStaleRun = (run) => run.status === "running" && !isLiveRun(run);
  const seenKey = (id) => `aiCanvasRunsSeen:${id}`;

  function syncProjectRuns() {
    const id = A?.state.currentProject?.id || null;
    if (id === runsUi.project || A.state.projectSwitching) return;
    runsUi.project = id;
    ui.takes = [];
    runsUi.runs = [];
    clearTimeout(runsUi.timer);
    runsUi.pending.forEach((key) => A.removePendingPreview(key));
    runsUi.pending.clear();
    runsUi.mine.clear();
    if (ui.chatStore?.project !== (id || "none")) renderChat();
    if (id) refreshRuns(id);
  }
  async function refreshRuns(id) {
    let data = null;
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(id)}/data/runs`, { cache: "no-store" });
      data = response.ok ? await response.json() : null;
    } catch { data = null; }
    if (runsUi.project !== id) return;
    clearTimeout(runsUi.timer);
    if (data) {
      runsUi.runs = (Array.isArray(data.runs) ? data.runs : []).filter((run) => run && run.id);
      reconcileRuns(id);
    }
    if (runsUi.runs.some(isLiveRun) || ui.takes.some((take) => take.status === "running")) runsUi.timer = setTimeout(() => refreshRuns(id), 3000);
  }
  function runAsset(run) {
    const file = run.result?.sourceFile;
    return A.state.assets.find((asset) => asset.generation?.runId === run.id || (file && (asset.sourceFile === file || asset.modelFile === file))) || null;
  }
  function markRunSeen(id, runId) {
    const seen = store.get(seenKey(id), []);
    if (!seen.includes(runId)) store.set(seenKey(id), [runId, ...seen].slice(0, 400));
  }
  function reconcileRuns(id) {
    const seen = new Set(store.get(seenKey(id), []));
    for (const run of runsUi.runs) {
      if (runsUi.mine.has(run.id)) continue; // this page is generating it and will place it itself
      if (run.status === "cancelled") { A.removePendingPreview(run.id); runsUi.pending.delete(run.id); continue; }
      if (isLiveRun(run)) {
        if (runsUi.hidden.has(run.id)) continue;
        if (runsUi.pending.has(run.id) || A.state.pendingPreviews.has(run.id)) continue;
        const anchor = (run.referenceAssetIds || []).map((ref) => A.findAsset(ref)).find(Boolean) || null;
        const size = previewSizeForAspect(run.params?.aspectRatio || "", run.kind, anchor);
        const spot = A.findFreeCanvasSpot({ width: size.width, height: size.height, anchor, preferredSide: "right", gap: 32 });
        A.createPendingPreview(run.id, run.modelLabel || "Generating", { badge: run.kind === "video" ? "VIDEO" : run.kind === "3d" ? "3D MODEL" : "IMAGE",
          label: "Generating…", x: spot.x, y: spot.y, width: spot.width, height: spot.height, sourceSrc: anchor?.src,
          stoppable: true, local: run.provider === "comfy" });
        runsUi.pending.add(run.id);
        continue;
      }
      if (isStaleRun(run) && runsUi.pending.has(run.id)) { A.removePendingPreview(run.id); runsUi.pending.delete(run.id); }
      if (runsUi.pending.has(run.id) && run.status !== "running") {
        if (run.status === "failed") { A.removePendingPreview(run.id); runsUi.pending.delete(run.id); toast(`${KIND_TITLE[run.kind] || "Run"} didn't finish`, { tone: "error", body: humanError(run.error) }); }
      }
      if (run.status !== "done" || !run.result?.src || runsUi.placing.has(run.id)) continue;
      if (Date.now() - (run.startedAt || 0) > 24 * 3600 * 1000 && !runsUi.pending.has(run.id)) continue; // old history is not re-placed
      if (seen.has(run.id)) { runsUi.pending.delete(run.id); A.removePendingPreview(run.id); continue; }
      if (runAsset(run)) { markRunSeen(id, run.id); runsUi.pending.delete(run.id); A.removePendingPreview(run.id); continue; }
      markRunSeen(id, run.id);
      placeRun(run, id);
    }
  }
  async function placeRun(run, projectId) {
    runsUi.placing.add(run.id);
    try {
      const anchor = (run.referenceAssetIds || []).map((ref) => A.findAsset(ref)).find(Boolean) || null;
      const pending = A.state.pendingPreviews.get(run.id);
      if (A.state.currentProject?.id !== projectId) return;
      const asset = await placeMedia({ ...run.result, kind: run.result.kind || run.kind }, {
        x: pending?.x, y: pending?.y, pendingKey: pending ? run.id : undefined, anchor,
        generation: {
          takeId: run.id,
          runId: run.id,
          kind: run.kind,
          prompt: run.prompt || "",
          model: run.modelLabel || "",
          modelId: run.model || "",
          params: run.params || {},
          mode: run.mode || "",
          referenceAssetIds: run.referenceAssetIds || [],
        } });
      if (asset) toast(`${KIND_TITLE[run.kind] || "Result"} ready`, { tone: "success", body: run.modelLabel || "", action: { label: "Show", run: () => { A.selectItem({ type: "asset", assetId: asset.id }); A.focusCanvasAsset(asset); } } });
    } catch { /* stays in History; Show on canvas can place it again */ }
    finally { A.removePendingPreview(run.id); runsUi.pending.delete(run.id); runsUi.placing.delete(run.id); }
  }

  // ---- cost estimate from VidLab price tables ({"*": n} or keyed by resolution/quality, "+audio", "+video_input")
  function estimateCost(entry, values = {}) {
    if (!entry) return "";
    if (entry.source === "comfy" || entry.provider === "comfy" || entry.provider === "comfyui") return "Local";
    const prices = entry.prices;
    if (!prices || typeof prices !== "object") return "";
    const num = (key) => (typeof prices[key] === "number" && Number.isFinite(prices[key]) ? prices[key] : null);
    const tier = String(values.resolution || values.quality || "").toLowerCase();
    let rate = num("*");
    let exact = rate !== null;
    if (rate === null && tier) {
      const suffix = `${values.videoInput ? "+video_input" : ""}${values.generateAudio === true ? "+audio" : ""}`;
      for (const key of [tier + suffix, tier + (values.videoInput ? "+video_input" : ""), tier + (values.generateAudio === true ? "+audio" : ""), tier]) {
        if (num(key) !== null) { rate = num(key); exact = true; break; }
      }
    }
    if (rate === null) {
      const plain = Object.keys(prices).filter((key) => !key.includes("+") && num(key) !== null).map(num);
      if (!plain.length) return "";
      rate = Math.min(...plain);
    }
    const perSecond = entry.priceUnit === "per_second" || entry.kind === "video";
    const duration = Number(values.duration);
    const amount = rate * (perSecond ? (duration > 0 ? duration : 5) : Math.max(1, Number(values.n || values.count || 1)));
    if (!(amount > 0)) return "";
    const text = `$${amount < 0.1 ? amount.toFixed(3).replace(/0$/, "") : amount.toFixed(2)}`;
    return exact && (!perSecond || duration > 0) ? `≈ ${text}` : `from ${text}`;
  }
  function pickerPriceInfo(entry) {
    if (!entry) return { text: "", title: "" };
    if (entry.source === "comfy" || entry.provider === "comfy" || entry.provider === "comfyui") {
      return { text: "Free · GPU", title: "Runs locally on your GPU ($0)" };
    }
    if (entry.provider === "huggingface") {
      return { text: "Free tier", title: "Uses Hugging Face free credits" };
    }
    if (entry.credits !== undefined && entry.credits !== null && String(entry.credits).trim() !== "") {
      const perSecond = entry.priceUnit === "per_second";
      return {
        text: perSecond ? `${entry.credits} cr/s` : `${entry.credits} cr`,
        title: perSecond ? `${entry.credits} credits per second` : `${entry.credits} credits per generation`,
      };
    }
    const prices = entry.prices;
    if (!prices || typeof prices !== "object") return { text: "", title: "" };
    const num = (key) => (typeof prices[key] === "number" && Number.isFinite(prices[key]) ? prices[key] : null);
    const fmt = (n) => `$${n < 0.1 ? n.toFixed(3).replace(/0$/, "") : n.toFixed(2)}`;
    const perSecond = entry.priceUnit === "per_second" || entry.kind === "video";
    const flat = num("*");
    if (flat !== null && flat > 0) {
      return {
        text: perSecond ? `${fmt(flat)}/s` : fmt(flat),
        title: perSecond ? `${fmt(flat)} per second (≈ ${fmt(flat * 5)} for 5s)` : `${fmt(flat)} per generation`,
      };
    }
    const plain = Object.keys(prices).filter((k) => !k.includes("+") && num(k) !== null).map(num);
    if (!plain.length) return { text: "", title: "" };
    const minRate = Math.min(...plain);
    const maxRate = Math.max(...plain);
    if (!(minRate > 0)) return { text: "", title: "" };
    const same = Math.abs(maxRate - minRate) < 1e-6;
    return {
      text: perSecond ? `${same ? "" : "from "}${fmt(minRate)}/s` : `${same ? "" : "from "}${fmt(minRate)}`,
      title: perSecond
        ? `${same ? fmt(minRate) : `${fmt(minRate)}–${fmt(maxRate)}`}/s (≈ ${fmt(minRate * 5)} for 5s)`
        : `${same ? fmt(minRate) : `${fmt(minRate)}–${fmt(maxRate)}`} depending on quality/resolution`,
    };
  }

  // ---- live price: POST /api/estimate (VidLab quote), shared by the prompt bar and the node inspector.
  // quote(entry, values, mode, {kind, auto, referenceCount, hasEndImage, videoCount, count}) -> Promise<{label, enough, price, total, local, sig}>
  const quoteCache = new Map();
  const money = (n) => `$${n < 0.1 ? n.toFixed(3).replace(/0$/, "") : n.toFixed(2)}`;
  function quoteShape(mode, kind, imageCount) {
    if (kind !== "video") return { referenceCount: imageCount, hasEndImage: false };
    if (mode === "text") return { referenceCount: 0, hasEndImage: false };
    if (mode === "first") return { referenceCount: Math.min(1, imageCount), hasEndImage: false };
    if (mode === "firstlast") return imageCount >= 2 ? { referenceCount: 1, hasEndImage: true } : { referenceCount: Math.min(1, imageCount), hasEndImage: false };
    return { referenceCount: imageCount, hasEndImage: false };
  }
  async function quote(entry, values = {}, mode = "", extras = {}) {
    const none = { label: "", enough: true };
    if (!entry) return none;
    if (entry.source === "comfy" || entry.provider === "comfy" || entry.provider === "comfyui") return { label: "Local", enough: true, local: true };
    if (entry.provider !== "vidlab" || !window.GenParams) return none;
    const kind = extras.kind || entry.kind || ui.kind;
    const options = window.GenParams.toOptions(entry, values, mode || values.mode, kind, { auto: Boolean(extras.auto) });
    const body = { model: entry.id, kind, options, referenceCount: extras.referenceCount || 0, hasEndImage: Boolean(extras.hasEndImage), videoReferenceCount: extras.videoCount || 0 };
    const sig = JSON.stringify(body);
    const hit = quoteCache.get(sig);
    let res;
    if (hit && Date.now() - hit.at < 30000) res = await hit.promise;
    else {
      const promise = fetch("/api/estimate", { method: "POST", headers: { "Content-Type": "application/json" }, body: sig })
        .then((r) => r.json()).catch(() => ({}));
      if (quoteCache.size > 60) quoteCache.clear();
      quoteCache.set(sig, { at: Date.now(), promise });
      res = await promise;
    }
    const mult = kind === "image" ? Math.max(1, Number(extras.count ?? values.count) || 1) : 1;
    if (res?.local) return { label: "Local", enough: true, local: true, sig };
    if (typeof res?.price === "number" && res.price >= 0) {
      const total = res.price * mult;
      const secs = Number(res.estimatedSeconds);
      const keyed = Number.isFinite(secs) || typeof res.enoughCredit === "boolean";
      const eta = Number.isFinite(secs) && secs > 0 ? ` · ~${secs < 90 ? `${Math.round(secs)}s` : `${Math.round(secs / 60)}m`}` : "";
      const enough = res.enoughCredit !== false;
      return { label: `${keyed ? "≈ " : ""}${money(total)}${eta}`, enough, price: res.price, reserved: Number(res.reserved) || 0, total, sig,
        title: enough ? "" : "Not enough VidLab balance" };
    }
    const fallback = estimateCost(entry, { ...options, ...values, resolution: options.resolution, duration: options.duration, generateAudio: options.generateAudio, n: mult });
    return { label: fallback, enough: true, sig };
  }

  function historyRuns() {
    const known = new Set(runsUi.runs.map((run) => run.id));
    const local = ui.takes.filter((take) => take.status === "running" && !known.has(take.id)).map((take) => ({
      id: take.id, status: "running", kind: take.kind, prompt: take.finalPrompt || take.prompt, modelLabel: take.modelLabel,
      model: take.modelChoice, params: { aspectRatio: take.aspectRatio }, startedAt: take.startedAt, referenceAssetIds: take.referenceAssetIds }));
    return [...local, ...runsUi.runs].sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
  }
  function recipeFor(assetId) {
    const asset = A.findAsset(assetId);
    if (!asset) return null;
    const run = runsUi.runs.find((item) => item.id === asset.generation?.runId || (asset.sourceFile && item.result?.sourceFile === asset.sourceFile));
    const gen = asset.generation || null;
    if (!run && !gen) return null;
    return {
      kind: run?.kind || gen?.kind || (asset.type === "video" ? "video" : "image"),
      prompt: run?.prompt || gen?.prompt || "",
      model: run?.model || gen?.modelId || gen?.model || "",
      modelLabel: run?.modelLabel || gen?.model || "",
      params: run?.params || gen?.params || {},
      mode: run?.mode || gen?.mode || "",
      referenceAssetIds: (run?.referenceAssetIds && run.referenceAssetIds.length ? run.referenceAssetIds : gen?.referenceAssetIds) || [],
      runId: run?.id || gen?.runId || "",
    };
  }
  function takeAction(take, action) {
    if (action === "rerun") {
      create({ kind: take.kind, brief: take.brief || "", finalPrompt: take.finalPrompt || take.prompt, writer: take.writer, parent: null, keepText: true,
        model: take.modelChoice || "", modelId: take.modelId, aspectRatio: take.aspectRatio, referenceAssetIds: take.referenceAssetIds });
    }
  }

  function previewSizeForAspect(aspectRatio, kind, anchor) {
    const table = {
      "16:9": { width: 460, height: 260 },
      "9:16": { width: 264, height: 468 },
      "1:1": { width: 360, height: 360 },
      "4:3": { width: 400, height: 300 },
      "3:4": { width: 300, height: 400 },
      "3:2": { width: 420, height: 280 },
      "2:3": { width: 280, height: 420 },
      "21:9": { width: 480, height: 206 },
      "4:5": { width: 320, height: 400 },
      "5:4": { width: 400, height: 320 },
    };
    if (table[aspectRatio]) return table[aspectRatio];
    if (anchor && Number.isFinite(anchor.width) && Number.isFinite(anchor.height) && anchor.width > 0 && anchor.height > 0) {
      const ratio = Math.min(1, 400 / Math.max(anchor.width, anchor.height));
      return {
        width: Math.max(220, Math.round(anchor.width * ratio)),
        height: Math.max(160, Math.round(anchor.height * ratio)),
      };
    }
    return { width: 400, height: kind === "video" ? 236 : 300 };
  }

  // ------------------------------------------------------------------ create
  // options: kind, brief (user words), finalPrompt (skip the writer), referenceAssetIds, anchor, model, modelId,
  //          aspectRatio, parent (thread parent; defaults to the selected generated result)
  async function create(options = {}) {
    if (!A) return;
    closePopover();
    const project = A.state.currentProject;
    if (!project?.id) { toast("Open or create a project first"); return; }
    const kind = options.kind || ui.kind;
    const parent = options.parent === undefined ? threadParent() : options.parent;
    const brief = (options.brief ?? A.els.objectiveInput.value).trim();
    let sources = [];
    let dropped = 0;
    if (options.referenceAssetIds) {
      const explicit = referenceSources({ items: expandAssetItems(options.referenceAssetIds.map((id) => A.findAsset(id)).filter(Boolean)), parent, kind });
      sources = explicit.sources;
      dropped = explicit.dropped;
    } else if (ui.boxAI?.sources?.length && (brief === ui.boxAI.text || /@(?:image|video)\d+\b|\b(?:image|video)\s+\d+\b/i.test(brief))) {
      const thread = (ui.boxAI.threadId && chatStoreState().threads.find((t) => t.id === ui.boxAI.threadId)) || chatState();
      const pool = resolveThreadRegistrySources(thread);
      const cited = filterSourcesReferencedInPrompt(brief, pool.length ? pool : ui.boxAI.sources);
      sources = cited.length ? cited : ui.boxAI.sources;
      // The chips in the bar are the truth: drop cited sources the user removed, add chips they put in.
      const plan = referencePlan().items;
      const itemKey = (item) => `${item.asset.id}:${item.annotation?.id || ""}`;
      const planKeys = new Set(plan.map(itemKey));
      const planAssets = new Set(plan.map((item) => item.asset.id));
      const kept = sources.filter((source) => source.asset && (planKeys.has(itemKey(source)) || (!source.annotation && planAssets.has(source.asset.id))));
      const keptAssets = new Set(kept.filter((source) => !source.annotation).map((source) => source.asset.id));
      const extra = plan.filter((item) => !kept.some((source) => itemKey(source) === itemKey(item)) && !(keptAssets.has(item.asset.id)));
      const asRegistry = kept.map((source) => ({ assetId: source.asset.id, annotationId: source.annotation?.id || null, refName: source.refName, isVideo: source.isVideo }));
      sources = [...kept, ...(extra.length ? assignThreadHandles(extra, [...(Array.isArray(thread.refRegistry) ? thread.refRegistry : []), ...asRegistry]) : [])];
    } else if (options.sourceSpecs?.length) {
      const items = resolveSourceSpecs(options.sourceSpecs) || [];
      const built = referenceSources({ items, parent, kind });
      sources = built.sources;
      dropped = built.dropped;
    } else {
      let items = referencePlan().items;
      if (parent?.asset) items = items.filter(({ asset }) => asset.id !== parent.asset.id);
      if (kind === "3d" && !items.length) {
        const selected3d = A.getSelectedAssets().filter((asset) => asset.type === "image");
        if (selected3d.length) items = expandAssetItems(selected3d);
      }
      const built = referenceSources({ items, parent, kind });
      sources = built.sources;
      dropped = built.dropped;
    }
    if (parent?.asset) sources = sources.filter((source) => source.asset?.id !== parent.asset.id);
    const model = options.model ?? $("#modelSelect").value;
    const entry = (!model || model === "auto") ? null : catalogFor(kind).find((e) => e.id === model);
    if (!entry) {
      toast("Select a model first", {
        tone: "error",
        body: `Pick a ${KIND_LABEL[kind]} model in the bar before generating.`,
        action: { label: "Pick model", run: () => openModelPicker() },
      });
      return;
    }
    if (entry && !isAvailable(entry)) {
      toast(`${entry.label} needs a ${connectionName(entry.provider)} key`, { tone: "error", action: { label: "Add key", run: () => openSettings("connections") } });
      return;
    }
    if (entry.promptOptional && !sources.length && !options.referenceAssetIds) {
      const selectedMatch = A.getSelectedAssets().filter((asset) => asset.type === (kind === "3d" ? "image" : kind));
      if (selectedMatch.length) {
        const builtSel = referenceSources({ items: expandAssetItems(selectedMatch), parent, kind });
        sources = builtSel.sources;
        dropped += builtSel.dropped;
      }
    }
    if (kind === "3d" && !sources.length) { toast("Attach or select an image to turn into 3D", { body: "Drag an image into the prompt bar or click one on the canvas, then press Generate." }); return; }
    if (entry.promptOptional && !sources.length) {
      toast(`Attach or select ${kind === "video" ? "a video" : "an image"} for ${prettyModelName(entry) || entry.label}`, {
        body: `Click or drag ${kind === "video" ? "a video" : "an image"} reference, then run again.`,
      });
      return;
    }
    if (kind !== "3d" && !entry.promptOptional && !brief && !options.finalPrompt) {
      toast(parent ? "Say what to change" : "Describe what you want first", { body: parent ? "For example: “make it night” or “close-up, softer light”." : "One line is enough. Try: “a glass perfume bottle on wet black stone, rim light”." });
      A.els.objectiveInput.focus();
      return;
    }
    const modelId = options.modelId ?? (entry?.needsModelId ? $("#modelIdInput").value.trim() : "");
    if (entry?.needsModelId && !modelId) { toast("Enter the model ID", { body: "Type it in the box next to the model picker." }); $("#modelIdInput").focus(); return; }
    // Apply live model schema limits automatically before sending
    const refLimits = modelRefLimits(entry, kind);
    const rawImgs = sources.filter((s) => !s.isVideo);
    const rawVids = sources.filter((s) => s.isVideo);
    const capImgs = kind === "3d" ? rawImgs.slice(0, 1) : rawImgs.slice(0, refLimits.imagesMax);
    const capVids = kind === "video" ? rawVids.slice(0, refLimits.videosMax) : [];
    const schemaDropped = (rawImgs.length - capImgs.length) + (rawVids.length - capVids.length);
    if (schemaDropped > 0) {
      sources = [...capImgs, ...capVids];
      dropped += schemaDropped;
    }
    if (dropped) {
      const mName = entry?.label || KIND_TITLE[kind];
      toast(`Using ${sources.length} reference${sources.length === 1 ? "" : "s"} (${mName} limit)`, {
        body: refLimits.summary ? `${refLimits.summary} · ${dropped} extra skipped` : `${dropped} extra skipped`,
      });
    }

    const anchor = options.anchor || parent?.asset || sources.find((source) => source.asset)?.asset || A.getSelectedAssets()[0] || null;
    ui.genSources = sources;
    const gctx = genCtx(sources, { kind, chosen: model === "auto" ? null : entry || null, entry });
    const genOpts = gctx && entry ? genOptionsFor(gctx) : {};
    const aspectRatio = options.aspectRatio ?? genOpts.aspectRatio ?? $("#aspectSelect").value;
    const count = kind === "3d" ? 1 : Math.max(1, Math.min(4, Number(options.count ?? gctx?.values.count ?? ui.count ?? 1)));
    const label = count > 1 ? `${count} ${KIND_LABEL[kind]}s` : KIND_LABEL[kind];
    const busy = toast(`Creating ${label}`, { tone: "busy", body: "Preparing references…" });
    const startedAt = Date.now();
    // Place each pending card in its own free side-by-side canvas slot (with or without an anchor).
    const previewSize = previewSizeForAspect(aspectRatio, kind, anchor);
    const reserved = [];
    const kindBadge = kind === "video" ? "VIDEO" : kind === "3d" ? "3D MODEL" : "IMAGE";
    const takes = Array.from({ length: count }, (_, index) => {
      const take = { id: `take-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}${index}`, kind, brief, prompt: brief, finalPrompt: "",
        parentTakeId: parent?.id || null, modelChoice: model, modelId, modelLabel: entry?.label || "Auto", aspectRatio, status: "running",
        startedAt, referenceAssetIds: sources.filter((source) => source.asset).map((source) => source.asset.id), batch: count > 1 ? `${index + 1}/${count}` : null };
      const position = A.findFreeCanvasSpot({
        width: previewSize.width,
        height: previewSize.height,
        anchor,
        preferredSide: "right",
        reserved,
        gap: 32,
      });
      reserved.push({ x: position.x, y: position.y, width: position.width, height: position.height });
      A.createPendingPreview(take.id, `${entry ? entry.label : "Auto"}${count > 1 ? ` · ${index + 1}/${count}` : ""}`, {
        badge: kindBadge,
        label: "Preparing references…",
        x: position.x,
        y: position.y,
        width: position.width,
        height: position.height,
        sourceSrc: anchor?.src,
        stoppable: true,
        local: entry?.provider === "comfyui",
      });
      ui.takes.unshift(take);
      runBegin(take.id, { local: entry?.provider === "comfyui" });
      return take;
    });
    if (runsUi.project) setTimeout(() => refreshRuns(runsUi.project), 1500);

    // 1 · Writer runs once: words + notes + references → one prompt (skipped for 3D and explicit prompts).
    let composed = { prompt: options.finalPrompt || "", writer: options.writer || null, session: options.writerSession || null };
    try {
      // Text the writer already wrote (Get prompt or Claude) is sent as-is: never rewritten twice.
      if (!composed.prompt && ui.boxAI && brief && !options.brief) composed = { prompt: brief, writer: ui.boxAI.writer, session: ui.boxAI.session || null };
      if (!composed.prompt && kind !== "3d" && !(entry?.promptOptional && !brief)) {
        takes.forEach((take) => A.updatePendingPreview(take.id, "Writing the prompt…"));
        const primarySignal = liveRuns.get(takes[0]?.id)?.controller?.signal;
        composed = await composePrompt({ brief, sources, parent, kind, busy, signal: primarySignal });
      }
    } catch (error) {
      if (isStoppedError(error)) {
        takes.forEach((take) => { Object.assign(take, { status: "stopped", stopped: true }); A.removePendingPreview(take.id); runEnd(take.id); });
        busy.close(); updateComposer(); return;
      }
      composed = { prompt: brief, writer: null };
    }
    takes.forEach((take) => Object.assign(take, { finalPrompt: composed.prompt, writer: composed.writer, writerSession: composed.session || parent?.writerSession || null }));
    busy.update({ tone: "busy", title: `Creating ${label}`, body: `${entry?.label || "Auto"}${sources.length ? ` · ${sources.length} reference${sources.length === 1 ? "" : "s"}` : ""}${composed.writer ? ` · prompt by ${composed.writer}` : ""}` });

    // 2 · Generator: the same prompt + references, once per result, in parallel.
    const references = [];
    const videoReferences = [];
    try {
      for (const source of sources) {
        if (source.isVideo && kind === "video") videoReferences.push({ name: source.refName, sourceFile: source.asset.sourceFile });
        else references.push({ name: source.refName, imageDataUrl: await sourceImage(source, 2048) });
      }
    } catch (error) {
      takes.forEach((take) => { Object.assign(take, { status: take.stopped ? "stopped" : "failed", error: humanError(error.message) }); A.removePendingPreview(take.id); runEnd(take.id); });
      if (takes.every((take) => take.status === "stopped")) { busy.close(); updateComposer(); return; }
      busy.update({ tone: "error", title: "Couldn't read a reference", body: humanError(error.message) });
      updateComposer();
      return;
    }
    let done = 0;
    const placed = [];
    async function runOne(take) {
      const live = liveRuns.get(take.id);
      try {
        if (!live || live.stopped) throw stoppedError();
        A.updatePendingPreview(take.id, entry ? `Generating with ${entry.label}…` : "Generating…");
        const isComfy = entry?.provider === "comfyui";
        const endpoint = isComfy
          ? `/api/projects/${encodeURIComponent(project.id)}/comfy/run`
          : `/api/projects/${encodeURIComponent(project.id)}/generate`;
        let sendRefs = references;
        let endImage = "";
        if (kind === "video" && gctx && gctx.caps.modes.length > 1) {
          const mode = gctx.values.mode;
          if (mode === "text") sendRefs = [];
          else if (mode === "first") sendRefs = references.slice(0, 1);
          else if (mode === "firstlast" && references.length >= 2) {
            const [start, end] = ui.frameSwap ? [references[1], references[0]] : [references[0], references[1]];
            sendRefs = [start];
            endImage = end.imageDataUrl;
          }
        }
        const shape = quoteShape(gctx?.values.mode, kind, references.length);
        const quoted = !isComfy && ui.quote && gctx?.entry?.id === entry?.id && ui.quote.price > 0
          && ui.quote.sig === JSON.stringify([entry?.id || "", kind, genOpts, gctx.values.count, shape, videoReferences.length])
          // a safety cap, not the exact price: VidLab's own reserve, else the quote + 25%, so small price moves never fail a run
          ? (ui.quote.reserved > ui.quote.price ? ui.quote.reserved : Math.ceil(ui.quote.price * 125) / 100) : 0;
        const reqBody = isComfy
          ? { workflowId: entry.workflowId, prompt: composed.prompt, references, videoReferences, loras: ui.selectedComfyLoras || [], aspectRatio, runId: take.id, referenceAssetIds: take.referenceAssetIds }
          : { kind, prompt: composed.prompt, references: sendRefs, videoReferences, model, modelId, aspectRatio, runId: take.id, referenceAssetIds: take.referenceAssetIds,
              count, options: { ...genOpts, ...(quoted ? { maxCostUsd: quoted } : {}) }, ...(endImage ? { endImage } : {}) };
        live.requested = true;
        const response = await fetch(endpoint, {
          method: "POST", headers: { "Content-Type": "application/json" }, signal: live.controller.signal,
          body: JSON.stringify(reqBody) });
        const result = await response.json().catch(() => ({}));
        if (result.cancelled || live.stopped) throw stoppedError();
        if (!response.ok) { const error = new Error(result.error || `Creation failed (${response.status})`); error.needsConnection = Boolean(result.needsConnection); throw error; }
        if (A.state.currentProject?.id !== project.id) throw new Error("Saved to the original project. Switch back to see it.");
        const pending = A.state.pendingPreviews.get(take.id);
        const asset = await placeMedia(result.media, {
          x: pending?.x,
          y: pending?.y,
          pendingKey: take.id,
          anchor,
          generation: {
            takeId: take.id,
            runId: take.id,
            kind,
            prompt: composed.prompt || "",
            model: result.modelLabel || entry?.label || "",
            modelId: entry?.id || model || "",
            params: { ...genOpts, ...(aspectRatio ? { aspectRatio } : {}), ...(count > 1 ? { count } : {}) },
            mode: gctx?.values?.mode || "",
            referenceAssetIds: take.referenceAssetIds || [],
          },
        });
        markRunSeen(project.id, take.id);
        Object.assign(take, { status: "done", modelLabel: result.modelLabel, providerName: result.providerName, thumb: result.media.kind === "3d" ? asset?.src : result.media.src, assetId: asset?.id, finishedAt: Date.now(), mock: result.mock });
        if (asset) placed.push(asset);
        done += 1;
        if (count > 1) busy.update({ tone: "busy", title: `Creating ${label}`, body: `${done} of ${count} ready…` });
      } catch (error) {
        if (error.stopped || error.name === "AbortError" || live?.stopped) Object.assign(take, { status: "stopped", stopped: true });
        else Object.assign(take, { status: "failed", error: humanError(error.message), needsConnection: Boolean(error.needsConnection) });
      } finally {
        A.removePendingPreview(take.id);
        runEnd(take.id);
      }
    }
    await Promise.all(takes.map(runOne));

    const failed = takes.filter((take) => take.status === "failed");
    if (placed.length) {
      if (!anchor) A.fitToAssets ? A.fitToAssets(placed) : A.focusCanvasAsset(placed[0]);
      if (!options.keepText) { A.els.objectiveInput.value = ""; ui.boxAI = null; autoGrow(); renderWriterButton(); }
      ui.threadOverride = null;
      if (placed.length === 1) A.selectItem({ type: "asset", assetId: placed[0].id });
      const seconds = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
      busy.update({ tone: failed.length ? "info" : "success",
        title: placed.length > 1 ? `${placed.length} ${KIND_LABEL[kind]}s ready` : `${KIND_TITLE[kind]} ready`,
        body: `${takes[0].modelLabel}${takes[0].mock ? " · demo" : ""} · ${seconds}s${failed.length ? ` · ${failed.length} didn't finish: ${failed[0].error}` : ""}. ${placed.length === 1 ? "Type a change to keep refining." : "Select one to keep refining it."}`,
        actions: [{ label: "Show", run: () => { A.selectIds(placed.map((asset) => asset.id), []); A.fitToAssets(placed); } }, { label: "Chat", run: () => openDrawer("chat") }] });
      if (ui.threadShown) renderThread(takes[0]);
    } else if (!failed.length) {
      busy.close(); // everything was stopped
    } else {
      const error = failed[0] || {};
      busy.update({ tone: "error", title: `${KIND_TITLE[kind]} didn't finish`, body: error.error || "Something went wrong.",
        action: error.needsConnection ? { label: "Add key", run: () => openSettings("connections") } : { label: "Try again", run: () => takeAction(takes[0], "rerun") } });
    }
    if (runsUi.project === project.id) refreshRuns(project.id);
    updateComposer();
  }

  async function placeMedia(media, { x, y, pendingKey, anchor, generation } = {}) {
    const before = A.state.assets.length;
    if (media.kind === "video") {
      await new Promise((resolve) => A.addVideo(media.src, media.name, { sourceFile: media.sourceFile, mimeType: media.mimeType, x, y, pendingKey, anchor, generation, onReady: resolve, onError: resolve }));
    } else if (media.kind === "3d") {
      const poster = await renderGlbPoster(media.src);
      await A.addImage(poster, media.name, { modelFile: media.sourceFile, modelSrc: media.src, x, y, pendingKey, anchor, generation });
    } else {
      await A.addImage(media.src, media.name, { sourceFile: media.sourceFile, strictLoad: true, x, y, pendingKey, anchor, generation });
    }
    return A.state.assets.length > before ? A.state.assets[A.state.assets.length - 1] : null;
  }

  // ------------------------------------------------------------------ 3D
  let modelViewerPromise = null;
  function loadModelViewer() {
    if (customElements.get("model-viewer")) return Promise.resolve(true);
    if (!modelViewerPromise) {
      modelViewerPromise = new Promise((resolve) => {
        const script = document.createElement("script");
        script.type = "module";
        script.src = "https://cdn.jsdelivr.net/npm/@google/model-viewer@3.5.0/dist/model-viewer.min.js";
        script.onerror = () => resolve(false);
        document.head.append(script);
        customElements.whenDefined("model-viewer").then(() => resolve(true));
        setTimeout(() => resolve(Boolean(customElements.get("model-viewer"))), 15000);
      });
    }
    return modelViewerPromise;
  }
  function placeholderPoster(label = "3D model") {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="640" viewBox="0 0 640 640"><defs><radialGradient id="g" cx="50%" cy="40%" r="70%"><stop offset="0" stop-color="#2d2650"/><stop offset="1" stop-color="#0d0d14"/></radialGradient></defs><rect width="640" height="640" fill="url(#g)"/><g fill="none" stroke="#b9a8ff" stroke-width="10" stroke-linejoin="round"><path d="M320 150 470 235v170L320 490 170 405V235Z"/><path d="m170 235 150 85 150-85M320 320v170"/></g><text x="320" y="560" text-anchor="middle" font-family="sans-serif" font-size="30" fill="#c9c3e6">${esc(label)}</text></svg>`;
    return `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}`;
  }
  async function renderGlbPoster(src) {
    if (!(await loadModelViewer())) return placeholderPoster();
    const viewer = document.createElement("model-viewer");
    viewer.className = "poster-renderer";
    for (const [key, value] of Object.entries({ src, "environment-image": "neutral", "shadow-intensity": "1", "camera-orbit": "35deg 70deg auto", "interaction-prompt": "none" })) viewer.setAttribute(key, value);
    document.body.append(viewer);
    try {
      await new Promise((resolve, reject) => {
        viewer.addEventListener("load", resolve, { once: true });
        viewer.addEventListener("error", reject, { once: true });
        setTimeout(() => reject(new Error("timeout")), 20000);
      });
      await new Promise((resolve) => setTimeout(resolve, 350));
      const bitmap = await createImageBitmap(await viewer.toBlob({ mimeType: "image/png", idealAspect: false }));
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width; canvas.height = bitmap.height;
      const context = canvas.getContext("2d");
      const gradient = context.createRadialGradient(canvas.width / 2, canvas.height * .4, 10, canvas.width / 2, canvas.height / 2, canvas.width * .75);
      gradient.addColorStop(0, "#1c1c1c"); gradient.addColorStop(1, "#0d0d14");
      context.fillStyle = gradient; context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0);
      return canvas.toDataURL("image/png");
    } catch {
      return placeholderPoster();
    } finally {
      viewer.remove();
    }
  }
  async function open3D(asset) {
    if (!asset?.modelSrc) { toast("This 3D model's file is missing"); return; }
    $("#modelViewerSheet").hidden = false;
    $("#modelViewerTitle").textContent = asset.name;
    const download = $("#modelViewerDownload");
    download.href = asset.modelSrc;
    download.setAttribute("download", `${asset.name.replace(/[^\w .-]+/g, " ").trim() || "model"}.glb`);
    const stage = $("#modelViewerStage");
    stage.innerHTML = `<div class="viewer-loading"><span class="spinner"></span> Loading viewer…</div>`;
    if (!(await loadModelViewer())) { stage.innerHTML = `<p class="viewer-loading">The 3D viewer needs an internet connection the first time. You can still download the .glb.</p>`; return; }
    stage.innerHTML = "";
    const viewer = document.createElement("model-viewer");
    for (const [key, value] of Object.entries({ src: asset.modelSrc, "camera-controls": "", "auto-rotate": "", "shadow-intensity": "1", "environment-image": "neutral", exposure: "1.1", ar: "" })) viewer.setAttribute(key, value);
    stage.append(viewer);
  }
  async function importGlb(file) {
    const project = A?.state.currentProject;
    if (!project?.id) { toast("Open a project first"); return; }
    if (file.size > 120 * 1024 * 1024) { toast("That 3D file is too large", { tone: "error", body: "3D files must be under 120 MB." }); return; }
    const busy = toast(`Importing ${file.name}`, { tone: "busy" });
    const dataUrl = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsDataURL(file); });
    const response = await fetch(`/api/projects/${encodeURIComponent(project.id)}/media/import-data`, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dataUrl: dataUrl.replace(/^data:[^;]*;/, "data:model/gltf-binary;"), name: file.name.replace(/\.glb$/i, "") }) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) { busy.update({ tone: "error", title: "Couldn't import that model", body: humanError(result.error) }); return; }
    await placeMedia(result.media);
    busy.update({ tone: "success", title: `${file.name} added`, body: "Double-click it to orbit in 3D." });
  }


  // ------------------------------------------------------------------ video references: mark a frame
  const clock = (seconds) => `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(1).padStart(4, "0")}`;
  async function grabFrame(src, time) {
    const video = document.createElement("video");
    video.muted = true; video.playsInline = true; video.preload = "auto"; video.crossOrigin = "anonymous";
    await new Promise((resolve, reject) => { video.onloadeddata = resolve; video.onerror = () => reject(new Error("The video couldn't be read.")); video.src = src; });
    await new Promise((resolve) => { video.onseeked = resolve; video.currentTime = Math.min(Math.max(0, time), Math.max(0, (video.duration || time) - 0.05)); });
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth; canvas.height = video.videoHeight;
    canvas.getContext("2d").drawImage(video, 0, 0);
    video.removeAttribute("src"); video.load();
    return canvas.toDataURL("image/jpeg", 0.92);
  }
  // Puts the frame you're looking at beside the video as an image you can mark like any other.
  async function markVideoFrame(asset, time = null) {
    const project = A?.state.currentProject;
    if (!project?.id || asset?.type !== "video") return;
    const playing = A.els.scene.querySelector(`[data-asset-id="${asset.id}"] video`);
    const at = Number.isFinite(time) ? time : Number(playing?.currentTime) || 0;
    playing?.pause();
    const busy = toast(`Grabbing the frame at ${clock(at)}`, { tone: "busy" });
    try {
      const dataUrl = await grabFrame(asset.src, at);
      const name = `${asset.name || "Video"} · ${clock(at)}`;
      const response = await fetch(`/api/projects/${encodeURIComponent(project.id)}/media/import-data`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dataUrl, name }) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "The frame couldn't be saved.");
      const height = asset.height;
      const frame = await placeMedia(result.media, { x: asset.x + asset.width + 40, y: asset.y });
      if (!frame) throw new Error("The frame couldn't be placed.");
      const before = A.captureSnapshot();
      Object.assign(frame, { frameOf: { assetId: asset.id, time: at, name: asset.name || "video" }, width: frame.width * (height / frame.height), height });
      A.pushHistory(before);
      A.renderAll();
      A.scheduleSave();
      A.selectItem({ type: "asset", assetId: frame.id });
      A.fitToAssets([asset, frame]);
      A.setTool("region");
      busy.update({ tone: "success", title: `Frame ${clock(at)} ready to mark`, body: "Drag a box over what matters and write what to take from it. It's used as a reference like any image." });
    } catch (error) {
      busy.update({ tone: "error", title: "Couldn't grab the frame", body: humanError(error.message) });
    }
  }

  // ------------------------------------------------------------------ selection quick bar
  let barSignature = "";
  let barEditing = false;
  function selectionBarFrame() {
    requestAnimationFrame(selectionBarFrame);
    if (!A) return;
    const bar = $("#selectionBar");
    const assets = A.getSelectedAssets();
    const annotations = A.getSelectedAnnotations();
    if ((!assets.length && !annotations.length) || A.state.interaction || A.state.tool !== "select") { if (!barEditing) bar.hidden = true; barSignature = ""; return; }
    const rects = !assets.length && annotations.length
      ? annotations.map((entry) => (
          document.querySelector(`[data-annotation-id="${CSS.escape(entry.annotation.id)}"]`)
          || document.querySelector(`[data-asset-id="${CSS.escape(entry.asset.id)}"]`)
        )?.getBoundingClientRect()).filter(Boolean)
      : assets.map((asset) => document.querySelector(`[data-asset-id="${CSS.escape(asset.id)}"]`)?.getBoundingClientRect()).filter(Boolean);
    if (!rects.length) { bar.hidden = true; return; }
    // Stay clear of file labels and the header of a fully selected group.
    const chrome = [];
    for (const asset of assets) {
      const label = document.querySelector(`[data-asset-id="${CSS.escape(asset.id)}"] .asset-label`);
      if (label && label.offsetParent) chrome.push(label.getBoundingClientRect());
    }
    const picked = new Set(assets.map((asset) => asset.id));
    for (const group of A.state.groups || []) {
      if (group.assetIds.length && group.assetIds.every((id) => picked.has(id))) {
        const frame = document.querySelector(`.canvas-group-frame[data-group-id="${CSS.escape(group.id)}"]`);
        if (frame) chrome.push(frame.getBoundingClientRect());
      }
    }
    const top = Math.min(...rects.map((r) => r.top), ...chrome.map((r) => r.top)), bottom = Math.max(...rects.map((r) => r.bottom));
    const left = Math.min(...rects.map((r) => r.left)), right = Math.max(...rects.map((r) => r.right));
    const signature = [
      assets.map((a) => a.id + (a.modelSrc ? "3" : a.type)).join(","),
      annotations.map((a) => a.annotation.id).join(","),
    ].join("|");
    if (signature !== barSignature && !barEditing) { barSignature = signature; renderSelectionBar(assets, annotations); }
    bar.hidden = !bar.children.length;
    const width = bar.offsetWidth, height = bar.offsetHeight;
    const panelOpen = !A.els.shell.classList.contains("panel-collapsed");
    const panelW = ($("#panel")?.offsetWidth || 440) + 24;
    const maxRight = window.innerWidth - (panelOpen ? panelW : 12);
    let y = top - height - 12;
    if (y < 68) y = bottom + 12 + height < window.innerHeight - 160 ? bottom + 12 : 68;
    const x = Math.max(76, Math.min((left + right) / 2 - width / 2, maxRight - width - 8));
    bar.style.left = `${Math.round(x)}px`;
    bar.style.top = `${Math.round(y)}px`;
  }
  function barButton(icon, label, run, primary = false, title = "") {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `bar-button${primary ? " primary" : ""}`;
    button.title = title || label;
    button.innerHTML = `<span aria-hidden="true">${icon}</span><span>${esc(label)}</span>`;
    button.addEventListener("click", (event) => { event.stopPropagation(); run(); });
    return button;
  }
  const sep = () => Object.assign(document.createElement("span"), { className: "bar-sep" });
  function defaultTemplateName(assets, annotations) {
    if (annotations.length === 1 && !assets.length) return annotations[0].annotation.label || annotations[0].asset.name || "Crop template";
    if (assets.length === 1) return assets[0].name || "Template";
    const selectedIds = assets.map((a) => a.id).sort().join(",");
    const group = (A.state.groups || []).find((g) => [...(g.assetIds || [])].sort().join(",") === selectedIds);
    return group?.name || `${assets.length} references`;
  }
  function startSaveTemplate(assets, annotations = []) {
    const bar = $("#selectionBar");
    barEditing = true;
    const initial = defaultTemplateName(assets, annotations);
    bar.innerHTML = `<form class="bar-edit"><input type="text" value="${esc(initial)}" placeholder="Template name…" aria-label="Template name" maxlength="80" /><button class="bar-button primary" type="submit"><span>★</span><span>Save</span></button><button class="bar-button" type="button" data-cancel><span></span><span>Cancel</span></button></form>`;
    const form = bar.querySelector("form");
    const input = form.querySelector("input");
    const finish = () => { barEditing = false; barSignature = ""; };
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const name = input.value.trim() || initial;
      finish();
      let payload = assets;
      if (!assets.length && annotations.length) {
        const byAsset = new Map();
        for (const { asset, annotation } of annotations) {
          if (!byAsset.has(asset.id)) byAsset.set(asset.id, { ...asset, annotations: [] });
          byAsset.get(asset.id).annotations.push(annotation);
        }
        payload = [...byAsset.values()];
      }
      try {
        await A.saveCanvasTemplate(payload, name);
        toast("Saved to Templates", { tone: "success", body: `${name} · Double-click empty canvas to reuse in any project.`, action: { label: "Open library", run: () => A.openCanvasTemplatePicker() } });
      } catch (error) {
        toast("Couldn't save template", { tone: "error", body: humanError(error.message) });
      }
    });
    form.querySelector("[data-cancel]").addEventListener("click", finish);
    input.addEventListener("keydown", (event) => { event.stopPropagation(); if (event.key === "Escape") finish(); });
    setTimeout(() => { input.focus(); input.select(); }, 0);
  }
  function renderSelectionBar(assets, annotations = []) {
    const bar = $("#selectionBar");
    bar.innerHTML = "";
    const single = assets.length === 1 ? assets[0] : null;
    const selectedSet = new Set(assets.map((asset) => asset.id));
    const matchingGroups = (A.state.groups || []).filter((group) => group.assetIds.some((id) => selectedSet.has(id)));
    const ungroupButton = () => barButton("⊟", "Ungroup", () => {
      matchingGroups.forEach((group) => A.removeGroup(group.id));
      barSignature = "";
      toast("Ungrouped", { timeout: 1400 });
    }, false, "Ungroup selected items");
    const nodeButtons = (asset) => (window.AICanvasNodes?.openAsset ? [
      barButton("◫", "Open in Nodes", () => window.AICanvasNodes.openAsset(asset.id), false, "Open this in the node editor"),
      ...(window.AICanvasNodes.remix ? [barButton("↻", "Remix", () => window.AICanvasNodes.remix(asset.id), false, "Start a node graph that remakes this")] : []),
    ] : []);
    const addMcpToolsButton = (asset) => {
      const mcpTools = catalogFor(asset.type).filter((e) => e.source === "mcp" && e.promptOptional && isAvailable(e));
      if (!mcpTools.length) return null;
      return barButton("✦", "Tools", () => {
        openPopover(bar, `<div class="pop-head"><strong>MCP tools</strong><small>One-click tools for this ${esc(asset.type)}</small></div><div class="pop-scroll">${mcpTools.map((t) => {
          const price = pickerPriceInfo(t);
          const sub = [t.group || connectionName(t.provider), price.text].filter(Boolean).join(" · ");
          return `<button type="button" class="pop-item" data-run-mcp="${esc(t.id)}"><span class="pop-item-main"><strong>${esc(prettyModelName(t) || t.label)}</strong>${sub ? `<small>${esc(sub)}</small>` : ""}</span></button>`;
        }).join("")}</div>`, { width: 280, onOpen(pop) {
          pop.querySelectorAll("[data-run-mcp]").forEach((btn) => btn.addEventListener("click", () => {
            const toolEntry = mcpTools.find((t) => t.id === btn.dataset.runMcp);
            closePopover();
            if (!toolEntry) return;
            create({
              kind: asset.type,
              model: toolEntry.id,
              parent: null,
              brief: "",
              finalPrompt: "",
              referenceAssetIds: [asset.id],
              anchor: asset,
              keepText: true,
            });
          }));
        } });
      }, false, `Run a 1-click MCP tool on this ${asset.type}`);
    };
    const addTemplate = (primary = false) => barButton("★", "Add to Templates", () => startSaveTemplate(assets, annotations), primary, "Save to reusable Templates library");
    if (!assets.length && annotations.length) {
      const cropLabel = annotations.length > 1 ? `Crop ${annotations.length} regions` : "Crop to canvas";
      bar.append(barButton("✂", cropLabel, async () => {
        try {
          const created = await A.extractAnnotationCrops(annotations);
          if (created.length === 1) {
            toast("Cropped region added", {
              tone: "success",
              timeout: 4500,
              actions: [
                { label: "Edit", run: () => A.openImageEditor(created[0]) },
                { label: "Undo", run: () => A.undo() },
              ],
            });
          } else if (created.length > 1) {
            toast(`Cropped ${created.length} regions to canvas`, {
              tone: "success",
              timeout: 4000,
              action: { label: "Undo", run: () => A.undo() },
            });
          }
        } catch (error) {
          toast("Couldn't crop region", { tone: "error", body: humanError(error.message) });
        }
      }, true, "Extract annotated region as a standalone image on the canvas"));
      if (annotations.length === 1) {
        const only = annotations[0];
        const isFull = only.annotation.width >= 0.95 && only.annotation.height >= 0.95;
        if (!isFull) {
          bar.append(barButton("▣", "Trim image", async () => {
            try {
              await A.trimAssetToAnnotation(only.asset, only.annotation);
              toast("Trimmed image to annotation", {
                tone: "success",
                timeout: 4000,
                action: { label: "Undo", run: () => A.undo() },
              });
            } catch (error) {
              toast("Couldn't trim image", { tone: "error", body: humanError(error.message) });
            }
          }, false, "Replace image with just this annotated crop"));
        }
        bar.append(barButton("✎", "Edit note", () => A.openAnnotationInput(only.asset, only.annotation, { editing: true, before: A.captureSnapshot() }), false, "Edit annotation instruction"));
      }
      bar.append(sep(), addTemplate(false));
      return;
    }
    if (assets.length > 1) {
      const hasAnnotated = A.state.assets.some(isAnnotated);
      bar.append(
        addTemplate(true),
        hasAnnotated
          ? barButton("◎", "Focus annotated", () => focusAnnotated(), false, "Move all annotated images & videos to one side and use them as references")
          : barButton("◎", "Focus", () => focusOn(assets, "selected items"), false, "Fade everything else; these become your references (Shift+A)"),
        barButton("▦", "Gather", () => gather(assets), false, "Arrange the selection in a tidy grid"),
      );
      const exactSingleGroup = matchingGroups.length === 1
        && matchingGroups[0].assetIds.length === assets.length
        && matchingGroups[0].assetIds.every((id) => selectedSet.has(id));
      if (matchingGroups.length) bar.append(ungroupButton());
      if (!exactSingleGroup && assets.filter((a) => a.type === "image" || a.type === "video").length >= 2) {
        bar.append(barButton("⊞", "Group", () => { A.createGroupFromSelection(); barSignature = ""; }, false, "Group selection (Ctrl+G)"));
      }
      return;
    }
    if (single?.modelSrc) {
      bar.append(barButton("◆", "View in 3D", () => open3D(single), true),
        barButton("⤓", "Download .glb", () => { const link = document.createElement("a"); link.href = single.modelSrc; link.download = `${single.name}.glb`; link.click(); }),
        sep(), addTemplate(false));
    } else if (single?.type === "video") {
      bar.append(barButton("⌖", "Mark a frame", () => markVideoFrame(single), true),
        ...nodeButtons(single),
        barButton("▤", "Edit & frames", () => A.openVideoFrameViewer(single)),
        barButton("✦", "Get prompt", () => writePrompt()),
        sep(), addTemplate(false));
      const toolWfs = (ui.comfy?.workflows || []).filter((w) => w.kind === "tool");
      const mcpToolsBtn = addMcpToolsButton(single);
      if (mcpToolsBtn) bar.append(mcpToolsBtn);
      if (toolWfs.length) {
        bar.append(barButton("⚡", "Workflows", () => {
          const anchorEl = bar;
          openPopover(anchorEl, `<div class="pop-head"><strong>Local ComfyUI shortcuts</strong></div><div class="pop-scroll">${toolWfs.map((w) => `<button type="button" class="pop-item" data-run-wf="${esc(w.id)}"><span class="pop-item-main"><strong>${esc(w.name)}</strong><small>Runs locally in ComfyUI</small></span></button>`).join("")}</div>`, { width: 280, onOpen(pop) {
            pop.querySelectorAll("[data-run-wf]").forEach((btn) => btn.addEventListener("click", () => {
              closePopover();
              runComfyToolWorkflow(btn.dataset.runWf, single);
            }));
          } });
        }, false, "Run a saved ComfyUI workflow on this video"));
      }
      if (matchingGroups.length) bar.append(ungroupButton());
    } else if (single?.type === "image") {
      bar.append(
        barButton("✎", "Edit", () => A.openImageEditor(single), true, "Open in Image Editor (crop, draw, shapes, text)"),
        ...nodeButtons(single),
        addTemplate(false),
      );
      const toolWfs = (ui.comfy?.workflows || []).filter((w) => w.kind === "tool");
      const mcpToolsBtn = addMcpToolsButton(single);
      if (mcpToolsBtn) bar.append(mcpToolsBtn);
      if (toolWfs.length) {
        bar.append(barButton("⚡", "Workflows", () => {
          const anchorEl = bar;
          openPopover(anchorEl, `<div class="pop-head"><strong>Local ComfyUI shortcuts</strong></div><div class="pop-scroll">${toolWfs.map((w) => `<button type="button" class="pop-item" data-run-wf="${esc(w.id)}"><span class="pop-item-main"><strong>${esc(w.name)}</strong><small>Runs locally in ComfyUI</small></span></button>`).join("")}</div>`, { width: 280, onOpen(pop) {
            pop.querySelectorAll("[data-run-wf]").forEach((btn) => btn.addEventListener("click", () => {
              closePopover();
              runComfyToolWorkflow(btn.dataset.runWf, single);
            }));
          } });
        }, false, "Run a saved ComfyUI workflow on this image"));
      }
      if (matchingGroups.length) bar.append(ungroupButton());
    }
  }
  function variations(asset) {
    const model = ui.kind === "image" ? $("#modelSelect").value : currentModel("image");
    if (!model || model === "auto") {
      toast("Select a model first", { tone: "error", body: "Pick an image model in the bar before generating.", action: { label: "Pick model", run: () => openModelPicker() } });
      return;
    }
    const base = A.els.objectiveInput.value.trim() || "A fresh variation of Image 1. Keep the subject, palette and mood; vary composition, pose and details.";
    create({ kind: "image", parent: null, keepText: true, brief: base, referenceAssetIds: [asset.id], anchor: asset, model });
    setTimeout(() => create({ kind: "image", parent: null, keepText: true, brief: `${base} Explore a different angle and lighting.`, referenceAssetIds: [asset.id], anchor: asset, model }), 150);
  }
  function startEdit(asset) {
    const bar = $("#selectionBar");
    barEditing = true;
    bar.innerHTML = `<form class="bar-edit"><input type="text" placeholder="Describe the change… e.g. golden hour, add rain" aria-label="Describe the change" /><button class="bar-button primary" type="submit"><span>✦</span><span>Apply</span></button><button class="bar-button" type="button" data-cancel><span></span><span>Cancel</span></button></form>`;
    const form = bar.querySelector("form");
    const input = form.querySelector("input");
    const finish = () => { barEditing = false; barSignature = ""; };
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const text = input.value.trim();
      if (!text) return;
      finish();
      const continuing = asset.generation ? threadParent() : null;
      const model = ui.kind === "image" ? $("#modelSelect").value : currentModel("image");
      create(continuing
        ? { kind: "image", brief: text, parent: continuing, anchor: asset, keepText: true, model }
        : { kind: "image", parent: null, keepText: true, brief: `Edit Image 1: ${text}. Keep everything else the same.`, referenceAssetIds: [asset.id], anchor: asset, model });
    });
    form.querySelector("[data-cancel]").addEventListener("click", finish);
    input.addEventListener("keydown", (event) => { event.stopPropagation(); if (event.key === "Escape") finish(); });
    setTimeout(() => input.focus(), 0);
  }

  // ------------------------------------------------------------------ storage
  const formatBytes = (bytes) => {
    const value = Number(bytes) || 0;
    if (value < 1024) return `${value} B`;
    const units = ["KB", "MB", "GB", "TB"];
    let size = value / 1024, unit = 0;
    while (size >= 1024 && unit < units.length - 1) { size /= 1024; unit += 1; }
    return `${size >= 100 ? Math.round(size) : size.toFixed(1)} ${units[unit]}`;
  };
  async function templateSources() {
    try {
      const templates = await A.listCanvasTemplates();
      return templates.flatMap((template) => (template.assets || []).flatMap((asset) => [asset.sourceFile, asset.src]).filter((value) => value && !String(value).startsWith("data:")));
    } catch { return []; }
  }
  let storageReport = null;
  async function loadStorage() {
    const protectedRefs = await templateSources();
    const query = protectedRefs.map((ref) => `protected=${encodeURIComponent(ref)}`).join("&");
    try {
      const response = await fetch(`/api/storage${query ? `?${query}` : ""}`, { cache: "no-store" });
      storageReport = await response.json();
      if (!response.ok) throw new Error(storageReport.error || "Couldn't measure storage.");
      renderStorage();
    } catch (error) {
      $("#storageSummary").innerHTML = `<p class="muted">${esc(humanError(error.message))}</p>`;
    }
  }
  function renderStorage() {
    const r = storageReport;
    if (!r) return;
    const activeMedia = Math.max(0, (r.assetsBytes || 0) - (r.unusedBytes || 0));
    const parts = [
      ["Project media", activeMedia, "var(--accent)"],
      ["Unused", r.unusedBytes || 0, "#ffb547"],
      ["Exports", r.exportBytes || 0, "#3ddc97"],
      ["Cache", r.cacheBytes || 0, "#6ec3ff"],
      ["Legacy shared", r.legacyLibraryBytes || 0, "#ff6b6b"],
      ["Trash", r.legacyTrashBytes || 0, "#8a8a9c"],
    ].filter(([, bytes]) => bytes > 0);
    const total = parts.reduce((sum, [, bytes]) => sum + bytes, 0) || 1;
    const projectCount = (r.projects || []).length;
    $("#storageSummary").innerHTML = `<div class="storage-total"><strong>${formatBytes(r.totalBytes)}</strong><span>across ${projectCount} project${projectCount === 1 ? "" : "s"}</span></div>
      <div class="storage-bar">${parts.map(([label, bytes, color]) => `<span title="${label}: ${formatBytes(bytes)}" style="flex:${Math.max(bytes / total, 0.01)};background:${color}"></span>`).join("")}</div>
      <div class="storage-legend">${parts.map(([label, bytes, color]) => `<span><i style="background:${color}"></i>${label} <b>${formatBytes(bytes)}</b></span>`).join("")}</div>`;
    $("#optimizeRow").hidden = !r.needsLocalize;
    $("#storageUnusedText").textContent = r.unusedFiles ? `${r.unusedFiles} unused file${r.unusedFiles === 1 ? "" : "s"} (${formatBytes(r.unusedBytes)}) across projects.` : "No unused media in any project.";
    $("#storageClean").disabled = !r.unusedFiles && !(r.legacyLibraryObjects > 0);
    $("#storageCacheText").textContent = `${formatBytes(r.cacheBytes)} of fast-scrub video copies. Rebuilt automatically when needed.`;
    $("#storageCache").disabled = !r.cacheBytes;
    const trashRow = $("#trashRow");
    if (trashRow) trashRow.hidden = !(r.legacyTrashBytes > 0);
    $("#storageTrashText").textContent = r.legacyTrashBytes ? `${formatBytes(r.legacyTrashBytes)} in legacy trash.` : "Trash is empty.";
    $("#storageTrash").disabled = !r.legacyTrashBytes;
    const currentId = A.state.currentProject?.id;
    const projectsEl = $("#storageProjects");
    projectsEl.innerHTML = (r.projects || []).map((project) => {
      const details = [
        `${formatBytes(project.totalBytes)} total`,
        `${project.canvasItems} on canvas`,
        `${formatBytes(project.assetsBytes)} media`,
        project.unusedBytes ? `${formatBytes(project.unusedBytes)} unused` : null,
        project.cacheBytes ? `${formatBytes(project.cacheBytes)} cache` : null,
        project.exportBytes ? `${formatBytes(project.exportBytes)} exports` : null,
      ].filter(Boolean).join(" · ");
      return `<div class="storage-project" data-project-id="${esc(project.id || "")}">
        <div class="storage-project-meta">
          <div class="storage-project-title"><strong>${esc(project.name)}</strong>${project.id === currentId ? `<span class="storage-project-badge">Current</span>` : ""}</div>
          <span class="storage-project-stats">${esc(details)}</span>
        </div>
        <div class="storage-project-actions">
          <button class="button ghost small" type="button" data-storage-open="${esc(project.id || "")}" title="Open project folder in Explorer">Folder</button>
          <button class="button secondary small" type="button" data-storage-clean="${esc(project.id || "")}" ${project.unusedFiles ? "" : "disabled"}>Clean</button>
          <button class="button ghost small" type="button" data-storage-cache="${esc(project.id || "")}" ${project.cacheBytes ? "" : "disabled"}>Cache</button>
        </div>
      </div>`;
    }).join("");
    projectsEl.querySelectorAll("[data-storage-open]").forEach((btn) => btn.addEventListener("click", () => A.openProjectFolder(btn.dataset.storageOpen)));
    projectsEl.querySelectorAll("[data-storage-clean]").forEach((btn) => btn.addEventListener("click", () => storageAction("clean-project", btn, btn.dataset.storageClean)));
    projectsEl.querySelectorAll("[data-storage-cache]").forEach((btn) => btn.addEventListener("click", () => storageAction("clear-project-cache", btn, btn.dataset.storageCache)));
    $("#storageRoot").textContent = `Projects live inside ${r.root}`;
  }
  async function storageAction(action, button, projectId = "") {
    const labels = {
      localize: ["Moving files to projects", "Copying legacy shared files into each project folder…"],
      optimize: ["Moving files to projects", "Copying legacy shared files into each project folder…"],
      clean: ["Cleaning unused media", ""],
      "clean-project": ["Cleaning project media", ""],
      "clear-cache": ["Clearing video cache", ""],
      "clear-project-cache": ["Clearing project cache", ""],
      "empty-trash": ["Emptying trash", ""],
    };
    if (action === "empty-trash" && button.dataset.armed !== "1") {
      button.dataset.armed = "1";
      button.textContent = "Click again to delete forever";
      setTimeout(() => { button.dataset.armed = ""; button.textContent = "Empty now"; }, 4000);
      return;
    }
    button.disabled = true;
    const busy = toast(labels[action][0], { tone: "busy", body: labels[action][1] });
    try {
      const payload = { protected: await templateSources() };
      if (projectId) payload.projectId = projectId;
      const response = await fetch(`/api/storage/${action}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Storage action failed.");
      storageReport = result.report;
      renderStorage();
      const count = result.files ?? result.count ?? result.objects ?? 0;
      const freed = result.bytes ?? result.bytesSaved ?? 0;
      const title = (action === "localize" || action === "optimize")
        ? `Moved ${result.migratedFiles || 0} file${result.migratedFiles === 1 ? "" : "s"} into project folders`
        : (action === "clean" || action === "clean-project")
          ? `Removed ${count} unused file${count === 1 ? "" : "s"} (${formatBytes(freed)})`
          : `Freed ${formatBytes(freed)}`;
      busy.update({ tone: "success", title });
      if (["localize", "optimize", "clean", "clean-project"].includes(action)) A.reloadCurrentProject();
    } catch (error) {
      busy.update({ tone: "error", title: "Storage action failed", body: humanError(error.message) });
    } finally {
      button.disabled = false;
      if (action === "empty-trash") { button.dataset.armed = ""; button.textContent = "Empty now"; }
    }
  }


  // ------------------------------------------------------------------ MCP connections (any service with an MCP server)
  const KIND_NAMES = { image: "Image", video: "Video", "3d": "3D", none: "Off" };
  function mcpRow(server) {
    const counts = ["image", "video", "3d"].map((kind) => [kind, server.generators.filter((g) => g.kind === kind).length]).filter(([, n]) => n);
    const modelCounts = ["image", "video", "3d"]
      .map((kind) => [kind, (ui.hub?.catalog || []).filter((e) => e.provider === server.id && e.kind === kind).length])
      .filter(([, n]) => n);
    const state = server.connected
      ? (counts.length
        ? `● ${counts.map(([kind, n]) => `${n} ${KIND_NAMES[kind].toLowerCase()} tool${n === 1 ? "" : "s"}`).join(" · ")}${modelCounts.length ? ` (${modelCounts.map(([kind, n]) => `${n} ${kind}`).join(", ")})` : ""}`
        : "● Connected, but no image/video/3D tools were found. Mark them below.")
      : server.needsSignIn ? "Sign in to finish connecting." : server.error ? `Not connected: ${esc(server.error)}` : "Connecting…";
    const tools = server.tools.length ? `<details class="mcp-tools"><summary>${server.tools.length} tools · choose which ones make media</summary>${server.tools.map((tool) =>
      `<label class="mcp-tool"><span>${esc(tool.title || tool.name)}<small>${esc(tool.name)}</small></span><select data-tool="${esc(tool.name)}">${Object.entries(KIND_NAMES).map(([value, label]) =>
        `<option value="${value}"${tool.kind === value ? " selected" : ""}>${label}</option>`).join("")}</select></label>`).join("")}</details>` : "";
    return `<div class="connection-row mcp-row${server.connected ? " connected" : ""}" data-mcp="${esc(server.id)}">
      <div class="connection-main"><div class="connection-title"><strong>${esc(server.name)}</strong><span class="cap-badge">MCP</span></div>
        <small>${esc(server.url || server.command)}</small><small class="mcp-state${server.connected ? " ok" : ""}">${state}</small>${tools}</div>
      <div class="connection-side">${server.needsSignIn ? '<button class="button primary small" type="button" data-mcp-signin>Sign in</button>' : ""}
        <button class="button secondary small" type="button" data-mcp-refresh>${server.connected ? "Refresh" : "Retry"}</button>
        <button class="button ghost small" type="button" data-mcp-remove>Remove</button></div></div>`;
  }
  function renderMcp(servers = ui.hub?.mcpServers || []) {
    const list = $("#mcpList");
    if (!list) return;
    list.innerHTML = servers.length ? servers.map(mcpRow).join("") : '<p class="muted">No MCP connections yet.</p>';
    list.querySelectorAll("[data-mcp]").forEach((row) => {
      const id = row.dataset.mcp;
      row.querySelector("[data-mcp-refresh]").addEventListener("click", () => mcpAction(id, "connect"));
      row.querySelector("[data-mcp-signin]")?.addEventListener("click", () => mcpAction(id, "signin"));
      row.querySelector("[data-mcp-remove]").addEventListener("click", () => mcpAction(id, "remove"));
      row.querySelectorAll("[data-tool]").forEach((select) => select.addEventListener("change", () => mcpAction(id, "kind", { tool: select.dataset.tool, kind: select.value })));
    });
  }
  async function mcpRequest(path, body) {
    const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok && !result.servers) throw new Error(result.error || `Request failed (${response.status})`);
    return result;
  }
  async function afterMcp(result, name) {
    if (result.authorizeUrl) {
      window.open(result.authorizeUrl, "_blank", "noopener");
      toast(`Sign in to ${name || "the service"}`, { body: "Finish in the new tab. AI Canvas connects as soon as you approve." });
    } else if (result.error) {
      toast("MCP connection problem", { tone: "error", body: humanError(result.error) });
    }
    await loadHub();
    renderMcp();
  }
  async function mcpAction(id, action, body) {
    const server = (ui.hub?.mcpServers || []).find((item) => item.id === id);
    const busy = action === "connect" || action === "signin" ? toast(action === "signin" ? "Opening sign-in" : `Connecting ${server?.name || ""}`, { tone: "busy" }) : null;
    try {
      const result = await mcpRequest(`/api/mcp/${encodeURIComponent(id)}/${action}`, body);
      busy?.close?.();
      await afterMcp(result, server?.name);
      if (action === "remove") toast(`${server?.name || "Connection"} removed`, { timeout: 1800 });
    } catch (error) {
      busy?.update?.({ tone: "error", title: "MCP connection problem", body: humanError(error.message) });
      if (!busy) toast("MCP connection problem", { tone: "error", body: humanError(error.message) });
    }
  }
  async function addMcp(event) {
    event.preventDefault();
    const target = $("#mcpAddTarget").value.trim();
    if (!target) { $("#mcpAddTarget").focus(); return; }
    const isUrl = /^https?:\/\//i.test(target);
    const busy = toast("Connecting MCP", { tone: "busy", body: target.startsWith("{") ? "Parsing JSON snippet…" : isUrl ? target : "Starting server…" });
    try {
      const result = await mcpRequest("/api/mcp", {
        raw: target,
        name: $("#mcpAddName").value.trim(),
        url: isUrl ? target : "",
        command: isUrl || target.startsWith("{") ? "" : target,
        token: $("#mcpAddToken").value.trim(),
      });
      const addedCount = (result.addedIds || []).length || 1;
      const server = (result.servers || []).find((item) => item.id === result.id);
      busy.update({
        tone: server?.connected ? "success" : "info",
        title: addedCount > 1 ? `Added ${addedCount} MCP servers` : server?.connected ? `${server.name} connected` : `${server?.name || "MCP"} added`,
        body: server?.connected ? `${server.generators.length} media tool${server.generators.length === 1 ? "" : "s"} ready` : "",
        timeout: 3000,
      });
      $("#mcpAddTarget").value = ""; $("#mcpAddName").value = ""; $("#mcpAddToken").value = "";
      await afterMcp(result, server?.name);
    } catch (error) {
      busy.update({ tone: "error", title: "Couldn't add MCP connection", body: humanError(error.message) });
    }
  }

  // ------------------------------------------------------------------ in-app GitHub updater
  function renderUpdater() {
    const info = ui.updateInfo;
    const pill = $("#updateAvailableBtn");
    if (pill) {
      pill.hidden = !info?.updateAvailable;
      if (info?.latestVersion) pill.textContent = `↑ ${info.latestVersion}`;
    }
    const dot = $("#updaterDot");
    const title = $("#updaterTitle");
    const sub = $("#updaterSub");
    const applyBtn = $("#updaterApplyBtn");
    if (!title || !info) return;
    if (dot) dot.style.background = info.updateAvailable ? "var(--ok)" : info.ok ? "var(--ink-3)" : "var(--faint)";
    if (info.updateAvailable) {
      title.textContent = `Update available: ${info.latestVersion || "New release"}`;
      sub.textContent = `Current: ${info.currentVersion || info.currentSha || "local"} · ${info.repo || "GitHub"}`;
    } else if (info.ok) {
      title.textContent = `Up to date (${info.currentVersion || info.currentSha || "local"})`;
      sub.textContent = info.repo ? `${info.repo} · checked on GitHub` : "GitHub release updater";
    } else {
      title.textContent = `Version ${info.currentVersion || "local"}`;
      sub.textContent = info.reason || "Check failed";
    }
    if (applyBtn) applyBtn.hidden = !info.updateAvailable || !info.canAutoUpdate;
  }
  async function checkAppUpdates(force = false) {
    try {
      const res = await fetch(`/api/system/update-check${force ? "?force=1" : ""}`, { cache: "no-store" });
      if (!res.ok) return null;
      ui.updateInfo = await res.json();
      renderUpdater();
      if (force && ui.updateInfo.ok) {
        toast(ui.updateInfo.updateAvailable ? `Update ${ui.updateInfo.latestVersion} available` : "AI Canvas is up to date", {
          tone: ui.updateInfo.updateAvailable ? "info" : "success",
          timeout: 2400,
        });
      }
      return ui.updateInfo;
    } catch { return null; }
  }
  async function restartAndReload() {
    const busy = toast("Restarting AI Canvas…", { tone: "busy" });
    try {
      const res = await fetch("/api/system/restart", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const data = await res.json().catch(() => ({}));
      if (data.testMode) { busy.close(); return; }
      const deadline = Date.now() + 25000;
      await sleep(700);
      while (Date.now() < deadline) {
        try {
          const h = await fetch("/api/health", { cache: "no-store" });
          if (h.ok) { window.location.reload(); return; }
        } catch { /* waiting for restart */ }
        await sleep(600);
      }
      busy.update({ tone: "info", title: "Restart triggered — reload page", action: { label: "Reload", run: () => window.location.reload() } });
    } catch {
      window.location.reload();
    }
  }
  async function applyAppUpdate() {
    const applyBtn = $("#updaterApplyBtn");
    const restartBtn = $("#updaterRestartBtn");
    const logEl = $("#updaterLog");
    if (applyBtn) { applyBtn.disabled = true; applyBtn.textContent = "Updating…"; }
    if (logEl) { logEl.hidden = false; logEl.textContent = "Starting update…"; }
    const busy = toast("Updating from GitHub…", { tone: "busy" });
    try {
      const startRes = await fetch("/api/system/update-apply", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const startData = await startRes.json().catch(() => ({}));
      const jobId = startData.job?.id;
      if (!startRes.ok || !jobId) throw new Error(startData.error || "Could not start updater.");
      while (true) {
        await sleep(700);
        const pollRes = await fetch(`/api/system/update-apply/${encodeURIComponent(jobId)}`, { cache: "no-store" });
        const pollData = await pollRes.json().catch(() => ({}));
        const job = pollData.job || {};
        if (logEl && job.log) logEl.textContent = job.log;
        if (job.status === "done") {
          busy.update({ tone: "success", title: job.needsRestart ? "Updated! Restarting…" : "Already up to date", timeout: 2200 });
          if (applyBtn) applyBtn.hidden = true;
          if (restartBtn) restartBtn.hidden = !job.needsRestart;
          if (job.needsRestart) await restartAndReload();
          break;
        }
        if (job.status === "error") throw new Error(job.error || "Update failed.");
      }
    } catch (error) {
      busy.update({ tone: "error", title: "Update failed", body: humanError(error.message) });
    } finally {
      if (applyBtn) { applyBtn.disabled = false; applyBtn.textContent = "Update now"; }
    }
  }

  // ------------------------------------------------------------------ local AI apps (your own subscriptions)
  let localApps = [];
  const RESUMABLE = new Set(["claude_cli", "codex_cli"]);
  async function loadLocalApps() {
    try { localApps = (await (await fetch("/api/local-apps", { cache: "no-store" })).json()).apps || []; } catch { localApps = []; }
    const list = $("#localAppsList");
    if (!list) return localApps;
    const active = A.els.providerInput.value;
    list.innerHTML = localApps.map((app) => {
      const using = app.id === active;
      const custom = app.id === "local_cmd";
      const state = custom
        ? (app.installed ? `Runs <code>${esc(app.command)}</code>` : app.command ? "That program wasn't found." : "Any program that reads a prompt on stdin and prints the answer.")
        : app.installed ? `${esc(app.version || app.name)} found${using ? " · writing your prompts" : ""}${app.images ? "" : " · reads your notes, not the images"}` : `Not installed. Works with ${esc(app.plan)}.`;
      const steps = !custom && !app.installed ? `<ol class="claude-steps">
          <li>Install: <code>${esc(app.install)}</code> <button class="text-button" type="button" data-copy-text="${esc(app.install)}">Copy</button></li>
          <li>Open a terminal, run <code>${esc(app.signIn)}</code> and sign in.</li>
          <li>Come back and press <strong>Check again</strong>.</li></ol>` : "";
      const form = custom ? `<form class="uc-form" data-local-command><input type="text" value="${esc(app.command || "")}" placeholder="e.g. ollama run llama3.2" spellcheck="false" aria-label="Local command" /><button class="button secondary small" type="submit">Save</button></form>` : "";
      return `<div class="local-app${app.installed ? " ready" : ""}${using ? " active" : ""}" data-app="${esc(app.id)}">
        <div class="local-app-head"><span class="writer-glyph big" style="background:#1C1C1C">${esc(app.glyph)}</span>
          <div><strong>${esc(app.name)}</strong><small>${state}</small></div>
          ${app.installed && !using ? '<button class="button primary small" type="button" data-use>Use</button>' : ""}
          ${app.installed ? '<button class="button secondary small" type="button" data-test>Test</button>' : ""}</div>${steps}${form}</div>`;
    }).join("");
    list.querySelectorAll("[data-use]").forEach((button) => button.addEventListener("click", () => useLocalApp(button.closest("[data-app]").dataset.app)));
    list.querySelectorAll("[data-test]").forEach((button) => button.addEventListener("click", () => testLocalApp(button.closest("[data-app]").dataset.app, button)));
    list.querySelectorAll("[data-copy-text]").forEach((button) => button.addEventListener("click", () => { navigator.clipboard?.writeText(button.dataset.copyText); toast("Copied", { timeout: 1200 }); }));
    list.querySelector("[data-local-command]")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const command = event.currentTarget.querySelector("input").value;
      const response = await fetch("/api/local-apps/local_cmd", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ command }) });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) { toast("Couldn't save the command", { tone: "error", body: result.error || "" }); return; }
      toast(result.installed ? "Command saved" : "Saved, but the program wasn't found", { tone: result.installed ? "success" : "error", timeout: 2400 });
      await A.checkProviderHealth?.(); loadLocalApps();
    });
    return localApps;
  }
  const loadClaudeCli = loadLocalApps;
  function useLocalApp(id) {
    applyWriter(id, { remember: true });
    const app = localApps.find((item) => item.id === id);
    toast(`${app?.name || "This app"} now writes your prompts`, { tone: "success", body: "Saved as your default prompt writer." });
    Promise.resolve(A.checkProviderHealth?.()).then(loadLocalApps);
  }
  const useClaudeWriter = () => useLocalApp("claude_cli");
  async function testLocalApp(id, button) {
    const app = localApps.find((item) => item.id === id);
    button.disabled = true;
    const busy = toast(`Testing ${app?.name || "the app"}`, { tone: "busy", body: "Asking for a tiny prompt…" });
    try {
      const response = await fetch(`/api/local-apps/${encodeURIComponent(id)}/test`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.ok) throw new Error(result.error || "No answer.");
      busy.update({ tone: "success", title: `${app?.name || "The app"} is working`, body: `\u201c${result.sample}\u201d` });
    } catch (error) {
      busy.update({ tone: "error", title: "Test failed", body: humanError(error.message) });
    } finally { button.disabled = false; }
  }

  // ------------------------------------------------------------------ defaults vs. this session
  // Settings holds the defaults. The prompt bar can switch writer or model for this session only.
  const defaultModel = (kind) => {
    const saved = store.get(`aiCanvasModel:${kind}`, "");
    return saved === "auto" ? "" : saved;
  };
  const currentModel = (kind) => ui.sessionModel?.[kind] ?? defaultModel(kind);
  const defaultWriter = () => store.get("aiCanvasDefaultWriter", null);
  const writerOff = () => (ui.sessionWriterOff ?? !store.get("aiCanvasAutoWrite", true));
  function writerChoices() {
    const providers = A.state.providers || [];
    return providers.filter((provider) => provider.id !== "custom" || provider.configured);
  }
  const liveModelsLoaded = new Set();
  async function refreshWriterModels(providerId = A.els.providerInput.value, force = false) {
    if (!A || (!force && liveModelsLoaded.has(providerId))) return;
    const provider = (A.state.providers || []).find((item) => item.id === providerId);
    if (!provider || (!provider.configured && providerId !== "vidlab")) return;
    try {
      const result = await (await fetch(`/api/providers/${encodeURIComponent(providerId)}/models`, { cache: "no-store" })).json();
      if (!Array.isArray(result.models) || !result.models.length) return;
      liveModelsLoaded.add(providerId);
      provider.models = result.models;
      if (A.els.providerInput.value === providerId) A.renderProviderSettings();
      renderWriterButton();
      return true;
    } catch { /* keep the built-in list */ }
    return false;
  }
  function setWriterModel(modelId) {
    const select = A.els.modelInput;
    if (![...select.options].some((option) => option.value === modelId)) return;
    select.value = modelId;
    select.dispatchEvent(new Event("change"));
    renderWriterButton();
  }

  function applyWriter(id, { remember = true } = {}) {
    const select = A.els.providerInput;
    if (id === "off") {
      ui.sessionWriterOff = true;
      if (remember) store.set("aiCanvasAutoWrite", false);
    } else if ([...select.options].some((option) => option.value === id)) {
      ui.sessionWriterOff = false;
      if (remember) { store.set("aiCanvasAutoWrite", true); store.set("aiCanvasDefaultWriter", id); }
      if (select.value !== id) { select.value = id; select.dispatchEvent(new Event("change")); }
      refreshWriterModels(id);
    }
    ui.draftAutoSwitched = true;
    renderWriterButton();
    renderDefaults();
    updateComposer();
  }
  function writerGlyph(id = A.els.providerInput.value) {
    if (id === "claude_cli" || id === "anthropic") return { text: "✳", background: "#1C1C1C", label: "Claude" };
    const local = (ui.hub?.localApps || []).find((app) => app.id === id);
    if (id === "codex_cli" && !local) return { text: "◎", background: "#1C1C1C", label: "Codex" };
    if (local) return { text: local.glyph, background: "#1C1C1C", label: local.name };
    const provider = (A.state.providers || []).find((item) => item.id === id);
    return { text: (provider?.name || "?").replace(/^(Google|xAI) /, "")[0], background: PROVIDER_COLORS[id] || "var(--surface-3)", label: provider?.name || "your writer" };
  }
  function renderWriterButton() {
    if (!A) return;
    const off = writerOff();
    const glyph = writerGlyph();
    for (const target of [$("#writerGlyph"), $("#refineGlyph")]) {
      if (!target) continue;
      target.textContent = off ? "—" : glyph.text;
      target.style.background = off ? "rgba(255,255,255,.1)" : glyph.background;
    }
    const previewBtn = $("#previewButton");
    if (activeWriter || ui.chatBusy) {
      previewBtn?.classList.add("is-stop");
      $("#previewLabel").textContent = "Stop";
      if ($("#writerGlyph")) { $("#writerGlyph").textContent = "■"; $("#writerGlyph").style.background = ""; }
      if (previewBtn) previewBtn.title = "Stop prompt writer";
    } else {
      previewBtn?.classList.remove("is-stop");
      const refining = Boolean(ui.boxAI && A.els.objectiveInput.value.trim() === ui.boxAI.text);
      $("#previewLabel").textContent = refining ? "Follow up" : "Get prompt";
      $("#previewButton").title = refining ? `Chat with ${glyph.label} about this prompt (same conversation)` : `${glyph.label} turns your words, notes and references into a detailed prompt`;
    }
    renderChatHead();
    const writerButton = $("#writerButton");
    if (!writerButton) return;
    writerButton.classList.toggle("off", off);
    const modelOption = A.els.modelInput.selectedOptions?.[0];
    const modelShort = modelOption ? modelOption.textContent.split(" · ")[0].replace(/^Claude /, "").replace(/ \(latest\)$/, "").replace("Your plan's default", "") : "";
    const writerShort = writerName().replace(/ \(your subscription\)/, "").replace("Anthropic ", "").replace("Google ", "");
    const label = !modelShort ? writerShort : modelShort.toLowerCase().startsWith(writerShort.toLowerCase()) ? modelShort : `${writerShort} · ${modelShort}`;
    $("#writerButtonLabel").textContent = off ? "No writer" : label.slice(0, 40);
    $("#writerButton").title = off ? "Generate sends your words as-is. Click to choose a prompt writer." : `${writerName()} writes the prompt when you press Generate. Click to switch for this session.`;
  }
  function openWriterPicker(anchor = $("#chatWriterButton")) {
    const current = writerOff() ? "off" : A.els.providerInput.value;
    const items = writerChoices().map((provider) => {
      const locked = !provider.configured && !(ui.hub?.mockMode);
      const glyph = writerGlyph(provider.id);
      return `<button type="button" class="pop-item${provider.id === current ? " selected" : ""}${locked ? " locked" : ""}" data-writer="${esc(provider.id)}">
        <span class="pop-item-avatar" style="background:${glyph.background}">${esc(glyph.text)}</span>
        <span class="pop-item-main"><strong>${esc(provider.name)}</strong><small>${locked ? (provider.id === "claude_cli" ? "Set up Claude Code first" : "Add a key first") : provider.id === defaultWriter() ? "Default" : "Ready"}</small></span></button>`;
    }).join("");
    const html = `<div class="pop-head"><strong>Prompt writer</strong><small>Reads your words, references and notes, then writes the prompt. This choice lasts for this session.</small></div>
      <div class="pop-scroll"><button type="button" class="pop-item${current === "off" ? " selected" : ""}" data-writer="off"><span class="pop-item-avatar" style="background:var(--surface-3)">—</span><span class="pop-item-main"><strong>No writer</strong><small>Generate sends your words and notes as they are</small></span></button>${items}</div>
      ${current !== "off" ? `<div class="pop-group" style="margin:8px 14px 4px">Model · ${esc(writerName())}</div><div class="pop-scroll writer-models">${[...A.els.modelInput.options].map((option) =>
        `<button type="button" class="pop-item${option.value === A.els.modelInput.value ? " selected" : ""}" data-writer-model="${esc(option.value)}"><span class="pop-item-main"><strong>${esc(option.textContent.split(" · ")[0])}</strong>${option.textContent.includes(" · ") ? `<small>${esc(option.textContent.split(" · ").slice(1).join(" · "))}</small>` : ""}</span></button>`).join("")}</div>` : ""}
      <div class="pop-foot"><button type="button" data-make-default>Make this my default</button><button type="button" data-open-settings>Connections →</button></div>`;
    refreshWriterModels(current).then((changed) => { if (changed && !$("#popover").hidden && popoverAnchor === anchor) { closePopover(); openWriterPicker(anchor); } });
    openPopover(anchor, html, { width: 360, onOpen(pop) {
      pop.querySelectorAll("[data-writer-model]").forEach((button) => button.addEventListener("click", () => { closePopover(); setWriterModel(button.dataset.writerModel); renderChat(); toast(`Prompt writer: ${A.els.modelInput.selectedOptions[0]?.textContent.split(" · ")[0]}`, { tone: "success", timeout: 2000 }); }));
      pop.querySelectorAll("[data-writer]").forEach((button) => button.addEventListener("click", () => {
        const id = button.dataset.writer;
        const provider = writerChoices().find((item) => item.id === id);
        closePopover();
        if (provider && !provider.configured && !ui.hub?.mockMode) { openSettings(id === "claude_cli" ? "claude" : "connections"); return; }
        applyWriter(id);
        renderChat();
      }));
      pop.querySelector("[data-make-default]").addEventListener("click", () => {
        closePopover();
        applyWriter(writerOff() ? "off" : A.els.providerInput.value, { remember: true });
        renderChat();
        toast("Default prompt writer saved", { tone: "success", timeout: 2200 });
      });
      pop.querySelector("[data-open-settings]").addEventListener("click", () => openSettings("connections"));
    } });
  }
  function renderDefaults() {
    if (!A || !$("#defaultWriter")) return;
    const writer = $("#defaultWriter");
    const chosen = store.get("aiCanvasAutoWrite", true) ? (defaultWriter() || A.els.providerInput.value) : "off";
    writer.innerHTML = `<option value="off">No writer: send my words as-is</option>${writerChoices().map((provider) =>
      `<option value="${esc(provider.id)}">${esc(provider.name)}${provider.configured || ui.hub?.mockMode ? "" : " (not connected)"}</option>`).join("")}`;
    writer.value = [...writer.options].some((option) => option.value === chosen) ? chosen : "off";
    for (const kind of ["image", "video", "3d"]) {
      const select = $(`#defaultModel-${kind}`);
      const entries = catalogFor(kind);
      select.innerHTML = `<option value="">None (pick in prompt bar)</option>${entries.map((entry) => {
        const p = pickerPriceInfo(entry).text;
        return `<option value="${esc(entry.id)}">${esc(entry.label)}${p ? ` · ${esc(p)}` : ""}${isAvailable(entry) ? "" : " (needs key)"}</option>`;
      }).join("")}`;
      const def = defaultModel(kind);
      select.value = def && [...select.options].some((option) => option.value === def) ? def : "";
    }
  }

  // ------------------------------------------------------------------ filter, focus & gather (large canvases)
  const isAnnotated = (asset) => (asset.type === "image" && (asset.annotations?.length > 0)) || (asset.type === "video" && Boolean(asset.videoInstruction?.trim()));
  const FILTERS = [
    ["focus-annotated", "Focus annotated", "Move all annotated images & videos to one side and set as references", isAnnotated],
    ["select-annotated", "Select all annotated", "Select every annotated image & video without moving your layout", isAnnotated],
    ["select-annotated-videos", "Select annotated + videos", "Select all annotated items plus every video clip", (asset) => isAnnotated(asset) || asset.type === "video"],
    ["selected", "Current selection", "Focus on what you have selected right now", (asset) => A.state.selectedAssetIds.includes(asset.id)],
    ["images", "Images", "", (asset) => asset.type === "image" && !asset.modelSrc],
    ["videos", "Videos", "", (asset) => asset.type === "video"],
    ["3d", "3D models", "", (asset) => Boolean(asset.modelSrc)],
    ["generated", "Generated results", "Everything AI made on this canvas", (asset) => Boolean(asset.generation)],
  ];
  function selectAnnotatedAssets({ includeVideos = false } = {}) {
    const picked = A.state.assets.filter((asset) => isAnnotated(asset) || (includeVideos && asset.type === "video"));
    if (!picked.length) {
      toast("No annotated images or videos yet", { body: "Press R to mark a region on an image or video first." });
      return;
    }
    A.selectIds(picked.map((a) => a.id), []);
    updateComposer();
    toast(`Selected ${picked.length} reference${picked.length === 1 ? "" : "s"}`, { tone: "success", timeout: 2200 });
  }
  function focusAnnotated() {
    focusOn(A.state.assets.filter(isAnnotated), "annotated items");
  }
  function openFilter(anchor = $("#toolbarFilterButton")) {
    const focused = Boolean(A.state.activeScope);
    const html = `<div class="pop-head"><strong>Filter &amp; view</strong><small>Only items you drag into the prompt bar or chat are sent as references.</small></div>
      <div class="pop-scroll">${FILTERS.map(([id, label, hint, test]) => {
        const count = A.state.assets.filter(test).length;
        return `<button type="button" class="pop-item${count ? "" : " locked"}" data-filter="${id}" ${count ? "" : "disabled"}><span class="filter-option"><span class="pop-item-main"><strong>${esc(label)}</strong>${hint ? `<small>${esc(hint)}</small>` : ""}</span><span class="filter-count">${count}</span></span></button>`;
      }).join("")}
      ${focused ? `<button type="button" class="pop-item" data-filter="all"><span class="pop-item-main"><strong>Show everything</strong><small>Clear dimming &amp; include all items (keeps layout)</small></span></button>` : ""}</div>`;
    const rect = anchor.getBoundingClientRect();
    openPopover(anchor, html, { width: 350, onOpen(pop) {
      pop.style.bottom = "auto";
      pop.style.left = `${rect.right + 12}px`;
      pop.style.top = `${Math.max(70, Math.min(rect.top - 40, window.innerHeight - pop.offsetHeight - 20))}px`;
      pop.querySelectorAll("[data-filter]").forEach((button) => button.addEventListener("click", () => { closePopover(); applyFilter(button.dataset.filter); }));
    } });
  }
  function focusOn(assets, label) {
    if (!assets.length) { toast(`No ${label.toLowerCase()} on this canvas`); return; }
    if (A.state.activeScope) A.clearActiveScope(); // put a previous focus back first
    A.selectIds(assets.map((asset) => asset.id), []);
    A.setActiveScopeFromSelection();
    A.selectItem(null); // the focus itself is the reference set: marked regions + whole images in focus
    A.arrangeFocus();
    A.fitToAssets(A.state.assets);
    updateComposer();
    const rest = A.state.assets.length - assets.length;
    toast(`Focused on ${assets.length} ${label.toLowerCase()}`, { tone: "success", body: `On the right, and your active references.${rest ? ` The other ${rest} wait on the left.` : ""} Show everything puts all back in place.`,
      actions: [{ label: "Show everything", run: () => applyFilter("all") }] });
  }
  function applyFilter(id) {
    if (id === "all") { A.clearActiveScope(); A.fitToAssets(A.state.assets); updateComposer(); return; }
    if (id === "focus-annotated") { focusAnnotated(); return; }
    if (id === "select-annotated") { selectAnnotatedAssets({ includeVideos: false }); return; }
    if (id === "select-annotated-videos") { selectAnnotatedAssets({ includeVideos: true }); return; }
    const filter = FILTERS.find(([key]) => key === id);
    if (filter) focusOn(A.state.assets.filter(filter[3]), filter[1]);
  }
  // Arrange items in a tidy grid in the middle of the view (undoable).
  function gather(assets) {
    if (assets.length < 2) return;
    const before = A.captureSnapshot();
    const gap = 40;
    const rowHeight = Math.min(...assets.map((asset) => asset.height), 420);
    const scaled = assets.map((asset) => ({ asset, width: asset.width * (rowHeight / asset.height) }));
    const totalWidth = scaled.reduce((sum, item) => sum + item.width + gap, 0);
    const targetRowWidth = Math.max(rowHeight * 2, Math.sqrt(totalWidth * (rowHeight + gap)) * 1.6);
    const frame = A.stageFrame();
    const center = A.screenToWorld(frame.centerX, frame.centerY);
    const rows = [[]];
    let rowWidth = 0;
    for (const item of scaled) {
      if (rowWidth + item.width > targetRowWidth && rows[rows.length - 1].length) { rows.push([]); rowWidth = 0; }
      rows[rows.length - 1].push(item);
      rowWidth += item.width + gap;
    }
    const blockHeight = rows.length * (rowHeight + gap) - gap;
    rows.forEach((row, rowIndex) => {
      const width = row.reduce((sum, item) => sum + item.width + gap, -gap);
      let x = center.x - width / 2;
      row.forEach(({ asset, width: itemWidth }) => {
        Object.assign(asset, { x, y: center.y - blockHeight / 2 + rowIndex * (rowHeight + gap), width: itemWidth, height: rowHeight });
        x += itemWidth + gap;
      });
    });
    A.renderAll();
    A.pushHistory(before);
    A.scheduleSave();
    A.fitToAssets(assets);
    toast(`Gathered ${assets.length} items`, { tone: "success", body: "Arranged in a grid. Undo puts them back.", action: { label: "Undo", run: () => A.undo() } });
  }

  // ------------------------------------------------------------------ command palette
  function commands() {
    const list = [
      { title: "Generate image", hint: "↵", run: () => { setKind("image"); create(); } },
      { title: "Generate video", run: () => { setKind("video"); create(); } },
      { title: "Generate 3D model from selection", run: () => { setKind("3d"); create(); } },
      { title: "Get prompt from your writer", run: () => writePrompt() },
      { title: "Choose / swap model", hint: "Ctrl M", run: openModelPicker },
      { title: "Add media from this device", hint: "I", run: () => A.els.fileInput.click() },
      { title: "Draw blank image", hint: "N", run: () => A.openBlankImageEditor() },
      { title: "Paste a link (image or video page)", run: () => openPalette("link") },
      { title: "Open library", run: () => A.openCanvasTemplatePicker() },
      { title: "Open prompt chat", run: () => openDrawer("chat") },
      { title: "Open skills & prompt rules", run: () => openDrawer("skills") },
      { title: "Open current project folder", run: () => A.state.currentProject?.id ? A.openProjectFolder(A.state.currentProject.id) : toast("Open a project first") },
      { title: "New project", hint: "Alt N", run: () => A.createProject({ quick: true }) },
      { title: "Fit everything in view", hint: "0", run: () => A.fitAll() },
      { title: "Mark a region on an image", hint: "R", run: () => A.setTool("region") },
      { title: "Undo", hint: "Ctrl Z", run: () => A.undo() },
      { title: "Redo", hint: "Ctrl Y", run: () => A.redo() },
      { title: "Duplicate selection", hint: "Ctrl D", run: () => A.duplicateSelected() },
      { title: "Delete selection", hint: "Del", run: () => A.deleteSelected() },
      { title: "Export package", run: () => A.exportPackage() },
      { title: "Settings", hint: "Ctrl ,", run: () => openSettings("overview") },
      { title: "Settings: Local AI apps (Claude Code, Codex, Gemini)", run: () => openSettings("claude") },
      { title: "Settings: Local ComfyUI & Workflows", run: () => openSettings("comfy") },
      { title: "Settings: Prompt writer", run: () => openSettings("writer") },
      { title: "Toggle side panel", hint: "Ctrl \\", run: toggleDrawer },
      { title: "Keyboard shortcuts", hint: "?", run: openShortcuts },
    ];
    (A?.state.projects || []).forEach((project) => {
      if (project.id !== A.state.currentProject?.id) list.push({ title: `Open project: ${project.name}`, section: "Project", run: () => A.loadProject(project.id) });
    });
    const selectedImage = A?.getSelectedAssets().find((a) => a.type === "image" && !a.modelSrc);
    const selectedSingle = A?.getSelectedAssets().length === 1 ? A.getSelectedAssets()[0] : null;
    (ui.comfy?.workflows || []).forEach((wf) => {
      if (wf.kind === "tool" && selectedSingle) {
        list.unshift({ title: `ComfyUI: ${wf.name} (on selection)`, section: "ComfyUI", run: () => runComfyToolWorkflow(wf.id, selectedSingle) });
      } else if (wf.kind === "image" || wf.kind === "video") {
        list.push({ title: `ComfyUI Workflow: ${wf.name}`, section: "ComfyUI", run: () => { setKind(wf.kind); setModel(`comfy:${wf.id}`); create(); } });
      }
    });
    if (selectedImage) {
      list.unshift(
        { title: "Edit selected image in Image Studio", section: "Image", run: () => A.openImageEditor(selectedImage) },
        { title: "Generate Depth / Normal / Edge Maps for selected image", section: "Image", run: () => {
          const el = document.querySelector(`[data-asset-id="${CSS.escape(selectedImage.id)}"]`);
          const r = el ? el.getBoundingClientRect() : { left: window.innerWidth / 2, top: window.innerHeight / 2, width: 0, height: 0 };
          A.openMapRadialMenu(selectedImage, r.left + r.width / 2, r.top + r.height / 2);
        } },
      );
    }
    return list;
  }
  let paletteMode = "command";
  let paletteIndex = 0;
  let paletteItems = [];
  function openPalette(mode = "command") {
    closePopover();
    paletteMode = mode;
    $("#commandPalette").hidden = false;
    const input = $("#paletteInput");
    input.value = "";
    input.placeholder = mode === "link" ? "Paste an image URL or a video page link, then press Enter" : "Type a command, a project, or describe something to create…";
    paletteIndex = 0;
    renderPalette();
    setTimeout(() => input.focus(), 0);
  }
  function score(title, query) {
    const t = title.toLowerCase(), q = query.toLowerCase().trim();
    if (!q) return 1;
    if (t.includes(q)) return 100 - t.indexOf(q);
    let i = 0;
    for (const ch of q) { i = t.indexOf(ch, i); if (i < 0) return 0; i += 1; }
    return 10;
  }
  function renderPalette() {
    const query = $("#paletteInput").value;
    const list = $("#paletteList");
    if (paletteMode === "link") {
      paletteItems = /^https?:\/\/\S+$/i.test(query.trim()) ? [{ title: `Import ${query.trim()}`, run: () => importLink(query.trim()) }] : [];
    } else {
      paletteItems = commands().map((c) => ({ ...c, score: score(c.title, query) })).filter((c) => c.score > 0).sort((a, b) => b.score - a.score).slice(0, 12);
      if (query.trim().length > 3) {
        const text = query.trim();
        paletteItems.push({ title: `Generate ${KIND_LABEL[ui.kind]}: “${text}”`, section: "Create", run: () => { A.els.objectiveInput.value = text; A.els.objectiveInput.dispatchEvent(new Event("input")); A.setDraft(""); create({ brief: text }); } },
          { title: `Use as brief: “${text}”`, section: "Create", run: () => { A.els.objectiveInput.value = text; A.els.objectiveInput.dispatchEvent(new Event("input")); A.els.objectiveInput.focus(); } });
      }
    }
    paletteIndex = Math.min(paletteIndex, Math.max(0, paletteItems.length - 1));
    list.innerHTML = paletteItems.length ? "" : `<p class="palette-empty">${paletteMode === "link" ? "Paste a full https:// link." : "No matching commands."}</p>`;
    paletteItems.forEach((item, index) => {
      const row = document.createElement("button");
      row.type = "button";
      row.className = `palette-item${index === paletteIndex ? " active" : ""}`;
      row.setAttribute("role", "option");
      row.innerHTML = `<span>${esc(item.title)}</span>${item.hint ? `<kbd>${esc(item.hint)}</kbd>` : item.section ? `<small>${esc(item.section)}</small>` : ""}`;
      row.addEventListener("click", () => runPalette(index));
      row.addEventListener("mousemove", () => { if (paletteIndex !== index) { paletteIndex = index; renderPalette(); } });
      list.append(row);
    });
  }
  function runPalette(index) {
    const item = paletteItems[index];
    $("#commandPalette").hidden = true;
    if (item) item.run();
  }
  const importLink = (url) => (/\.(png|jpe?g|webp|gif)(?:[?#]|$)/i.test(url) ? A.importImageUrl(url) : A.importVideoUrl(url));

  // ------------------------------------------------------------------ shortcuts
  const SHORTCUTS = [
    ["Ctrl K", "Search & commands"], ["Ctrl M", "Swap model"], ["↵", "Generate (in the bar)"], ["Shift ↵", "New line"], ["1 · 2 · 3", "Image · Video · 3D"],
    ["V", "Select"], ["R", "Mark a region"], ["H / Space", "Pan"], ["I", "Add media"], ["N", "Draw blank image"],
    ["0", "Fit to screen"], ["Ctrl Z / Y", "Undo / Redo"], ["Ctrl D", "Duplicate"], ["Del", "Delete (undo-able)"],
    ["Ctrl G", "Group selection"], ["Shift A", "Focus on selection"], ["Ctrl V", "Paste image, video or link"], ["Ctrl \\", "Side panel"],
    ["Ctrl ,", "Settings"], ["Alt N", "New project"], ["/", "Jump to the prompt bar"], ["Double-click", "Library · wheel (maps/edit) · frames · 3D"],
  ];
  function openShortcuts() {
    $("#shortcutGrid").innerHTML = SHORTCUTS.map(([keys, label]) => `<div><span>${esc(label)}</span><kbd>${esc(keys)}</kbd></div>`).join("");
    $("#shortcutSheet").hidden = false;
  }

  // ------------------------------------------------------------------ agent (Claude via MCP) bridge
  async function pollAgent() {
    try {
      const response = await fetch(`/api/agent/events?after=${ui.agentCursor ?? 0}`, { cache: "no-store" });
      if (response.ok) {
        const data = await response.json();
        const first = ui.agentCursor === null;
        ui.agentCursor = data.cursor;
        const wasConnected = ui.hub?.agent?.agentConnected;
        if (ui.hub) ui.hub.agent = { agentConnected: data.agentConnected, lastAgentAt: data.lastAgentAt };
        if (Boolean(wasConnected) !== Boolean(data.agentConnected)) renderHub();
        if (!first) for (const event of data.events) await applyAgentEvent(event);
      }
    } catch { /* server restarting */ }
    sendPresence();
    setTimeout(pollAgent, 2500);
  }
  async function applyAgentEvent(event) {
    if (event.projectId && A.state.currentProject?.id !== event.projectId) {
      if (event.type === "add_media") toast("Claude added media to another project");
      return;
    }
    if (event.type === "set_prompt") {
      if (event.objective) { A.els.objectiveInput.value = event.objective; A.els.objectiveInput.dispatchEvent(new Event("input")); }
      A.setDraft(String(event.prompt || ""), { provider: "Claude", model: "via MCP", source: "agent" });
      A.els.objectiveInput.value = String(event.prompt || "");
      ui.boxAI = { writer: "Claude (MCP)", refs: "", text: String(event.prompt || "") };
      autoGrow();
      chatRecord(event.objective || "Prompt written via MCP", String(event.prompt || ""), "Claude (MCP)", null);
      toast("Claude wrote a prompt", { tone: "success", body: String(event.prompt || "").slice(0, 120), actions: [{ label: "Generate", run: () => create() }, { label: "View", run: () => openDrawer("chat") }] });
    } else if (event.type === "add_media" && event.media?.src) {
      const asset = await placeMedia(event.media);
      ui.takes.unshift({ id: `take-${event.seq}`, kind: event.media.kind, prompt: event.media.name, modelLabel: "Claude", status: "done", thumb: asset?.src, assetId: asset?.id, startedAt: Date.now() });
      toast("Claude added to your canvas", { tone: "success", body: event.media.name, action: asset ? { label: "Show", run: () => A.focusCanvasAsset(asset) } : null });
    } else if (event.type === "toast" && event.message) {
      toast("Message from Claude", { body: event.message });
    }
  }
  function sendPresence() {
    if (!A) return;
    const presence = { projectId: A.state.currentProject?.id || null, projectName: A.state.currentProject?.name || "",
      objective: A.els.objectiveInput.value.trim(), prompt: A.state.aiDraft?.finalPrompt || "", selectedAssetIds: A.state.selectedAssetIds };
    const signature = JSON.stringify(presence);
    if (signature === ui.lastPresence) return;
    ui.lastPresence = signature;
    fetch("/api/agent/presence", { method: "POST", headers: { "Content-Type": "application/json" }, body: signature }).catch(() => { ui.lastPresence = ""; });
  }

  // ------------------------------------------------------------------ wiring
  const isTyping = (target) => target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || target?.isContentEditable;

  function wire() {
    $("#styleSelect").innerHTML = STYLES.map(([id, label]) => `<option value="${id}">${esc(label)}</option>`).join("");
    $("#styleSelect").value = "";
    $("#aspectSelect").value = store.get("aiCanvasAspect", "");
    renderPills();
    $("#kindButton")?.addEventListener("click", openKindPicker);
    $$(".kind-switch [data-kind]").forEach((button) => button.addEventListener("click", () => setKind(button.dataset.kind)));
    $("#modelButton").addEventListener("click", openModelPicker);
    $("#aspectButton").addEventListener("click", openAspectPicker);
    $("#loraButton")?.addEventListener("click", openLoraPicker);
    $("#comfyRefreshLorasBtn")?.addEventListener("click", () => loadComfyLoras().then(() => toast("Refreshed local LoRAs", { timeout: 1500 })));
    $("#updateAvailableBtn")?.addEventListener("click", () => openSettings("overview"));
    $("#updaterCheckBtn")?.addEventListener("click", () => checkAppUpdates(true));
    $("#updaterApplyBtn")?.addEventListener("click", () => applyAppUpdate());
    $("#updaterRestartBtn")?.addEventListener("click", () => restartAndReload());
    $$("[data-mcp-preset]").forEach((btn) => btn.addEventListener("click", () => {
      const kind = btn.dataset.mcpPreset;
      const box = $("#mcpAddTarget");
      if (!box) return;
      if (kind === "url") box.value = "https://your-mcp-server.example/mcp";
      else if (kind === "npx") box.value = "npx -y @your-org/image-mcp-server";
      else if (kind === "json") box.value = '{\n  "mcpServers": {\n    "my-server": {\n      "command": "npx",\n      "args": ["-y", "your-mcp-package"]\n    }\n  }\n}';
      box.focus();
    }));
    const syncCustomProtocolField = () => {
      const pf = $("#customApiProtocolField");
      if (pf) pf.hidden = $("#customApiKind")?.value === "writer";
    };
    $("#customApiKind")?.addEventListener("change", syncCustomProtocolField);
    $$("[data-custom-preset]").forEach((btn) => btn.addEventListener("click", () => {
      const p = btn.dataset.customPreset;
      const details = $("#customApiDetails");
      if (details) details.open = true;
      const map = {
        ollama: { kind: "writer", name: "Ollama (Local)", base: "http://127.0.0.1:11434/v1", model: "llama3.2-vision", protocol: "openai" },
        lmstudio: { kind: "writer", name: "LM Studio", base: "http://127.0.0.1:1234/v1", model: "vision-model", protocol: "openai" },
        openai_compat: { kind: "writer", name: "OpenAI-compatible LLM", base: "https://api.deepseek.com/v1", model: "deepseek-chat", protocol: "openai" },
        custom_image: { kind: "image", name: "Custom Image API", base: "https://api.example.com/v1", model: "image-v1", protocol: "openai" },
        custom_video: { kind: "video", name: "Custom Video API", base: "https://api.example.com/v1/video/generations", model: "video-v1", protocol: "generic_json" },
      }[p];
      if (!map) return;
      $("#customApiKind").value = map.kind;
      $("#customApiName").value = map.name;
      $("#customApiBase").value = map.base;
      $("#customApiModel").value = map.model;
      $("#customApiProtocol").value = map.protocol;
      syncCustomProtocolField();
      $("#customApiBase").focus();
    }));
    $("#customApiForm")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const statusEl = $("#customApiStatus");
      if (statusEl) statusEl.textContent = "Saving…";
      try {
        const res = await fetch("/api/custom-apis", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            kind: $("#customApiKind").value,
            name: $("#customApiName").value.trim(),
            apiBase: $("#customApiBase").value.trim(),
            model: $("#customApiModel").value.trim(),
            protocol: $("#customApiProtocol").value,
            apiKey: $("#customApiKey").value.trim(),
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || "Could not save custom API.");
        if (statusEl) statusEl.textContent = "Saved ✓";
        $("#customApiKey").value = "";
        await loadHub();
        await A?.checkProviderHealth?.();
        toast("Custom API connected", { tone: "success", timeout: 2200 });
      } catch (err) {
        if (statusEl) statusEl.textContent = humanError(err.message);
        toast("Couldn't add custom API", { tone: "error", body: humanError(err.message) });
      }
    });

    $("#modelIdInput").addEventListener("change", async () => {
      const entry = selectedEntry();
      const val = $("#modelIdInput").value.trim();
      if (!entry) return;
      store.set(`aiCanvasModelId:${entry.id}`, val);
      if (entry.provider === "replicate" && val.includes("/")) {
        try {
          const res = await fetch(`/api/providers/replicate/schema?model=${encodeURIComponent(val)}`);
          const data = res.ok ? await res.json() : null;
          if (data?.params) {
            entry.params = data.params;
            Object.assign(entry, data.caps || {});
            updateComposer();
          }
        } catch { /* keep defaults on offline error */ }
      }
    });
    $("#gpuChip")?.addEventListener("click", toggleGpuMenu);
    $("#studioCreateButton").addEventListener("click", () => { if (liveRuns.size) stopAllRuns(); else create(); });
    $("#previewButton").addEventListener("click", () => {
      if (activeWriter || ui.chatBusy) { stopWriter(); return; }
      if (ui.boxAI && A.els.objectiveInput.value.trim() === ui.boxAI.text && sourcesKey(chatSources()) === ui.boxAI.refs) {
        openChat();
        return;
      }
      writePrompt();
    });
    $("#clearPromptButton").addEventListener("click", () => { A.setDraft(""); updateComposer(); toast("Using your own words again", { body: "Generate now uses what you typed in the bar." }); });
    $("#dockAiPromptEdit").addEventListener("click", () => openDrawer("chat"));
    const input = A.els.objectiveInput;
    input.addEventListener("input", () => {
      if (!input.value.trim()) ui.boxAI = null;
      autoGrow(); updateComposer();
      const applied = chatState().messages.find((m) => m.role === "assistant" && m.applied === "bar");
      if (applied && input.value.trim() !== (applied.prompt || "").trim()) { applied.applied = false; applied._undo = null; renderChat(); }
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) { event.preventDefault(); event.stopPropagation(); create(); }
      else if (event.key === "Backspace" && !input.value && !event.isComposing && !event.ctrlKey && !event.metaKey && !event.altKey) { if (removeLastReference("dock")) event.preventDefault(); }
    });

    $("#hubPill").addEventListener("click", () => openSettings("connections"));
    ui.count = Math.max(1, Math.min(4, Number(store.get("aiCanvasCount", 1)) || 1));
    $("#dockThreadExit").addEventListener("click", () => { ui.threadOverride = null; A.selectItem(null); updateComposer(); A.els.objectiveInput.focus(); });
    $("#dockThreadView").addEventListener("click", () => {
      openDrawer("chat");
    });
    $("#chatWriterButton")?.addEventListener("click", () => openWriterPicker($("#chatWriterButton")));
    $("#chatForm").addEventListener("submit", (event) => {
      event.preventDefault();
      if (activeWriter || ui.chatBusy) { stopWriter(); return; }
      sendChat($("#chatInput").value);
    });
    $("#chatInput").addEventListener("input", () => {
      const el = $("#chatInput");
      el.style.height = "auto";
      el.style.height = `${Math.min(160, el.scrollHeight)}px`;
      renderChatAttachments();
      const before = el.value.slice(0, el.selectionStart ?? el.value.length);
      const match = before.match(/(?:^|\s)\/([a-z0-9_-]*)$/i);
      if (match) openSlashMenu(match[1]);
      else closeSlashMenu();
    });
    $("#chatInput").addEventListener("keydown", (event) => {
      event.stopPropagation();
      const menu = $("#chatSlashMenu");
      if (menu && !menu.hidden) {
        if (event.key === "ArrowDown" && ui.slashMatches.length) {
          event.preventDefault();
          ui.slashIndex = (ui.slashIndex + 1) % ui.slashMatches.length;
          menu.querySelectorAll(".chat-slash-item").forEach((el, i) => el.classList.toggle("active", i === ui.slashIndex));
          return;
        }
        if (event.key === "ArrowUp" && ui.slashMatches.length) {
          event.preventDefault();
          ui.slashIndex = (ui.slashIndex - 1 + ui.slashMatches.length) % ui.slashMatches.length;
          menu.querySelectorAll(".chat-slash-item").forEach((el, i) => el.classList.toggle("active", i === ui.slashIndex));
          return;
        }
        if ((event.key === "Enter" || event.key === "Tab") && ui.slashMatches.length) {
          event.preventDefault();
          pickSlashSkill(ui.slashMatches[ui.slashIndex]?.id);
          return;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          closeSlashMenu();
          return;
        }
      }
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) { event.preventDefault(); sendChat($("#chatInput").value); }
      else if (event.key === "Backspace" && !$("#chatInput").value && !event.isComposing && !event.ctrlKey && !event.metaKey && !event.altKey) { if (removeLastReference("chat")) event.preventDefault(); }
    });
    $("#chatSkillButton")?.addEventListener("click", (event) => {
      event.stopPropagation();
      const menu = $("#chatSlashMenu");
      if (menu && !menu.hidden) closeSlashMenu();
      else { ui.slashIndex = 0; openSlashMenu("", { all: true }); $("#chatInput").focus(); }
    });
    $("#chatNew").addEventListener("click", () => startNewChatThread());
    $("#chatHistoryToggle")?.addEventListener("click", () => toggleChatHistory());
    $("#chatHistoryNew")?.addEventListener("click", () => startNewChatThread());
    $("#chatHistorySearch")?.addEventListener("input", () => renderChatHistory());
    $("#chatLog")?.addEventListener("scroll", updateChatScrollButton, { passive: true });
    $("#chatScrollDown")?.addEventListener("click", () => {
      const log = $("#chatLog");
      if (log) log.scrollTo({ top: log.scrollHeight, behavior: "smooth" });
    });
    window.addEventListener("aicanvas:chat-open", () => { closeSlashMenu(); renderChat(); });
    window.addEventListener("aicanvas:skills-open", () => loadSkills());

    const bindSkillDrop = (target, showHint = false) => {
      if (!target) return;
      target.addEventListener("dragover", (event) => {
        if (!event.dataTransfer?.types?.includes("application/x-aicanvas-skill")) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
        if (showHint && $("#chatDropHint")) $("#chatDropHint").hidden = false;
      });
      target.addEventListener("dragleave", (event) => {
        if (showHint && $("#chatDropHint") && !target.contains(event.relatedTarget)) $("#chatDropHint").hidden = true;
      });
      target.addEventListener("drop", (event) => {
        const skillId = event.dataTransfer?.getData("application/x-aicanvas-skill");
        if (!skillId) return;
        event.preventDefault();
        if ($("#chatDropHint")) $("#chatDropHint").hidden = true;
        attachChatSkill(skillId, { open: true });
      });
    };
    bindSkillDrop($('[data-tab="chat"]'), false);
    bindSkillDrop($("#chatTab"), true);

    $("#skillsNew")?.addEventListener("click", () => {
      const form = $("#skillsNewForm");
      form.hidden = !form.hidden;
      if (!form.hidden) { $("#skillsNewName").value = ""; $("#skillsNewName").focus(); }
    });
    $("#skillsNewCancel")?.addEventListener("click", () => { $("#skillsNewForm").hidden = true; });
    $("#skillsNewForm")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const name = $("#skillsNewName").value.trim();
      const folder = $("#skillsNewFolder")?.value || "";
      if (!name) return;
      try {
        const response = await fetch("/api/skills", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name, folder }),
        });
        const created = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(created.error || "Couldn't create skill.");
        $("#skillsNewForm").hidden = true;
        await loadSkills();
        openSkillEditor(created.id);
      } catch (error) {
        toast("Couldn't create skill", { tone: "error", body: humanError(error.message) });
      }
    });
    $("#skillsSearch")?.addEventListener("input", () => renderSkills());
    $("#skillsRescan")?.addEventListener("click", async () => { await loadSkills(); toast("Rescanned local skills", { timeout: 1500 }); });
    $("#skillBack")?.addEventListener("click", () => {
      ui.activeSkill = null;
      $("#skillEditor").hidden = true;
      $("#skillsBrowse").hidden = false;
    });
    $$("[data-skill-view]").forEach((btn) => btn.addEventListener("click", () => {
      const mode = btn.dataset.skillView;
      $$("[data-skill-view]").forEach((b) => b.classList.toggle("on", b.dataset.skillView === mode));
      const preview = mode === "preview";
      $("#skillEditorText").hidden = preview;
      $("#skillEditorPreview").hidden = !preview;
      if (preview) $("#skillEditorPreview").innerHTML = renderMarkdown(stripFrontMatter($("#skillEditorText").value) || $("#skillEditorText").value);
    }));
    $("#skillEditorText")?.addEventListener("input", () => {
      ui.skillDirty = true;
      $("#skillEditorDirty").hidden = false;
      $("#skillEditorStatus").textContent = "Unsaved changes";
    });
    $("#skillEditorText")?.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
        event.preventDefault();
        saveSkillEditor();
      }
    });
    $("#skillEditorPin")?.addEventListener("click", () => { if (ui.activeSkill) togglePinSkill(ui.activeSkill.id); });
    $("#skillUseInChat")?.addEventListener("click", () => { if (ui.activeSkill) attachChatSkill(ui.activeSkill.id, { open: true }); });
    $("#skillSave")?.addEventListener("click", () => saveSkillEditor());
    $("#skillsTab")?.addEventListener("dragover", (event) => {
      if (event.dataTransfer?.types?.includes("Files")) { event.preventDefault(); event.dataTransfer.dropEffect = "copy"; }
    });
    $("#skillsTab")?.addEventListener("drop", async (event) => {
      const file = [...(event.dataTransfer?.files || [])].find((f) => /\.(md|txt)$/i.test(f.name));
      if (!file) return;
      event.preventDefault();
      try {
        const content = await file.text();
        const name = file.name.replace(/\.(md|txt)$/i, "").replace(/[-_]+/g, " ");
        const response = await fetch("/api/skills", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name, content }),
        });
        const created = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(created.error || "Couldn't import skill.");
        await loadSkills();
        openSkillEditor(created.id);
        toast(`Imported ${created.name}`, { tone: "success", timeout: 2200 });
      } catch (error) {
        toast("Couldn't import skill", { tone: "error", body: humanError(error.message) });
      }
    });
    $("#toolbarFilterButton").addEventListener("click", (event) => openFilter(event.currentTarget));
    window.addEventListener("aicanvas:providers", () => { renderDefaults(); renderWriterButton(); });
    $("#mcpAddForm").addEventListener("submit", addMcp);
    $("#comfyStarterBtn")?.addEventListener("click", async (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      const busy = toast("Setting up starter workflows", { tone: "busy", body: "Starting ComfyUI and reading your installed models…" });
      try {
        const response = await fetch("/api/comfy/starters", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || "ComfyUI didn't answer.");
        ui.comfy = result;
        renderComfySettings(); renderOverview(); await loadHub();
        busy.update({ tone: "success", title: `${result.added || 0} workflows added`, body: `Using ${result.checkpoints?.[0] || "your model"}. Pick them in the model picker under ComfyUI (local).` });
      } catch (error) {
        busy.update({ tone: "error", title: "Couldn't add starter workflows", body: humanError(error.message) });
      } finally { button.disabled = false; }
    });
    // The quick-action bar lives inside the canvas: a press on it must not start a canvas
    // gesture (which hides the bar before the click lands).
    $("#selectionBar").addEventListener("pointerdown", (event) => event.stopPropagation());
    $("#viewerMarkFrame")?.addEventListener("click", () => {
      const viewer = $("#videoFrameViewer");
      const video = viewer.querySelector('[data-field="viewer-video"]');
      const asset = A.state.assets.find((item) => item.id === viewer.dataset.assetId) || A.getSelectedAssets().find((item) => item.type === "video");
      const time = Number(video?.currentTime) || 0;
      viewer.querySelector('[data-action="close-frame-viewer"]')?.click();
      if (!viewer.hidden) viewer.hidden = true;
      if (asset) markVideoFrame(asset, time);
    });
    try { new BroadcastChannel("ai-canvas-mcp").onmessage = () => loadHub().then(() => { renderMcp(); toast("MCP connection signed in", { tone: "success", timeout: 2400 }); }); } catch { /* old browser */ }
    $("#defaultWriter").addEventListener("change", () => { applyWriter($("#defaultWriter").value, { remember: true }); toast("Default prompt writer saved", { tone: "success", timeout: 2000 }); });
    $$("[id^=defaultModel-]").forEach((select) => select.addEventListener("change", () => {
      store.set(`aiCanvasModel:${select.dataset.kind}`, select.value);
      if (ui.sessionModel) delete ui.sessionModel[select.dataset.kind];
      renderModelButton();
      toast(`Default ${KIND_LABEL[select.dataset.kind]} model saved`, { tone: "success", timeout: 2000 });
    }));
    $("#storageOptimize").addEventListener("click", (event) => storageAction("localize", event.currentTarget));
    $("#storageClean").addEventListener("click", (event) => storageAction("clean", event.currentTarget));
    $("#storageCache").addEventListener("click", (event) => storageAction("clear-cache", event.currentTarget));
    $("#storageTrash").addEventListener("click", (event) => storageAction("empty-trash", event.currentTarget));
    $("#localAppsRecheck").addEventListener("click", async () => { await A.checkProviderHealth?.(); await loadHub(); loadLocalApps(); });
    $$("[data-copy-text]").forEach((button) => button.addEventListener("click", async () => { await A.copyTextToClipboard(button.dataset.copyText); toast("Copied", { tone: "success", timeout: 2000 }); }));
    $("#drawerToggle").addEventListener("click", toggleDrawer);
    $("#collapsePanelButton").addEventListener("click", () => store.set("aiCanvasDrawer", false));
    $("#commandPaletteButton").addEventListener("click", () => openPalette());
    $("#toolbarImportButton").addEventListener("click", () => A.els.fileInput.click());
    $("#toolbarNewCanvasButton")?.addEventListener("click", () => A.openBlankImageEditor());
    $("#toolbarShortcutsButton").addEventListener("click", openShortcuts);
    $("#emptyDrawButton")?.addEventListener("click", () => A.openBlankImageEditor());
    $("#emptyLinkButton").addEventListener("click", () => openPalette("link"));
    $("#emptyPromptButton").addEventListener("click", () => input.focus());
    $("#emptySetup").addEventListener("click", () => openSettings("connections"));
    $("#topbarGuideButton")?.addEventListener("click", openOnboarding);

    $("#setupChecklistModal")?.addEventListener("click", (event) => {
      if (event.target.id === "setupChecklistModal" || event.target.closest("[data-action='close-setup-checklist']")) {
        $("#setupChecklistModal").hidden = true;
      }
    });
    $("#setupInstallAllBtn")?.addEventListener("click", () => installDependency("core", $("#setupInstallLog")));
    $("#setupRecheckBtn")?.addEventListener("click", () => loadSystemDependencies().then(renderSetupChecklist));
    $("#setupDismissBtn")?.addEventListener("click", () => {
      store.set("aiCanvasSetupDismissed", true);
      $("#setupChecklistModal").hidden = true;
      if (store.get("aiCanvasOnboarded", false) !== true) openOnboarding();
    });
    $("#setupOpenOnboardingBtn")?.addEventListener("click", () => {
      $("#setupChecklistModal").hidden = true;
      openOnboarding();
    });

    $("#onboardingModal")?.addEventListener("click", (event) => {
      if (event.target.id === "onboardingModal" || event.target.closest("[data-action='close-onboarding']")) closeOnboarding();
    });
    $("#onboardingDoneBtn")?.addEventListener("click", closeOnboarding);
    $("#onboardingChecklistBtn")?.addEventListener("click", () => {
      closeOnboarding();
      openSetupChecklist();
    });

    $("#installMapsBtn")?.addEventListener("click", () => installDependency("maps"));
    $("#mapsTierSelect")?.addEventListener("change", async (event) => {
      const tier = event.target.value;
      try {
        const res = await fetch("/api/system/maps-tier", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tier }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || "Could not update map preset.");
        if (sysDeps && data.mapModels) sysDeps.mapModels = data.mapModels;
        renderMapModelsSettings();
        toast("Map model quality preset updated", { tone: "success", timeout: 1800 });
      } catch (error) {
        toast("Couldn't save map preset", { tone: "error", body: humanError(error.message) });
      }
    });

    $$("#settingsSheet [data-section]").forEach((button) => button.addEventListener("click", () => showSettingsSection(button.dataset.section)));
    $("#settingsSheet").addEventListener("click", async (event) => {
      if (event.target.id === "settingsSheet" || event.target.closest("[data-action='close-settings']")) { closeSheets(); return; }
      const add = event.target.closest("[data-add]");
      if (add) { const form = $(`#settingsSheet form[data-form="${add.dataset.add}"]`); form.hidden = !form.hidden; form.querySelector("input")?.focus(); return; }
      const remove = event.target.closest("[data-remove]");
      if (remove) {
        const response = await fetch(`/api/hub/${encodeURIComponent(remove.dataset.remove)}/credential`, { method: "DELETE" });
        toast(response.ok ? `${connectionName(remove.dataset.remove)} key removed` : "Couldn't remove the key", { tone: response.ok ? "info" : "error" });
        await loadHub(); A.checkProviderHealth();
        return;
      }
      const copy = event.target.closest("[data-copy]");
      if (copy) { await A.copyTextToClipboard($(`#${copy.dataset.copy}`).textContent); toast("Copied to clipboard", { tone: "success", timeout: 2200 }); }
    });
    $("#settingsSheet").addEventListener("submit", async (event) => {
      const form = event.target.closest("form[data-form]");
      if (!form) return;
      event.preventDefault();
      const field = form.querySelector("input");
      if (field.value.trim() && await saveKey(form.dataset.form, field.value.trim(), $("#quickKeyStatus"))) field.value = "";
    });
    $("#quickKeyForm").addEventListener("submit", async (event) => {
      event.preventDefault();
      const field = $("#quickKeyInput");
      const key = field.value.trim();
      if (!key) return;
      const id = detectKey(key);
      if (!id) { $("#quickKeyStatus").textContent = "We couldn't tell which service this key is for. Use Add key on the right row below."; $("#quickKeyStatus").dataset.tone = "error"; return; }
      if (await saveKey(id, key, $("#quickKeyStatus"))) field.value = "";
    });
    $("#shortcutSheet").addEventListener("click", (event) => { if (event.target.id === "shortcutSheet" || event.target.closest("[data-action='close-shortcuts']")) closeSheets(); });
    $("#modelViewerSheet").addEventListener("click", (event) => { if (event.target.id === "modelViewerSheet" || event.target.closest("[data-action='close-model-viewer']")) closeSheets(); });
    $("#commandPalette").addEventListener("click", (event) => { if (event.target.id === "commandPalette") closeSheets(); });
    $("#paletteInput").addEventListener("input", () => { paletteIndex = 0; renderPalette(); });
    $("#paletteInput").addEventListener("keydown", (event) => {
      if (event.key === "ArrowDown") { event.preventDefault(); paletteIndex = Math.min(paletteItems.length - 1, paletteIndex + 1); renderPalette(); }
      else if (event.key === "ArrowUp") { event.preventDefault(); paletteIndex = Math.max(0, paletteIndex - 1); renderPalette(); }
      else if (event.key === "Enter") { event.preventDefault(); runPalette(paletteIndex); }
      else if (event.key === "Escape") { event.preventDefault(); closeSheets(); }
    });
    document.addEventListener("pointerdown", (event) => {
      if (!$("#popover").hidden && !event.target.closest("#popover") && !event.target.closest("[aria-expanded='true']")) closePopover();
    }, true);
    window.addEventListener("resize", closePopover);

    window.addEventListener("aicanvas:open-settings", (event) => openSettings(event.detail?.section));
    window.addEventListener("aicanvas:open-3d", (event) => open3D(A.findAsset(event.detail.assetId)));
    window.addEventListener("aicanvas:import-glb", (event) => importGlb(event.detail.file));
    window.addEventListener("aicanvas:add-ref", (event) => attachRefAssets(event.detail?.assetIds || [], event.detail?.target || "dock"));
    window.addEventListener("aicanvas:browse-folder", (event) => openFolderBrowser(event.detail || {}));
    $("#folderPickerSheet")?.addEventListener("click", (event) => {
      if (event.target.id === "folderPickerSheet" || event.target.closest("[data-action='close-folder-picker']")) {
        $("#folderPickerSheet").hidden = true;
      }
    });
    $("#folderPickerUp")?.addEventListener("click", () => {
      if (folderBrowserState.parentPath) loadFolderBrowserDir(folderBrowserState.parentPath);
    });
    $("#folderPickerPathForm")?.addEventListener("submit", (event) => {
      event.preventDefault();
      loadFolderBrowserDir($("#folderPickerPath")?.value.trim() || "");
    });
    $("#folderPickerCopy")?.addEventListener("click", async () => {
      const target = folderBrowserState.selectedPath || folderBrowserState.currentPath;
      if (target) {
        await A.copyTextToClipboard(target);
        toast("Copied folder path", { timeout: 1400 });
      }
    });
    $("#folderPickerSelect")?.addEventListener("click", async () => {
      const chosen = folderBrowserState.selectedPath || folderBrowserState.currentPath;
      $("#folderPickerSheet").hidden = true;
      if (chosen && typeof folderBrowserState.onSelect === "function") {
        await folderBrowserState.onSelect(chosen);
      }
    });
    $("#skillsFoldersButton")?.addEventListener("click", () => openSettings("skills"));
    $("#customSkillFolderBrowse")?.addEventListener("click", () => {
      pickLocalFolder({
        title: "Choose a skills folder",
        subtitle: "Single-click a folder to highlight, double-click to open",
        onSelect: async (chosenPath) => {
          const existing = (ui.customSkillFolders || []).map((f) => f.path);
          await saveCustomSkillFolders([...existing, chosenPath]);
          toast("Added skill folder", { tone: "success", body: chosenPath, timeout: 2200 });
        },
      });
    });
    $("#comfyBrowseDir")?.addEventListener("click", () => {
      pickLocalFolder({
        title: "Choose your ComfyUI folder (containing main.py)",
        initialDir: $("#comfyInstallDir")?.value.trim() || "",
        onSelect: async (chosenPath) => {
          if ($("#comfyInstallDir")) $("#comfyInstallDir").value = chosenPath;
          const response = await fetch("/api/comfy/config", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ installDir: chosenPath }),
          });
          const data = await response.json().catch(() => ({}));
          if (response.ok) {
            ui.comfy = data;
            renderComfySettings();
            toast("ComfyUI folder linked", { tone: "success", body: data.detectedMainPy ? "Detected main.py & Python runtime" : chosenPath });
          }
        },
      });
    });
    $("#comfyStartBtn")?.addEventListener("click", async () => {
      const btn = $("#comfyStartBtn");
      btn.disabled = true;
      btn.textContent = "Starting…";
      try {
        const res = await fetch("/api/comfy/start", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || "Could not start ComfyUI.");
        ui.comfy = data;
        renderComfySettings();
        toast("ComfyUI running in background", { tone: "success" });
      } catch (err) {
        toast("Couldn't start ComfyUI", { tone: "error", body: humanError(err.message) });
      } finally {
        btn.disabled = false;
        btn.textContent = "Start";
      }
    });
    $("#comfyStopBtn")?.addEventListener("click", async () => {
      const res = await fetch("/api/comfy/stop", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      if (res.ok) {
        ui.comfy = await res.json();
        renderComfySettings();
        toast("Stopped background ComfyUI", { timeout: 1800 });
      }
    });
    $("#comfyFreeVramBtn")?.addEventListener("click", async () => {
      const res = await fetch("/api/comfy/free", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      if (res.ok) toast("ComfyUI VRAM unloaded", { tone: "success", timeout: 1800 });
    });
    $("#comfyConfigForm")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      try {
        const res = await fetch("/api/comfy/config", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            installDir: $("#comfyInstallDir")?.value.trim() || "",
            serverUrl: $("#comfyServerUrl")?.value.trim() || "http://127.0.0.1:8188",
            extraArgs: $("#comfyExtraArgs")?.value.trim() || "",
            autoStart: Boolean($("#comfyAutoStart")?.checked),
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || "Could not save ComfyUI settings.");
        ui.comfy = data;
        renderComfySettings();
        toast("ComfyUI settings saved", { tone: "success", timeout: 1800 });
      } catch (err) {
        toast("Invalid ComfyUI setting", { tone: "error", body: humanError(err.message) });
      }
    });
    $("#comfyImportWorkflowBtn")?.addEventListener("click", () => $("#comfyWorkflowFileInput")?.click());
    $("#comfyWorkflowFileInput")?.addEventListener("change", async (event) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (!file) return;
      try {
        const workflow = JSON.parse(await file.text());
        const res = await fetch("/api/comfy/workflows/inspect", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ workflow }),
        });
        const info = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(info.error || "Invalid ComfyUI API JSON.");
        ui.comfyInspected = { workflow, info };
        const form = $("#comfyBindForm");
        form.hidden = false;
        $("#comfyBindName").value = file.name.replace(/\.json$/i, "").replace(/[_-]+/g, " ").trim();
        const hasVideoOut = (info.outputs || []).some((o) => o.mediaType === "video");
        $("#comfyBindKind").value = hasVideoOut ? "video" : "image";
        const optList = (items, emptyLabel) => `<option value="">${esc(emptyLabel)}</option>`
          + (items || []).map((n) => `<option value="${esc(n.id)}">#${esc(n.id)} · ${esc(n.title)} (${esc(n.classType)})</option>`).join("");
        $("#comfyBindPrompt").innerHTML = optList(info.promptInputs, "None (no text prompt)");
        $("#comfyBindPrompt").value = info.suggestedBindings?.promptNodeId || "";
        $("#comfyBindOutput").innerHTML = (info.outputs || []).map((n) => `<option value="${esc(n.id)}">#${esc(n.id)} · ${esc(n.title)} (${esc(n.mediaType)})</option>`).join("");
        $("#comfyBindOutput").value = info.suggestedBindings?.outputNodeId || "";
        $("#comfyBindImage1").innerHTML = optList(info.imageInputs, "None (text-only)");
        $("#comfyBindImage1").value = info.suggestedBindings?.imageNodeIds?.[0] || "";
        const secondaryItems = [...(info.imageInputs || []), ...(info.videoInputs || [])];
        $("#comfyBindSecondary").innerHTML = optList(secondaryItems, "None");
        $("#comfyBindSecondary").value = info.suggestedBindings?.videoNodeId || info.suggestedBindings?.imageNodeIds?.[1] || "";
        $("#comfyBindName").focus();
      } catch (err) {
        toast("Couldn't inspect workflow", { tone: "error", body: humanError(err.message) });
      }
    });
    $("#comfyBindCancel")?.addEventListener("click", () => {
      ui.comfyInspected = null;
      if ($("#comfyBindForm")) $("#comfyBindForm").hidden = true;
    });
    $("#comfyBindForm")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!ui.comfyInspected) return;
      const { workflow, info } = ui.comfyInspected;
      const secVal = $("#comfyBindSecondary")?.value || "";
      const isSecVideo = (info.videoInputs || []).some((v) => v.id === secVal);
      const imageNodeIds = [$("#comfyBindImage1")?.value, !isSecVideo ? secVal : ""].filter(Boolean);
      const videoNodeId = isSecVideo ? secVal : (info.suggestedBindings?.videoNodeId || "");
      try {
        const res = await fetch("/api/comfy/workflows", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: $("#comfyBindName").value.trim(),
            kind: $("#comfyBindKind").value,
            workflow,
            bindings: {
              promptNodeId: $("#comfyBindPrompt").value,
              imageNodeIds,
              videoNodeId,
              sizeNodeId: info.suggestedBindings?.sizeNodeId || "",
              seedNodeIds: info.suggestedBindings?.seedNodeIds || [],
              outputNodeId: $("#comfyBindOutput").value,
              randomizeSeed: Boolean($("#comfyBindRandomSeed")?.checked),
            },
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || "Could not save workflow shortcut.");
        ui.comfy = data;
        ui.comfyInspected = null;
        $("#comfyBindForm").hidden = true;
        renderComfySettings();
        renderModelButton();
        toast("ComfyUI workflow shortcut added", { tone: "success", timeout: 2200 });
      } catch (err) {
        toast("Couldn't save workflow", { tone: "error", body: humanError(err.message) });
      }
    });
    $("#customSkillFolderForm")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const field = $("#customSkillFolderInput");
      const raw = field?.value.trim();
      if (!raw) return;
      const existing = (ui.customSkillFolders || []).map((f) => f.path);
      await saveCustomSkillFolders([...existing, raw]);
      field.value = "";
    });
    // OS files: arm the targets while a file drag is over the window; the drop handlers below do the import.
    const fileDrag = (event) => event.dataTransfer?.types?.includes("Files");
    const endFileDrag = () => { if (RefDrag.isOn() && fileDragging) RefDrag.end(); fileDragging = false; };
    let fileDragging = false;
    window.addEventListener("dragenter", (event) => {
      if (!fileDrag(event) || RefDrag.isOn()) return;
      fileDragging = true;
      RefDrag.begin({ count: Math.max(1, event.dataTransfer.items?.length || 1), files: true });
    }, true);
    window.addEventListener("dragover", (event) => {
      if (!fileDragging) return;
      const target = RefDrag.move(event.clientX, event.clientY);
      if (target) { event.preventDefault(); event.dataTransfer.dropEffect = "copy"; }
      RefDrag.setWatchdog(endFileDrag, 400);
    }, true);
    window.addEventListener("dragleave", (event) => { if (fileDragging && event.relatedTarget === null) endFileDrag(); }, true);
    window.addEventListener("dragend", endFileDrag, true);
    window.addEventListener("drop", endFileDrag, false);
    for (const dropHost of [$("#dock"), $("#chatTab")]) {
      if (!dropHost) continue;
      dropHost.addEventListener("dragover", (event) => { if (fileDrag(event)) event.preventDefault(); });
      dropHost.addEventListener("drop", (event) => {
        if (event.dataTransfer?.files?.length) {
          event.preventDefault();
          event.stopPropagation();
          endFileDrag();
          handleRefFileDrop(event.dataTransfer.files, dropHost.id);
        }
      });
    }
    window.addEventListener("aicanvas:nodes-selection", () => {
      const live = new Set(nodeSelectedAssetIds());
      ui.chatNodeExcluded = new Set([...ui.chatNodeExcluded].filter((id) => live.has(id)));
      chatAttSignature = "";
      renderChatAttachments(true);
    });
    window.addEventListener("aicanvas:view", () => { ui.chatNodeExcluded.clear(); chatAttSignature = ""; refsSignature = null; renderChatAttachments(true); updateComposer(); });
    window.addEventListener("aicanvas:deleted", (event) => toast(`Removed ${event.detail.description}`, { body: "Files stay in the project until you free up space.", action: { label: "Undo", run: () => A.undo() }, timeout: 7000 }));
    let conflictToast = null;
    window.addEventListener("aicanvas:conflict", (event) => {
      conflictToast?.close();
      conflictToast = toast(`${event.detail.name || "This project"} changed in another window`, { tone: "error", timeout: 0,
        body: "Saving is paused here so newer work isn't overwritten.",
        actions: [{ label: "Load latest", run: () => A.reloadCurrentProject() }, { label: "Keep this version", run: () => A.forceSaveProject() }] });
    });
    window.addEventListener("aicanvas:conflict-cleared", () => { conflictToast?.close(); conflictToast = null; });
    window.addEventListener("aicanvas:notice",(event) => toast(event.detail.title, { tone: event.detail.tone, body: event.detail.body }));

    document.addEventListener("keydown", (event) => {
      if (window.AICanvasImageEditor?.isOpen?.()) return;
      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      if (mod && key === "k") { event.preventDefault(); event.stopPropagation(); $("#commandPalette").hidden ? openPalette() : closeSheets(); return; }
      if (mod && key === "m") { event.preventDefault(); event.stopPropagation(); openModelPicker(); return; }
      if (mod && key === ",") { event.preventDefault(); openSettings("overview"); return; }
      if (mod && event.key === "Enter") { event.preventDefault(); create(); return; }
      if (mod && event.key === "\\") { event.preventDefault(); toggleDrawer(); return; }
      if (event.key === "Escape" && !$("#popover").hidden) { event.preventDefault(); event.stopPropagation(); closePopover(); return; }
      if (event.key === "Escape" && anySheetOpen()) { event.preventDefault(); event.stopPropagation(); closeSheets(); return; }
      if (isTyping(event.target) || anySheetOpen() || mod) return;
      if (event.key === "?") { event.preventDefault(); openShortcuts(); }
      else if (event.key === "/") { event.preventDefault(); input.focus(); }
      else if (!event.shiftKey && !event.altKey && key === "f") { event.preventDefault(); openFilter(); }
      else if (event.altKey && key === "n") { event.preventDefault(); A.createProject({ quick: true }); }
      else if (!event.shiftKey && !event.altKey && key === "n") { event.preventDefault(); A.openBlankImageEditor(); }
      else if (!event.shiftKey && !event.altKey && key === "i") { event.preventDefault(); A.els.fileInput.click(); }
      else if (!event.shiftKey && !event.altKey && ["1", "2", "3"].includes(event.key)) setKind(["image", "video", "3d"][Number(event.key) - 1]);
    }, true);
  }

  // The tab-bar "+" opens a menu: new project, or open a recent one (most people come back to existing work).
  function wireProjectMenu() {
    const button = $("#topCreateProjectButton");
    if (!button) return;
    button.title = "New or open project";
    button.setAttribute("aria-label", "New or open project");
    const ago = (iso) => {
      const t = Date.parse(iso || ""); if (!t) return "";
      const m = Math.round((Date.now() - t) / 60000);
      return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
    };
    const render = (pop) => {
      const current = A.state.currentProject?.id;
      const list = (A.state.projects || []).filter((p) => p.id !== current)
        .sort((x, y) => String(y.updatedAt || "").localeCompare(String(x.updatedAt || ""))).slice(0, 8);
      pop.querySelector(".pm-list").innerHTML = list.length
        ? list.map((p) => `<button type="button" class="pop-item" data-open="${esc(p.id)}"><span class="pop-item-main"><strong>${esc(p.name || "Untitled")}</strong><small>${esc([p.assetCount ? `${p.assetCount} item${p.assetCount === 1 ? "" : "s"}` : "Empty", ago(p.updatedAt)].filter(Boolean).join(" · "))}</small></span></button>`).join("")
        : `<p class="pm-empty">No other projects yet</p>`;
      pop.querySelectorAll("[data-open]").forEach((item) => item.addEventListener("click", () => { closePopover(); A.loadProject(item.dataset.open); }));
    };
    button.addEventListener("click", (event) => {
      event.stopImmediatePropagation();
      event.preventDefault();
      openPopover(button, `<div class="pm">
        <button type="button" class="pop-item pm-new" data-new><span class="pop-item-main"><strong>New project</strong></span></button>
        <div class="pm-head">Open</div><div class="pm-list"><p class="pm-empty">Loading…</p></div>
        <button type="button" class="pm-all" data-all>All projects…</button></div>`, { width: 280, onOpen(pop) {
        pop.querySelector("[data-new]").addEventListener("click", () => { closePopover(); A.createProject({ quick: true }); });
        pop.querySelector("[data-all]").addEventListener("click", () => { closePopover(); $("#openProjectsButton")?.click(); });
        render(pop);
        A.refreshProjects?.().then(() => { if (pop.isConnected && pop.querySelector(".pm-list")) render(pop); });
      } });
    }, true);
  }
  function boot() {
    A = window.AICanvas;
    if (!A) return;
    document.documentElement.classList.add("dark");
    wire();
    wireProjectMenu();
    A.setExportSourceProvider?.(() => {
      const barPrompt = A.els.objectiveInput.value.trim() || A.state.aiDraft?.finalPrompt || "";
      const thread = (ui.boxAI?.threadId && chatStoreState().threads.find((t) => t.id === ui.boxAI.threadId)) || chatState();
      const threadSources = resolveThreadRegistrySources(thread);
      const dockSources = referenceSources({ items: referencePlan().items, parent: null, kind: ui.kind }).sources;
      const pool = [];
      const seenPool = new Set();
      for (const s of [...threadSources, ...(ui.boxAI?.sources || []), ...dockSources]) {
        if (!s?.asset?.id) continue;
        const liveAsset = A.findAsset(s.asset.id);
        if (!liveAsset) continue;
        const liveAnn = s.annotation?.id ? (liveAsset.annotations || []).find((a) => a.id === s.annotation.id) : null;
        if (s.annotation?.id && !liveAnn) continue;
        const key = s.refName || `${liveAsset.id}:${liveAnn?.id || "full"}`;
        if (seenPool.has(key)) continue;
        seenPool.add(key);
        pool.push({ ...s, asset: liveAsset, annotation: liveAnn || null });
      }
      const cited = filterSourcesReferencedInPrompt(barPrompt, pool);
      const exportSources = cited.length ? cited : dockSources;
      return {
        sources: exportSources,
        prompt: barPrompt,
        draft: A.state.aiDraft,
      };
    });
    setKind(ui.kind);
    if (store.get("aiCanvasDrawer", false)) A.togglePanel(false); else A.togglePanel(true);
    loadHub();
    loadSkills();
    loadComfy();
    setTimeout(() => checkAppUpdates(false), 3500);
    loadSystemDependencies().then((deps) => {
      if (!deps) return;
      const missingReq = (deps.readiness?.missingRequired || []).length > 0;
      const dismissed = store.get("aiCanvasSetupDismissed", false) === true;
      if (missingReq || (deps.readiness?.needsSetup && !dismissed)) {
        openSetupChecklist();
      } else if (store.get("aiCanvasOnboarded", false) !== true) {
        openOnboarding();
      }
    });
    setInterval(() => { syncProjectRuns(); updateComposer(); }, 500);
    requestAnimationFrame(selectionBarFrame);
    pollAgent();
    window.AICanvasRuns = { list: () => historyRuns().map((run) => ({ ...run })), recipeFor, estimate: estimateCost, pickerPrice: (entry) => pickerPriceInfo(entry).text, quote,
      begin: runBegin, end: runEnd, stop: stopRun, stopAll: stopAllRuns, active: () => liveRuns.size, has: (id) => liveRuns.has(id), stoppedError };
    window.AICanvasStudio = { create, writePrompt, openSettings, openPalette, toast, loadHub, openDrawer,
      promptInstallService, openSetupChecklist, openOnboarding,
      // used by node mode
      catalogFor, isAvailable, autoEntry, currentModel, prettyModelName, writerReady, writerName, writerGlyph, humanError, compactImage, placeMedia,
      kindLabel: KIND_LABEL, connectionName, comfyWorkflows: () => ui.comfy?.workflows || [], comfyLoras: () => ui.comfyLoras || [], getComfyLoras: () => ui.selectedComfyLoras || [], loadComfy };
    window.dispatchEvent(new Event("aicanvas:studio-ready"));
  }
  if (window.AICanvas) boot(); else window.addEventListener("aicanvas:ready", boot, { once: true });
})();
