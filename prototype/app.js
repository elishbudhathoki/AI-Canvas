(() => {
  "use strict";

  const FALLBACK_PROVIDERS = [
    {
      id: "gemini", name: "Google Gemini", defaultModel: "gemini-3.6-flash", configured: false,
      models: [
        { id: "gemini-3.6-flash", name: "Gemini 3.6 Flash", note: "Balanced" },
        { id: "gemini-3.1-pro-preview", name: "Gemini 3.1 Pro Preview", note: "Quality" },
        { id: "gemini-3.5-flash-lite", name: "Gemini 3.5 Flash-Lite", note: "Economical" },
      ],
    },
    {
      id: "openai",
      name: "OpenAI",
      defaultModel: "gpt-5.6-terra",
      configured: false,
      models: [
        { id: "gpt-5.6-terra", name: "GPT-5.6 Terra", note: "Balanced" },
        { id: "gpt-5.6-sol", name: "GPT-5.6 Sol", note: "Highest quality" },
        { id: "gpt-5.6-luna", name: "GPT-5.6 Luna", note: "Economical" },
      ],
    },
    { id: "groq", name: "Groq", defaultModel: "qwen/qwen3.6-27b", configured: false,
      models: [{ id: "qwen/qwen3.6-27b", name: "Qwen 3.6 27B", note: "Fast vision" }] },
    { id: "openrouter", name: "OpenRouter", defaultModel: "google/gemini-3.8-flash", configured: false,
      models: [{ id: "google/gemini-3.8-flash", name: "Gemini 3.8 Flash", note: "Vision" },
        { id: "openai/gpt-5.6-luna", name: "GPT-5.6 Luna", note: "Vision" }] },
    { id: "anthropic", name: "Anthropic Claude", defaultModel: "claude-sonnet-5", configured: false,
      models: [{ id: "claude-sonnet-5", name: "Claude Sonnet 5", note: "Vision" }] },
    { id: "xai", name: "xAI Grok", defaultModel: "grok-4.7", configured: false,
      models: [{ id: "grok-4.7", name: "Grok 4.7", note: "Vision" }] },
    { id: "mistral", name: "Mistral", defaultModel: "mistral-small-latest", configured: false,
      models: [{ id: "mistral-small-latest", name: "Mistral Small", note: "Vision" }] },
    { id: "custom", name: "Custom API", defaultModel: "vision-model", configured: false,
      models: [{ id: "vision-model", name: "Enter model ID below", note: "" }] },
  ];

  const state = {
    tool: "select",
    scale: 1,
    panX: 80,
    panY: 70,
    assets: [],
    selected: null,
    selectedAssetIds: [],
    selectedAnnotationIds: [],
    groups: [],
    activeScope: null,
    isSpaceDown: false,
    interaction: null,
    annotationCounter: 0,
    aiDraft: null,
    draftController: null,
    draftRequestId: 0,
    lastDraftError: "",
    providerModel: "gemini-3.6-flash",
    providerModels: { gemini: "gemini-3.6-flash", openai: "gpt-5.6-terra" },
    providerId: "gemini",
    imageDetail: "high",
    exportPreferences: { copyPrompt: true, openFolder: true, highestQualityMedia: true },
    workspacePreferences: { lastActiveProjectId: null, openProjectIds: [] },
    workspaceTabsInitialized: false,
    preferencesSaveTimer: null,
    providers: cloneProviderRegistry(FALLBACK_PROVIDERS),
    mockMode: false,
    projects: [],
    currentProject: null,
    openProjectIds: new Set(),
    projectBaseRevision: null,
    projectConflict: null,
    saveInFlight: null,
    renamingProjectId: null,
    folderSaveTimer: null,
    projectSaveRevision: 0,
    projectSwitching: false,
    history: { past: [], future: [], limit: 80 },
    saveTimer: null,
    database: null,
    videoJobs: new Map(),
    videoProxyJobs: new Map(),
    videoFilmstripCache: new Map(),
    mapDownloads: new Map(),
    pendingPreviews: new Map(),
    mapEngine: localStorage.getItem("ai-canvas-map-engine") === "comfyui" ? "comfyui" : "built-in",
    comfyUrl: localStorage.getItem("ai-canvas-comfy-url") || "http://127.0.0.1:8188",
  };

  const els = {
    shell: document.querySelector(".app-shell"),
    workspace: document.querySelector("#workspace"),
    scene: document.querySelector("#scene"),
    emptyState: document.querySelector("#emptyState"),
    modeHint: document.querySelector("#modeHint"),
    activeScopeCanvasBadge: document.querySelector("#activeScopeCanvasBadge"),
    activeScopeCanvasText: document.querySelector("#activeScopeCanvasText"),
    clearActiveScopeCanvasButton: document.querySelector("#clearActiveScopeCanvasButton"),
    fileInput: document.querySelector("#fileInput"),
    emptyImportButton: document.querySelector("#emptyImportButton"),
    toolbarFitButton: document.querySelector("#toolbarFitButton"),
    undoButton: document.querySelector("#undoButton"),
    redoButton: document.querySelector("#redoButton"),
    clearButton: document.querySelector("#clearButton"),
    toolbarSettingsButton: document.querySelector("#toolbarSettingsButton"),
    collapseToolbarButton: document.querySelector("#collapseToolbarButton"),
    exportButton: document.querySelector("#exportButton"),
    previewButton: document.querySelector("#previewButton"),
    mockDraftButton: document.querySelector("#mockDraftButton"),
    aiSettings: document.querySelector("#aiSettings"),
    providerStatus: document.querySelector("#providerStatus"),
    providerInput: document.querySelector("#providerInput"),
    customModelInput: document.querySelector("#customModelInput"),
    customApiBaseInput: document.querySelector("#customApiBaseInput"),
    customApiBaseField: document.querySelector("#customApiBaseField"),
    modelInput: document.querySelector("#modelInput"),
    imageDetailInput: document.querySelector("#imageDetailInput"),
    apiKeyInput: document.querySelector("#apiKeyInput"),
    keyHint: document.querySelector("#keyHint"),
    saveProviderButton: document.querySelector("#saveProviderButton"),
    removeProviderButton: document.querySelector("#removeProviderButton"),
    copyPromptOnExportInput: document.querySelector("#copyPromptOnExportInput"),
    openFolderOnExportInput: document.querySelector("#openFolderOnExportInput"),
    highestQualityMediaInput: document.querySelector("#highestQualityMediaInput"),
    panel: document.querySelector("#panel"),
    collapsePanelButton: document.querySelector("#collapsePanelButton"),
    expandPanelButton: document.querySelector("#expandPanelButton"),
    objectiveInput: document.querySelector("#objectiveInput"),
    formatInput: document.querySelector("#formatInput"),
    saveInstructionTemplateButton: document.querySelector("#saveInstructionTemplateButton"),
    importInstructionTemplateButton: document.querySelector("#importInstructionTemplateButton"),
    instructionTemplateFileInput: document.querySelector("#instructionTemplateFileInput"),
    instructionTemplateShelf: document.querySelector("#instructionTemplateShelf"),
    instructionTemplateNameForm: document.querySelector("#instructionTemplateNameForm"),
    instructionTemplateNameInput: document.querySelector("#instructionTemplateNameInput"),
    instructionTemplateNameError: document.querySelector("#instructionTemplateNameError"),
    cancelInstructionTemplateNameButton: document.querySelector("#cancelInstructionTemplateNameButton"),
    referenceList: document.querySelector("#referenceList"),
    cropCount: document.querySelector("#cropCount"),
    scopeTitle: document.querySelector("#scopeTitle"),
    scopeDescription: document.querySelector("#scopeDescription"),
    setActiveScopeButton: document.querySelector("#setActiveScopeButton"),
    clearActiveScopeButton: document.querySelector("#clearActiveScopeButton"),
    createGroupButton: document.querySelector("#createGroupButton"),
    groupShelf: document.querySelector("#groupShelf"),
    promptOutputBlock: document.querySelector("#promptOutputBlock"),
    promptOutput: document.querySelector("#promptOutput"),
    promptStatus: document.querySelector("#promptStatus"),
    promptErrorActions: document.querySelector("#promptErrorActions"),
    retryDraftButton: document.querySelector("#retryDraftButton"),
    regeneratePromptButton: document.querySelector("#regeneratePromptButton"),
    restorePromptButton: document.querySelector("#restorePromptButton"),
    copyPromptButton: document.querySelector("#copyPromptButton"),
    promptTab: document.querySelector("#promptTab"),
    selectionTab: document.querySelector("#selectionTab"),
    projectsTab: document.querySelector("#projectsTab"),
    settingsTab: document.querySelector("#settingsTab"),
    selectionEmpty: document.querySelector("#selectionEmpty"),
    selectionDetails: document.querySelector("#selectionDetails"),
    statusText: document.querySelector("#statusText"),
    saveText: document.querySelector("#saveText"),
    zoomText: document.querySelector("#zoomText"),
    projectTabs: document.querySelector("#projectTabs"),
    topCreateProjectButton: document.querySelector("#topCreateProjectButton"),
    openProjectsButton: document.querySelector("#openProjectsButton"),
    currentProjectName: document.querySelector("#currentProjectName"),
    projectsFolderPath: document.querySelector("#projectsFolderPath"),
    newProjectNameInput: document.querySelector("#newProjectNameInput"),
    createProjectButton: document.querySelector("#createProjectButton"),
    saveProjectButton: document.querySelector("#saveProjectButton"),
    refreshProjectsButton: document.querySelector("#refreshProjectsButton"),
    projectList: document.querySelector("#projectList"),
    providerConnection: document.querySelector("#providerConnection"),
    providerConnectionTitle: document.querySelector("#providerConnectionTitle"),
    videoJobsBlock: document.querySelector("#videoJobsBlock"),
    videoJobCount: document.querySelector("#videoJobCount"),
    videoJobList: document.querySelector("#videoJobList"),
  };

  function cloneProviderRegistry(providers) {
    return providers.map((provider) => ({ ...provider, models: provider.models.map((model) => ({ ...model })) }));
  }

  const DB_NAME = "ai-canvas-prototype";
  const DB_VERSION = 2;
  const DB_STORE = "projects";
  const TEMPLATE_STORE = "canvas-templates";
  const DB_KEY = "default-project";

  function uid(prefix) {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function formatDuration(seconds) {
    const value = Math.max(0, Number(seconds) || 0);
    const minutes = Math.floor(value / 60);
    const remaining = Math.floor(value % 60);
    return `${minutes}:${String(remaining).padStart(2, "0")}`;
  }

  function formatVideoResolution(width, height) {
    const pixelsWide = Math.round(Number(width) || 0);
    const pixelsHigh = Math.round(Number(height) || 0);
    return pixelsWide > 0 && pixelsHigh > 0 ? `${pixelsWide}×${pixelsHigh}` : "Resolution unavailable";
  }

  function formatVideoTime(seconds) {
    const value = Math.max(0, Number(seconds) || 0);
    return `${formatDuration(value)}.${String(Math.floor((value % 1) * 1000)).padStart(3, "0")}`;
  }

  function titleCase(value) {
    return value
      .trim()
      .replace(/[-_]+/g, " ")
      .replace(/\b\w/g, (char) => char.toUpperCase());
  }

  function annotationLetter(index) {
    let value = index + 1;
    let result = "";
    while (value > 0) {
      value -= 1;
      result = String.fromCharCode(65 + (value % 26)) + result;
      value = Math.floor(value / 26);
    }
    return result;
  }

  function nextReferenceNumber() {
    return state.assets.reduce((maximum, asset) => Math.max(maximum, asset.referenceNumber || 0), 0) + 1;
  }

  function slugify(value) {
    return value
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 36) || "reference";
  }

  function parseInstruction(raw) {
    const normalized = raw.trim().replace(/\s+/g, " ");
    const split = normalized.match(/^(.*?)(?:\s+(?:without|no|exclude|excluding|remove|ignore)\s+)(.+)$/i);
    const subject = (split?.[1] || normalized || "reference").trim().replace(/[\s,;:.]+$/g, "");
    const excluded = (split?.[2] || "").trim().replace(/[\s,;:.]+$/g, "");
    const label = titleCase(subject.replace(/^(use|keep|take|match|reference)\s+/i, ""));
    const description = `A focused crop corresponding to the instruction: ${normalized}`;
    const use = normalized;
    const avoid = excluded ? `Do not include or reproduce ${excluded}.` : "";
    return { label: label || "Reference", description, use, avoid };
  }

  function setStatus(message) {
    els.statusText.textContent = message;
  }

  function clone(value) {
    return window.structuredClone ? window.structuredClone(value) : JSON.parse(JSON.stringify(value));
  }

  function captureSnapshot() {
    return {
      assets: clone(state.assets),
      selected: clone(state.selected),
      selectedAssetIds: clone(state.selectedAssetIds),
      selectedAnnotationIds: clone(state.selectedAnnotationIds),
      groups: clone(state.groups),
      activeScope: clone(state.activeScope),
      panX: state.panX,
      panY: state.panY,
      scale: state.scale,
      annotationCounter: state.annotationCounter,
      aiDraft: clone(state.aiDraft),
      providerModel: els.modelInput.value || state.providerModel,
      providerModels: { ...state.providerModels, [els.providerInput.value]: els.modelInput.value },
      providerId: els.providerInput.value || state.providerId,
      imageDetail: els.imageDetailInput.value || state.imageDetail,
      objective: els.objectiveInput.value,
      format: els.formatInput.value,
    };
  }

  function snapshotsDiffer(left, right) {
    return JSON.stringify(left) !== JSON.stringify(right);
  }

  function updateHistoryButtons() {
    els.undoButton.disabled = state.history.past.length === 0;
    els.redoButton.disabled = state.history.future.length === 0;
  }

  function draftFingerprint() {
    return JSON.stringify({
      objective: els.objectiveInput.value.trim(),
      draftingInstructions: els.formatInput.value.trim(),
      provider: els.providerInput.value,
      model: els.modelInput.value,
      imageDetail: els.imageDetailInput.value,
      activeScope: state.activeScope,
      references: getCompiledReferences().map(({ asset, annotation, filename }) => ({
        filename,
        assetId: asset.id,
        annotationId: annotation.id,
        instruction: annotation.rawInstruction,
        region: [annotation.x, annotation.y, annotation.width, annotation.height],
      })),
      videos: getCompiledVideoReferences().map(({ asset, filename, instruction }) => ({
        filename,
        assetId: asset.id,
        instruction,
        duration: asset.duration,
      })),
    });
  }

  function normalizeDraft(draft) {
    if (!draft?.finalPrompt) return null;
    const finalPrompt = String(draft.finalPrompt);
    return {
      ...draft,
      finalPrompt,
      originalPrompt: String(draft.originalPrompt || finalPrompt),
      edited: Boolean(draft.edited || finalPrompt !== String(draft.originalPrompt || finalPrompt)),
      stale: Boolean(draft.stale),
      fingerprint: draft.fingerprint || null,
    };
  }

  function renderPromptState() {
    const draft = normalizeDraft(state.aiDraft);
    state.aiDraft = draft;
    if (!draft) {
      els.promptOutputBlock.hidden = !state.lastDraftError;
      els.promptOutput.value = "";
      els.promptStatus.textContent = state.lastDraftError || "";
      els.promptStatus.className = `prompt-status${state.lastDraftError ? " error" : ""}`;
      els.promptErrorActions.hidden = !state.lastDraftError;
      els.restorePromptButton.disabled = true;
      return;
    }
    els.promptOutputBlock.hidden = false;
    if (els.promptOutput.value !== draft.finalPrompt) els.promptOutput.value = draft.finalPrompt;
    els.restorePromptButton.disabled = draft.finalPrompt === draft.originalPrompt;
    els.promptErrorActions.hidden = !state.lastDraftError;
    if (state.lastDraftError) {
      els.promptStatus.textContent = state.lastDraftError;
      els.promptStatus.className = "prompt-status error";
    } else if (draft.stale) {
      els.promptStatus.textContent = draft.staleReason || "References or instructions changed. Regenerate before exporting.";
      els.promptStatus.className = "prompt-status warning";
    } else if (draft.edited) {
      els.promptStatus.textContent = "Edited manually. Your changes are saved and will be exported.";
      els.promptStatus.className = "prompt-status";
    } else {
      const source = draft.source === "vision-model" ? `${draft.provider || "AI"} / ${draft.model}` : "local draft";
      els.promptStatus.textContent = `Current with canvas · ${source}`;
      els.promptStatus.className = "prompt-status";
    }
  }

  function invalidateAIDraft(reason = "References or instructions changed. Regenerate before exporting.") {
    if (!state.aiDraft) return;
    state.aiDraft.stale = true;
    state.aiDraft.staleReason = reason;
    renderPromptState();
  }

  function pushHistory(snapshot, { preserveDraft = false } = {}) {
    if (!preserveDraft) invalidateAIDraft();
    if (!snapshot || !snapshotsDiffer(snapshot, captureSnapshot())) return false;
    state.history.past.push(snapshot);
    if (state.history.past.length > state.history.limit) state.history.past.shift();
    state.history.future = [];
    updateHistoryButtons();
    scheduleSave();
    return true;
  }

  function applySnapshot(snapshot, { save = true, preserveProviderSettings = false } = {}) {
    state.assets = clone(snapshot.assets || []);
    state.assets.forEach((asset) => {
      asset.type = asset.type || "image";
      asset.annotations = asset.annotations || [];
      asset.annotations.forEach((annotation) => delete annotation.role);
      if (asset.type === "video") {
        asset.videoInstruction = asset.videoInstruction || "";
        asset.videoObservations = asset.videoObservations || [];
      }
    });
    state.selected = clone(snapshot.selected || null);
    state.selectedAssetIds = clone(snapshot.selectedAssetIds || []);
    state.selectedAnnotationIds = clone(snapshot.selectedAnnotationIds || []);
    state.groups = clone(snapshot.groups || []);
    state.activeScope = clone(snapshot.activeScope || null);
    state.panX = Number.isFinite(snapshot.panX) ? snapshot.panX : 80;
    state.panY = Number.isFinite(snapshot.panY) ? snapshot.panY : 70;
    state.scale = Number.isFinite(snapshot.scale) ? snapshot.scale : 1;
    state.annotationCounter = snapshot.annotationCounter || 0;
    state.aiDraft = normalizeDraft(clone(snapshot.aiDraft || null));
    state.lastDraftError = "";
    if (!preserveProviderSettings) {
      state.providerId = savedDefaultWriter() || state.providerId || snapshot.providerId || "claude_cli";
      state.providerModels = {
        openai: "gpt-5.6-terra",
        gemini: "gemini-3.6-flash",
        ...(snapshot.providerModels || {}),
        ...(state.providerModels || {}),
        ...savedWriterModels(),
      };
      state.providerModel = state.providerModels[state.providerId];
      state.imageDetail = localStorage.getItem("aiCanvasImageDetail") || snapshot.imageDetail || "high";
      els.providerInput.value = state.providerId;
      renderProviderSettings();
      els.imageDetailInput.value = state.imageDetail;
    }
    els.objectiveInput.value = snapshot.objective || "";
    els.formatInput.value = snapshot.format || "";
    renderAll();
    if (state.aiDraft?.fingerprint && state.aiDraft.fingerprint !== draftFingerprint()) {
      state.aiDraft.stale = true;
      state.aiDraft.staleReason = "This saved prompt no longer matches the current references.";
    }
    renderPromptState();
    if (save) scheduleSave();
  }

  function savedDefaultWriter() {
    try {
      if (localStorage.getItem("aiCanvasAutoWrite") === "false") return null;
      const id = JSON.parse(localStorage.getItem("aiCanvasDefaultWriter") || "null");
      return typeof id === "string" && id !== "off" ? id : null;
    } catch { return null; }
  }

  function savedWriterModels() {
    try { return JSON.parse(localStorage.getItem("aiCanvasWriterModels") || "{}") || {}; } catch { return {}; }
  }

  function undo() {
    const snapshot = state.history.past.pop();
    if (!snapshot) return;
    state.history.future.push(captureSnapshot());
    applySnapshot(snapshot);
    updateHistoryButtons();
    setStatus("Undid last change");
  }

  function redo() {
    const snapshot = state.history.future.pop();
    if (!snapshot) return;
    state.history.past.push(captureSnapshot());
    applySnapshot(snapshot);
    updateHistoryButtons();
    setStatus("Redid last change");
  }

  function openProjectDatabase() {
    if (state.database) return Promise.resolve(state.database);
    return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(DB_STORE)) {
          request.result.createObjectStore(DB_STORE);
        }
        if (!request.result.objectStoreNames.contains(TEMPLATE_STORE)) {
          request.result.createObjectStore(TEMPLATE_STORE, { keyPath: "id" });
        }
      };
      request.onsuccess = () => {
        state.database = request.result;
        resolve(request.result);
      };
      request.onerror = () => reject(request.error);
    });
  }

  async function saveProjectNow() {
    if (new URLSearchParams(window.location.search).has("benchmark")) return;
    try {
      const database = await openProjectDatabase();
      await new Promise((resolve, reject) => {
        const transaction = database.transaction(DB_STORE, "readwrite");
        transaction.objectStore(DB_STORE).put(captureSnapshot(), DB_KEY);
        transaction.oncomplete = resolve;
        transaction.onerror = () => reject(transaction.error);
      });
      els.saveText.textContent = "Saved locally";
    } catch (error) {
      console.error(error);
      els.saveText.textContent = "Local save failed";
    }
  }

  const windowId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const projectChannel = "BroadcastChannel" in window ? new BroadcastChannel("ai-canvas-projects") : null;
  projectChannel?.addEventListener("message", (event) => {
    const message = event.data || {};
    if (message.from === windowId || message.type !== "saved" || message.projectId !== state.currentProject?.id) return;
    if ((state.projectBaseRevision || 0) >= message.revision) return;
    // Another window saved newer work. A background window quietly catches up; a visible one asks first.
    if (document.hidden && !state.saveInFlight) reloadCurrentProject();
    else markProjectConflict(message.projectId, message.revision);
  });

  function markProjectConflict(projectId, revision) {
    clearTimeout(state.folderSaveTimer);
    if (state.projectConflict?.projectId === projectId) return;
    state.projectConflict = { projectId, revision };
    els.saveText.textContent = "Paused · changed elsewhere";
    window.dispatchEvent(new CustomEvent("aicanvas:conflict", { detail: { projectId, name: state.currentProject?.name } }));
  }

  function clearProjectConflict() {
    if (!state.projectConflict) return;
    state.projectConflict = null;
    window.dispatchEvent(new CustomEvent("aicanvas:conflict-cleared"));
  }

  async function reloadCurrentProject() {
    const project = state.currentProject;
    if (!project) return;
    clearTimeout(state.folderSaveTimer);
    clearProjectConflict();
    state.currentProject = null;
    await loadProject(project.id);
  }

  function scheduleSave() {
    if (new URLSearchParams(window.location.search).has("benchmark")) return;
    els.saveText.textContent = "Saving…";
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(saveProjectNow, 250);
    clearTimeout(state.folderSaveTimer);
    if (state.currentProject && state.projectConflict?.projectId !== state.currentProject.id) {
      state.folderSaveTimer = setTimeout(() => saveCurrentProject({ quiet: true, refresh: false }), 900);
    }
  }

  function persistProjectImmediately() {
    clearTimeout(state.folderSaveTimer);
    if (!state.currentProject) return;
    els.saveText.textContent = "Saving to project…";
    void saveCurrentProject({ quiet: true, refresh: false });
  }

  async function restoreProject() {
    try {
      const database = await openProjectDatabase();
      const snapshot = await new Promise((resolve, reject) => {
        const transaction = database.transaction(DB_STORE, "readonly");
        const request = transaction.objectStore(DB_STORE).get(DB_KEY);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      if (snapshot) {
        applySnapshot(snapshot, { save: false });
        els.saveText.textContent = "Restored locally";
        setStatus("Project restored");
        return true;
      }
      els.saveText.textContent = "Saved locally";
    } catch (error) {
      console.error(error);
      els.saveText.textContent = "Local save unavailable";
    }
    return false;
  }

  async function listCanvasTemplates() {
    const database = await openProjectDatabase();
    return new Promise((resolve, reject) => {
      const request = database.transaction(TEMPLATE_STORE, "readonly").objectStore(TEMPLATE_STORE).getAll();
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error);
    });
  }

  async function saveCanvasTemplate(assets, name) {
    const database = await openProjectDatabase();
    const template = { id: uid("template"), name: String(name || "Canvas template").slice(0, 80), assets: clone(assets), createdAt: new Date().toISOString() };
    await new Promise((resolve, reject) => {
      const transaction = database.transaction(TEMPLATE_STORE, "readwrite");
      transaction.objectStore(TEMPLATE_STORE).put(template);
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
    });
    setStatus(`${template.name} saved as a template`);
  }

  async function deleteCanvasTemplate(templateId) {
    const database = await openProjectDatabase();
    await new Promise((resolve, reject) => {
      const transaction = database.transaction(TEMPLATE_STORE, "readwrite");
      transaction.objectStore(TEMPLATE_STORE).delete(templateId);
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
    });
  }

  const libraryPicker = document.querySelector("#canvasTemplatePicker");
  const devicePreviewUrls = [];

  function closeAssetLibrary() {
    libraryPicker.hidden = true;
    devicePreviewUrls.splice(0).forEach((url) => URL.revokeObjectURL(url));
  }

  function libraryItem(preview, name, detail, action, onClick) {
    const item = document.createElement("article");
    item.className = "canvas-template-item";
    item.innerHTML = `${preview}<div class="canvas-template-copy"><strong>${escapeHtml(name)}</strong><small>${escapeHtml(detail)}</small></div><button class="button primary" type="button">${escapeHtml(action)}</button>`;
    item.querySelector(".button").addEventListener("click", onClick);
    item.dataset.search = `${name} ${detail}`.toLowerCase();
    return item;
  }

  function filterAssetLibrary() {
    const query = libraryPicker.querySelector("#assetLibrarySearch").value.trim().toLowerCase();
    libraryPicker.querySelectorAll(".canvas-template-item").forEach((item) => {
      item.hidden = Boolean(query) && !item.dataset.search.includes(query);
    });
  }

  async function renderProjectAssetLibrary() {
    const list = libraryPicker.querySelector('[data-field="asset-list"]');
    const projectId = state.currentProject?.id;
    if (!projectId) { list.innerHTML = '<p class="muted">Open a project to browse its saved assets.</p>'; return; }
    list.innerHTML = '<p class="muted">Loading project assets…</p>';
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/assets`, { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Assets could not be loaded");
      if (state.currentProject?.id !== projectId) return;
      list.replaceChildren();
      if (!result.assets.length) { list.innerHTML = '<p class="muted">No saved images or videos yet. Paste or import one to add it here.</p>'; return; }
      result.assets.forEach((asset) => {
        const job = [...state.videoJobs.values()].find((entry) => entry.result?.sourceFile === asset.sourceFile);
        const canvasAsset = state.assets.find((entry) => entry.sourceFile === asset.sourceFile);
        const name = canvasAsset?.name || job?.result?.title || asset.name;
         const preview = asset.type === "video"
           ? `<video class="canvas-template-preview" src="${escapeAttribute(asset.src)}" preload="metadata" muted playsinline aria-hidden="true"></video>`
          : `<img class="canvas-template-preview" src="${escapeAttribute(asset.src)}" alt="" loading="lazy" />`;
        const size = asset.size >= 1048576 ? `${(asset.size / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(asset.size / 1024))} KB`;
        list.append(libraryItem(preview, name, `${asset.type === "video" ? "Video" : "Image"} · ${size}${canvasAsset ? " · on canvas" : ""}`, canvasAsset ? "Add copy" : "Add", () => {
          if (state.currentProject?.id !== projectId) return;
          if (asset.type === "video") addVideo(asset.src, name, { sourceFile: asset.sourceFile });
          else addImage(asset.src, name, { sourceFile: asset.sourceFile, strictLoad: true });
          closeAssetLibrary();
        }));
      });
       filterAssetLibrary();
    } catch (error) {
      list.innerHTML = `<p class="muted">${escapeHtml(error.message || "Assets could not be loaded.")}</p>`;
    }
  }

  async function renderCanvasTemplates() {
    const list = libraryPicker.querySelector('[data-field="template-list"]');
    list.innerHTML = '<p class="muted">Loading templates…</p>';
    try {
      const templates = await listCanvasTemplates();
      list.innerHTML = templates.length ? "" : '<p class="muted">No templates yet. Select an image, video, or annotated crop and choose Save as template.</p>';
      templates.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).forEach((template) => {
        const item = document.createElement("article");
        item.className = "canvas-template-item";
        const previewAsset = template.assets[0] || {};
        const preview = previewAsset.type === "video"
           ? `<video class="canvas-template-preview" src="${escapeAttribute(previewAsset.src || "")}" preload="metadata" muted playsinline aria-hidden="true"></video>`
          : `<img class="canvas-template-preview" src="${escapeAttribute(previewAsset.src || "")}" alt="${escapeAttribute(template.name)} preview" />`;
        item.innerHTML = `${preview}<div class="canvas-template-copy"><strong>${escapeHtml(template.name)}</strong><small>${template.assets.length} reference${template.assets.length === 1 ? "" : "s"} · annotations included</small></div><div class="canvas-template-actions"><button class="text-button danger" type="button">Delete</button><button class="button primary" type="button">Use</button></div>`;
         item.dataset.search = `${template.name} template annotations`.toLowerCase();
        item.querySelector(".text-button").addEventListener("click", async () => { await deleteCanvasTemplate(template.id); renderCanvasTemplates(); });
        item.querySelector(".button").addEventListener("click", async () => {
          try {
            if (!state.currentProject) throw new Error("Open a project before using a template.");
            const projectId = state.currentProject.id;
            const copies = clone(template.assets);
            let referenceNumber = nextReferenceNumber();
            for (const asset of copies) {
              const source = String(asset.src || "");
              if (source.startsWith("data:")) asset.sourceFile = null;
              else {
                const match = source.match(/^\/api\/projects\/([a-z0-9-]+)\/(assets|media|lib)\/([^/?#]+)/);
                if (!match) throw new Error(`${asset.name || "Template media"} is no longer available.`);
                const sourceFile = asset.sourceFile || `${match[2]}/${decodeURIComponent(match[3])}`;
                if (match[1] !== projectId) {
                  const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/assets/copy`, {
                    method: "POST", headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ sourceProjectId: match[1], sourceFile, name: asset.name }),
                  });
                  const result = await response.json().catch(() => ({}));
                  if (!response.ok) throw new Error(result.error || "Template asset could not be copied.");
                  asset.sourceFile = result.sourceFile;
                  asset.src = result.src;
                } else asset.sourceFile = sourceFile;
              }
              asset.scrubProxySrc = null;
              asset.id = uid("asset"); asset.referenceNumber = referenceNumber++;
              asset.annotations = (asset.annotations || []).map((annotation) => ({ ...annotation, id: uid("annotation") }));
              asset.x += 32; asset.y += 32;
            }
            if (state.currentProject?.id !== projectId) throw new Error("Project changed while the template was loading.");
            const before = captureSnapshot();
            state.assets.push(...copies);
            renderAll(); pushHistory(before); closeAssetLibrary();
            setStatus(`${template.name} added to canvas`);
          } catch (error) { setStatus(error.message || "Template could not be added."); }
        });
        list.append(item);
      });
       filterAssetLibrary();
    } catch { list.innerHTML = '<p class="muted">Templates could not be loaded.</p>'; }
  }

  function showDeviceFolder(files) {
    devicePreviewUrls.splice(0).forEach((url) => URL.revokeObjectURL(url));
    const list = libraryPicker.querySelector('[data-field="device-list"]');
    libraryPicker.querySelector("#deviceLibrarySection").hidden = false;
    const media = [...files].filter((file) => file.type.startsWith("image/") || file.type.startsWith("video/"));
    list.innerHTML = media.length ? "" : '<p class="muted">No images or videos found in this folder.</p>';
    media.slice(0, 300).forEach((file) => {
      const url = URL.createObjectURL(file);
      devicePreviewUrls.push(url);
      const preview = file.type.startsWith("video/")
         ? `<video class="canvas-template-preview" src="${escapeAttribute(url)}" preload="metadata" muted playsinline aria-hidden="true"></video>`
        : `<img class="canvas-template-preview" src="${escapeAttribute(url)}" alt="" loading="lazy" />`;
      list.append(libraryItem(preview, file.name, file.webkitRelativePath || (file.type.startsWith("video/") ? "Video on this device" : "Image on this device"), "Add", () => {
        loadImageFile(file);
        closeAssetLibrary();
      }));
    });
    if (media.length > 300) list.insertAdjacentHTML("beforeend", '<p class="muted">Showing the first 300 media files.</p>');
    filterAssetLibrary();
  }

  function openCanvasTemplatePicker() {
    libraryPicker.hidden = false;
    libraryPicker.querySelector("#assetLibrarySearch").value = "";
    libraryPicker.querySelector("#deviceLibrarySection").hidden = true;
    renderCanvasTemplates();
    renderProjectAssetLibrary();
  }

  async function cleanupUnusedAssets() {
    const projectId = state.currentProject?.id;
    if (!projectId) return;
    if (!(await saveCurrentProject({ quiet: true, refresh: false }))) return;
    try {
      const templates = await listCanvasTemplates();
      const protectedSourceFiles = templates.flatMap((template) => (template.assets || [])
        .filter((asset) => String(asset.src || "").includes(`/api/projects/${projectId}/`))
        .map((asset) => asset.sourceFile).filter(Boolean));
      const endpoint = `/api/projects/${encodeURIComponent(projectId)}/assets/cleanup`;
      const options = { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ protectedSourceFiles }) };
      const previewResponse = await fetch(`${endpoint}-preview`, options);
      const preview = await previewResponse.json();
      if (!previewResponse.ok) throw new Error(preview.error || "Could not check unused assets");
      if (!preview.count) {
        const storageRes = await fetch("/api/storage", { cache: "no-store" });
        const storageData = await storageRes.json().catch(() => ({}));
        const reclaimable = (storageData.unusedBytes || 0) + (storageData.cacheBytes || 0) + (storageData.legacyTrashBytes || 0) + (storageData.legacyLibraryBytes || 0);
        if (reclaimable > 0) {
          const totalMb = (reclaimable / 1048576).toFixed(1);
          setStatus(`${totalMb} MB reclaimable across storage · opened Storage settings`);
          window.dispatchEvent(new CustomEvent("aicanvas:open-settings", { detail: { section: "storage" } }));
          return;
        }
        setStatus("No unused assets or cache to clean");
        return;
      }
      const size = preview.bytes >= 1048576 ? `${(preview.bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(preview.bytes / 1024))} KB`;
      if (!window.confirm(`Remove ${preview.count} unused saved file${preview.count === 1 ? "" : "s"} and free ${size}?\n\nFiles still on the canvas or used by templates are kept. Removed files cannot be recovered.`)) return;
      if (state.currentProject?.id !== projectId) return;
      const response = await fetch(endpoint, options);
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not remove unused assets");
      await renderProjectAssetLibrary();
      setStatus(`${result.count} unused saved file${result.count === 1 ? "" : "s"} removed · ${size} freed`);
    } catch (error) { setStatus(error.message || "Could not clean up assets"); }
  }

  function setTool(tool) {
    state.tool = tool;
    document.querySelectorAll(".tool[data-tool]").forEach((button) => {
      button.classList.toggle("active", button.dataset.tool === tool);
    });
    els.workspace.classList.toggle("tool-region", tool === "region");
    els.workspace.classList.toggle("tool-hand", tool === "hand");
    els.modeHint.hidden = tool !== "region";
    setStatus(tool === "region" ? "Draw a region on an image" : "Ready");
  }

  function renderTransform() {
    els.scene.style.transform = `translate(${state.panX}px, ${state.panY}px) scale(${state.scale})`;
    els.scene.style.setProperty("--inverse-scale", String(1 / state.scale));
    const gridSize = Math.max(8, 20 * state.scale);
    els.workspace.style.backgroundSize = `${gridSize}px ${gridSize}px`;
    els.workspace.style.backgroundPosition = `${state.panX % gridSize}px ${state.panY % gridSize}px`;
    els.workspace.classList.toggle("grid-hidden", state.scale < 0.35);
    // GPU-friendly while moving, re-rendered sharp when still (will-change keeps text blurry if left on).
    els.scene.classList.add("moving");
    clearTimeout(state.sharpenTimer);
    state.sharpenTimer = setTimeout(() => els.scene.classList.remove("moving"), 160);
    els.zoomText.textContent = `${Math.round(state.scale * 100)}%`;
  }

  function stageFrame() {
    const rect = els.workspace.getBoundingClientRect();
    const panelOpen = !els.shell.classList.contains("panel-collapsed");
    const insets = { left: 76, top: 72, right: panelOpen ? 408 : 20, bottom: 150 };
    const width = Math.max(200, rect.width - insets.left - insets.right);
    const height = Math.max(160, rect.height - insets.top - insets.bottom);
    return { left: rect.left + insets.left, top: rect.top + insets.top, width, height, offsetX: insets.left, offsetY: insets.top,
      centerX: rect.left + insets.left + width / 2, centerY: rect.top + insets.top + height / 2 };
  }

  function screenToWorld(clientX, clientY) {
    const rect = els.workspace.getBoundingClientRect();
    return {
      x: (clientX - rect.left - state.panX) / state.scale,
      y: (clientY - rect.top - state.panY) / state.scale,
    };
  }

  function updateEmptyState() {
    els.emptyState.hidden = state.assets.length > 0;
  }

  function loadImageFile(file) {
    if (file.type.startsWith("video/")) {
      loadVideoFile(file);
      return;
    }
    if (/\.glb$/i.test(file.name || "") || file.type === "model/gltf-binary") {
      window.dispatchEvent(new CustomEvent("aicanvas:import-glb", { detail: { file } }));
      return;
    }
    if (!file.type.startsWith("image/")) return;
    const reader = new FileReader();
    reader.onload = () => addImage(String(reader.result), file.name || "Pasted image");
    reader.readAsDataURL(file);
  }

  function loadVideoFile(file) {
    if (!file.type.startsWith("video/")) return;
    const reader = new FileReader();
    reader.onload = () => addVideo(String(reader.result), file.name || "Video reference", {
      mimeType: file.type,
    });
    reader.onerror = () => setStatus(`Could not read ${file.name || "video"}`);
    reader.readAsDataURL(file);
  }

  function importFileAsset(file) {
    return new Promise((resolve, reject) => {
      if (!file) { resolve(null); return; }
      const isVideo = file.type.startsWith("video/") || /\.(mp4|webm|mov|m4v|mkv)$/i.test(file.name || "");
      const isImage = file.type.startsWith("image/") || /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(file.name || "");
      if (!isVideo && !isImage) { resolve(null); return; }
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const dataUrl = String(reader.result);
          const asset = isVideo
            ? await addVideo(dataUrl, file.name || "Video reference", { mimeType: file.type || "video/mp4" })
            : await addImage(dataUrl, file.name || "Pasted image");
          resolve(asset || null);
        } catch (error) {
          reject(error);
        }
      };
      reader.onerror = () => reject(new Error(`Could not read ${file.name || "file"}`));
      reader.readAsDataURL(file);
    });
  }

  function formatPendingElapsed(ms) {
    const totalSeconds = Math.max(0, Math.floor(ms / 1000));
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${minutes}:${String(seconds).padStart(2, "0")}`;
  }

  function findFreeCanvasSpot({
    width = 360,
    height = 270,
    anchor = null,
    preferredSide = "right",
    reserved = [],
    gap = 32,
    excludePendingKey = null,
  } = {}) {
    const pad = Math.max(16, Math.round(gap * 0.6));
    const occupied = [
      ...state.assets.map((asset) => ({ x: asset.x, y: asset.y, width: asset.width, height: asset.height })),
      ...[...state.pendingPreviews.entries()]
        .filter(([key]) => key !== excludePendingKey)
        .map(([, pending]) => ({
          x: pending.x,
          y: pending.y,
          width: pending.width || 360,
          height: pending.height || 240,
        })),
      ...reserved,
    ];
    const isFree = (x, y) => occupied.every((item) => (
      x >= item.x + item.width + pad
      || item.x >= x + width + pad
      || y >= item.y + item.height + pad
      || item.y >= y + height + pad
    ));

    if (anchor && Number.isFinite(anchor.x) && Number.isFinite(anchor.y)) {
      const sideOrder = preferredSide === "below"
        ? ["below", "right", "left", "above"]
        : preferredSide === "left"
          ? ["left", "below", "right", "above"]
          : ["right", "below", "left", "above"];
      for (const side of sideOrder) {
        if (side === "right") {
          for (let row = 0; row < 12; row += 1) {
            for (let col = 0; col < 3; col += 1) {
              const x = Math.round(anchor.x + anchor.width + gap + col * (width + gap));
              const y = Math.round(anchor.y + row * (height + gap));
              if (isFree(x, y)) return { x, y, width, height };
            }
          }
        } else if (side === "below") {
          for (let row = 0; row < 10; row += 1) {
            for (let col = 0; col < 4; col += 1) {
              const x = Math.round(anchor.x + col * (width + gap));
              const y = Math.round(anchor.y + anchor.height + gap + row * (height + gap));
              if (isFree(x, y)) return { x, y, width, height };
            }
          }
        } else if (side === "left") {
          for (let row = 0; row < 10; row += 1) {
            for (let col = 0; col < 3; col += 1) {
              const x = Math.round(anchor.x - gap - width - col * (width + gap));
              const y = Math.round(anchor.y + row * (height + gap));
              if (isFree(x, y)) return { x, y, width, height };
            }
          }
        } else if (side === "above") {
          for (let row = 0; row < 6; row += 1) {
            for (let col = 0; col < 4; col += 1) {
              const x = Math.round(anchor.x + col * (width + gap));
              const y = Math.round(anchor.y - gap - height - row * (height + gap));
              if (isFree(x, y)) return { x, y, width, height };
            }
          }
        }
      }
      const maxRight = occupied.length
        ? Math.max(...occupied.map((item) => item.x + item.width))
        : anchor.x + anchor.width;
      return { x: Math.round(maxRight + gap), y: Math.round(anchor.y), width, height };
    }

    const center = screenToWorld(stageFrame().centerX, stageFrame().centerY);
    const cx = Math.round(center.x - width / 2);
    const cy = Math.round(center.y - height / 2);
    if (!occupied.length || isFree(cx, cy)) return { x: cx, y: cy, width, height };

    const minLeft = Math.min(...occupied.map((item) => item.x));
    const minTop = Math.min(...occupied.map((item) => item.y));
    const maxRight = Math.max(...occupied.map((item) => item.x + item.width));
    const last = occupied[occupied.length - 1];
    // Try placing beside the most recent item on the right, up to 3 columns before wrapping below.
    for (let col = 1; col <= 3; col += 1) {
      const rx = Math.round(last.x + last.width + gap + (col - 1) * (width + gap));
      const ry = Math.round(last.y);
      if (rx - minLeft <= 3 * (width + gap) && isFree(rx, ry)) return { x: rx, y: ry, width, height };
    }
    for (let row = 0; row < 10; row += 1) {
      for (let col = 0; col < 3; col += 1) {
        const x = Math.round(maxRight + gap + col * (width + gap));
        const y = Math.round(minTop + row * (height + gap));
        if (isFree(x, y)) return { x, y, width, height };
      }
    }
    return { x: Math.round(maxRight + gap), y: Math.round(minTop), width, height };
  }

  function createPendingPreview(key, title, options = {}) {
    removePendingPreview(key);
    const width = Number.isFinite(options.width) ? Math.round(options.width) : 360;
    const height = Number.isFinite(options.height) ? Math.round(options.height) : 240;
    const hasPos = Number.isFinite(options.x) && Number.isFinite(options.y);
    const spot = hasPos
      ? { x: Math.round(options.x), y: Math.round(options.y) }
      : findFreeCanvasSpot({
        width,
        height,
        anchor: options.anchor || null,
        preferredSide: options.preferredSide || "right",
        reserved: options.reserved || [],
        excludePendingKey: key,
      });
    const preview = document.createElement("div");
    preview.className = "pending-preview";
    preview.setAttribute("role", "status");
    preview.setAttribute("aria-label", title);
    preview.style.left = `${spot.x}px`;
    preview.style.top = `${spot.y}px`;
    preview.style.width = `${width}px`;
    preview.style.height = `${height}px`;
    preview.innerHTML = `<div class="pending-preview-surface">
      <div class="pending-preview-mesh" aria-hidden="true"></div>
      <div class="pending-preview-top">
        <span class="pending-preview-pill"><i class="pending-dot"></i><em class="pending-badge-text"></em></span>
        <span class="pending-preview-timer">0:00</span>
      </div>
      <div class="pending-preview-center">
        <div class="pending-preview-ring" aria-hidden="true">
          <svg viewBox="0 0 40 40"><circle class="ring-track" cx="20" cy="20" r="16" /><circle class="ring-arc" cx="20" cy="20" r="16" /></svg>
        </div>
        <strong class="pending-preview-title"></strong>
        <small class="pending-preview-status"></small>
      </div>
      <div class="pending-preview-track"><span></span></div>
    </div>`;
    if (options.sourceSrc) {
      const sourceImage = document.createElement("img");
      sourceImage.className = "pending-preview-source";
      sourceImage.alt = "";
      sourceImage.src = options.sourceSrc;
      preview.querySelector(".pending-preview-surface").prepend(sourceImage);
      preview.classList.add("has-source");
    }
    if (options.stoppable) {
      preview.classList.add("stoppable");
      if (options.local) preview.classList.add("is-local");
      const stop = document.createElement("button");
      stop.type = "button";
      stop.className = "pending-stop";
      stop.setAttribute("aria-label", options.local ? "Stop this run" : "Stop waiting");
      stop.title = options.local ? "Stop" : "Stop waiting";
      stop.innerHTML = '<svg viewBox="0 0 10 10" width="8" height="8" aria-hidden="true"><rect x="1" y="1" width="8" height="8" rx="1.5" fill="currentColor"/></svg>';
      for (const type of ["pointerdown", "mousedown", "dblclick"]) stop.addEventListener(type, (event) => event.stopPropagation());
      stop.addEventListener("click", (event) => { event.stopPropagation(); window.AICanvasRuns?.stop?.(key); });
      preview.querySelector(".pending-preview-surface").append(stop);
    }
    preview.querySelector(".pending-badge-text").textContent = options.badge || "GENERATING";
    preview.querySelector(".pending-preview-title").textContent = title;
    els.scene.append(preview);
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      const active = state.pendingPreviews.get(key);
      if (!active || !active.element.isConnected) {
        window.clearInterval(timer);
        return;
      }
      if (!active.measured) {
        const timerEl = active.element.querySelector(".pending-preview-timer");
        if (timerEl) timerEl.textContent = formatPendingElapsed(Date.now() - startedAt);
      }
    }, 1000);
    const entry = { element: preview, x: spot.x, y: spot.y, width, height, timer, startedAt, measured: false };
    state.pendingPreviews.set(key, entry);
    updatePendingPreview(key, options.label || "Preparing…", options.progress);
    return entry;
  }

  function updatePendingPreview(key, label, progress) {
    const entry = state.pendingPreviews.get(key);
    if (!entry) return;
    const value = Number(progress);
    const measured = Number.isFinite(value) && value > 0 && value < 100;
    entry.measured = measured;
    entry.element.classList.toggle("measured", measured);
    const statusEl = entry.element.querySelector(".pending-preview-status");
    if (statusEl) statusEl.textContent = label || "";
    const timerEl = entry.element.querySelector(".pending-preview-timer");
    if (timerEl) {
      timerEl.textContent = measured ? `${Math.round(value)}%` : formatPendingElapsed(Date.now() - entry.startedAt);
    }
    const barEl = entry.element.querySelector(".pending-preview-track span");
    if (barEl) barEl.style.width = measured ? `${value}%` : "38%";
  }

  function removePendingPreview(key) {
    const entry = state.pendingPreviews.get(key);
    if (!entry) return;
    if (entry.timer) window.clearInterval(entry.timer);
    entry.element.remove();
    state.pendingPreviews.delete(key);
  }

  function freeMapPreviewPosition(source, reserved = []) {
    return findFreeCanvasSpot({
      width: source.width,
      height: source.height,
      anchor: source,
      preferredSide: "right",
      reserved,
      gap: 32,
    });
  }

  function overlapsExistingAsset(x, y, width, height, pad = 8) {
    return state.assets.some((asset) => !(
      x >= asset.x + asset.width + pad
      || asset.x >= x + width + pad
      || y >= asset.y + asset.height + pad
      || asset.y >= y + height + pad
    ));
  }

  function addImage(src, name, options = {}) {
    const img = new Image();
    let resolveCompletion;
    const completion = new Promise((resolve, reject) => {
      resolveCompletion = resolve;
      img.addEventListener("error", () => (options.derivedMapType || options.strictLoad) ? reject(new Error("Image preview could not be loaded.")) : resolve(null), { once: true });
    });
    img.onload = () => {
      const before = options.benchmark ? null : captureSnapshot();
      const maxDimension = options.displayMaxDimension || (options.benchmark ? 320 : 620);
      const ratio = Math.min(1, maxDimension / Math.max(img.naturalWidth, img.naturalHeight));
      const width = Number.isFinite(options.displayWidth) ? options.displayWidth : Math.max(120, Math.round(img.naturalWidth * ratio));
      const height = Number.isFinite(options.displayHeight) ? options.displayHeight : Math.max(90, Math.round(img.naturalHeight * ratio));
      const index = state.assets.length;
      let placeX = options.x;
      let placeY = options.y;
      if (options.benchmark) {
        placeX = Number.isFinite(placeX) ? placeX : (index % 10) * 370;
        placeY = Number.isFinite(placeY) ? placeY : Math.floor(index / 10) * 270;
      } else if (!Number.isFinite(placeX) || !Number.isFinite(placeY)
        || (options.allowOverlap !== true && overlapsExistingAsset(placeX, placeY, width, height, 8))) {
        const spot = findFreeCanvasSpot({
          width,
          height,
          anchor: options.anchor || null,
          preferredSide: options.preferredSide || "right",
          excludePendingKey: options.pendingKey || null,
        });
        placeX = spot.x;
        placeY = spot.y;
      }
      const asset = {
        id: uid("asset"),
        type: "image",
        referenceNumber: nextReferenceNumber(),
        name,
        src,
        sourceFile: options.sourceFile || null,
        naturalWidth: img.naturalWidth,
        naturalHeight: img.naturalHeight,
        x: placeX,
        y: placeY,
        width,
        height,
        sourceVideoId: options.sourceVideoId || null,
        sourceTimestampMs: Number.isFinite(options.sourceTimestampMs) ? options.sourceTimestampMs : null,
        derivedFromAssetId: options.derivedFromAssetId || null,
        modelFile: options.modelFile || null,
        modelSrc: options.modelSrc || null,
        generation: options.generation || null,
        derivedMapType: options.derivedMapType || null,
        mapSource: options.mapSource || null,
        annotations: [],
      };
      if (options.benchmark) {
        asset.annotations = [
          makeStoredAnnotation({ x: 0.12, y: 0.32, width: 0.76, height: 0.55 }, "jacket without logo", 0),
          makeStoredAnnotation({ x: 0.4, y: 0.08, width: 0.2, height: 0.28 }, "face and hair, ignore background", 1),
        ];
      }
      state.assets.push(asset);
      renderAsset(asset);
      asset.annotations.forEach((annotation) => renderAnnotation(asset, annotation));
      if (!options.benchmark) selectItem({ type: "asset", assetId: asset.id });
      updateEmptyState();
      if (options.benchmark) {
        const expected = window.__AI_CANVAS_BENCHMARK__?.expected || 0;
        if (state.assets.length === expected) {
          window.__AI_CANVAS_BENCHMARK__.readyAt = performance.now();
          window.__AI_CANVAS_BENCHMARK__.durationMs =
            window.__AI_CANVAS_BENCHMARK__.readyAt - window.__AI_CANVAS_BENCHMARK__.startedAt;
          setStatus(
            `${state.assets.length} images · ${state.assets.length * 2} annotations · ${Math.round(window.__AI_CANVAS_BENCHMARK__.durationMs)} ms`,
          );
          fitAll();
        }
      } else {
        pushHistory(before);
        setStatus("Image pasted · press R to annotate");
      }
      resolveCompletion(asset);
    };
    img.src = src;
    return completion;
  }

  function addVideo(src, name, options = {}) {
    const video = document.createElement("video");
    video.preload = "metadata";
    video.muted = true;
    video.playsInline = true;
    let resolveCompletion;
    const completion = new Promise((resolve) => { resolveCompletion = resolve; });
    video.onloadedmetadata = () => {
      const before = captureSnapshot();
      const naturalWidth = video.videoWidth || 1280;
      const naturalHeight = video.videoHeight || 720;
      const ratio = Math.min(1, 620 / Math.max(naturalWidth, naturalHeight));
      const width = Math.max(180, Math.round(naturalWidth * ratio));
      const height = Math.max(110, Math.round(naturalHeight * ratio));
      let placeX = options.x;
      let placeY = options.y;
      if (!Number.isFinite(placeX) || !Number.isFinite(placeY)
        || (options.allowOverlap !== true && overlapsExistingAsset(placeX, placeY, width, height, 8))) {
        const spot = findFreeCanvasSpot({
          width,
          height,
          anchor: options.anchor || null,
          preferredSide: options.preferredSide || "right",
          excludePendingKey: options.pendingKey || null,
        });
        placeX = spot.x;
        placeY = spot.y;
      }
      const asset = {
        id: uid("asset"),
        type: "video",
        referenceNumber: nextReferenceNumber(),
        name,
        src,
        sourceFile: options.sourceFile || null,
        generation: options.generation || null,
        scrubProxySrc: options.scrubProxySrc || null,
        sourceUrl: options.sourceUrl || null,
        sourceTitle: options.sourceTitle || name,
        sourceExtractor: options.sourceExtractor || null,
        retrievedAt: options.retrievedAt || null,
        mimeType: options.mimeType || "video/mp4",
        duration: Number.isFinite(video.duration) ? video.duration : 0,
        naturalWidth,
        naturalHeight,
        x: placeX,
        y: placeY,
        width,
        height,
        videoInstruction: "",
        videoDescription: "",
        videoUse: "",
        videoAvoid: "",
        videoObservations: [],
        annotations: [],
      };
      state.assets.push(asset);
      renderAsset(asset);
      selectItem({ type: "asset", assetId: asset.id });
      updateEmptyState();
      pushHistory(before);
      ensureVideoScrubProxy(asset);
      setStatus("Video added · press R to describe how to use the whole clip");
      options.onReady?.(asset);
      resolveCompletion(asset);
    };
    video.onerror = () => {
      setStatus(`Could not load video: ${name}`);
      options.onError?.();
      resolveCompletion(null);
    };
    video.src = src;
    return completion;
  }

  function makeStoredAnnotation(region, rawInstruction, index) {
    const parsed = parseInstruction(rawInstruction);
    return {
      id: uid("annotation"),
      letter: annotationLetter(index),
      ...region,
      rawInstruction,
      ...parsed,
    };
  }

  function renderAsset(asset) {
    let element = els.scene.querySelector(`[data-asset-id="${asset.id}"]`);
    if (!element) {
      element = document.createElement("div");
      element.className = "asset";
      element.dataset.assetId = asset.id;
      element.innerHTML = `<span class="asset-label"></span>`;
      els.scene.append(element);
    }
    const isVideo = asset.type === "video";
    let media = element.querySelector("img, video");
    if (!media || (isVideo && media.tagName !== "VIDEO") || (!isVideo && media.tagName !== "IMG")) {
      media?.remove();
      media = document.createElement(isVideo ? "video" : "img");
      media.setAttribute("draggable", "false");
      if (isVideo) {
        media.muted = true;
        media.loop = true;
        media.playsInline = true;
        media.preload = "metadata";
      }
      element.insertBefore(media, element.firstChild);
    }
    element.style.left = `${asset.x}px`;
    element.style.top = `${asset.y}px`;
    element.style.width = `${asset.width}px`;
    element.style.height = `${asset.height}px`;
    if (media.getAttribute("src") !== asset.src) media.src = asset.src;
    if (!isVideo) media.alt = asset.name;
    element.querySelector(".asset-label").textContent = asset.name;
    element.classList.toggle("media-error", Boolean(asset.mediaError));
    element.classList.toggle("is-3d", Boolean(asset.modelFile || asset.modelSrc));
    element.classList.toggle("from-video", Boolean(asset.frameOf));
    element.classList.toggle("label-right", (asset.annotations || []).some((annotation) => annotation.y < 0.12 && annotation.x < 0.6));
    element.classList.toggle("is-generated", Boolean(asset.generation));
    if (asset.mediaError) element.dataset.mediaError = asset.mediaError;
    else delete element.dataset.mediaError;
    element.classList.toggle(
      "selected",
      state.selected?.type === "asset" && state.selected.assetId === asset.id,
    );
    element.classList.toggle("multi-selected", state.selectedAssetIds.includes(asset.id));
    element.classList.toggle("outside-active-scope", Boolean(state.activeScope) && !state.activeScope.assetIds.includes(asset.id) && !asset.annotations.some((annotation) => state.activeScope.annotationIds.includes(annotation.id)));
    syncTransformHandles(
      element,
      state.selected?.type === "asset" && state.selected.assetId === asset.id
        ? ["nw", "ne", "se", "sw"]
        : [],
    );
  }

  function syncTransformHandles(element, handles) {
    [...element.children]
      .filter((child) => child.classList.contains("transform-handle"))
      .forEach((child) => child.remove());
    handles.forEach((handle) => {
      const control = document.createElement("span");
      control.className = "transform-handle";
      control.dataset.handle = handle;
      control.setAttribute("aria-hidden", "true");
      element.append(control);
    });
  }

  const isFullImageAnnotation = (annotation) => Boolean(annotation && annotation.width >= 0.95 && annotation.height >= 0.95);

  function renderAnnotation(asset, annotation) {
    const assetElement = els.scene.querySelector(`[data-asset-id="${asset.id}"]`);
    let element = assetElement.querySelector(`[data-annotation-id="${annotation.id}"]`);
    if (!element) {
      element = document.createElement("div");
      element.className = "annotation";
      element.dataset.annotationId = annotation.id;
      assetElement.append(element);
    }
    element.style.left = `${annotation.x * 100}%`;
    element.style.top = `${annotation.y * 100}%`;
    element.style.width = `${annotation.width * 100}%`;
    element.style.height = `${annotation.height * 100}%`;
    element.classList.toggle("full-image", isFullImageAnnotation(annotation));
    element.classList.toggle("drafting", !annotation.rawInstruction);
    element.classList.toggle(
      "selected",
      state.selected?.type === "annotation" && state.selected.annotationId === annotation.id,
    );
    element.classList.toggle("multi-selected", state.selectedAnnotationIds.includes(annotation.id));
    element.classList.toggle("outside-active-scope", Boolean(state.activeScope) && !isReferenceActive(asset.id, annotation.id));
    element.querySelector(".annotation-badge")?.remove();
    if (annotation.rawInstruction) {
      const badge = document.createElement("span");
      badge.className = "annotation-badge";
      badge.textContent = `${annotation.letter} · ${annotation.label}`;
      badge.title = "Click to select note · Double-click to edit";
      badge.addEventListener("dblclick", (event) => {
        event.stopPropagation();
        openAnnotationInput(asset, annotation, { editing: true, before: captureSnapshot() });
      });
      element.append(badge);
    }
    syncTransformHandles(
      element,
      state.selected?.type === "annotation" && state.selected.annotationId === annotation.id
        ? ["nw", "n", "ne", "e", "se", "s", "sw", "w"]
        : [],
    );
    return element;
  }

  function renderAll() {
    els.scene.innerHTML = "";
    state.selectedAssetIds = state.selectedAssetIds.filter((assetId) => Boolean(findAsset(assetId)));
    state.selectedAnnotationIds = state.selectedAnnotationIds.filter((annotationId) => Boolean(findAnnotation(annotationId)));
    if (state.selected?.type === "assets") {
      state.selected.assetIds = [...state.selectedAssetIds];
      if (!state.selected.assetIds.length) state.selected = null;
    }
    if (state.selected?.type === "annotations") {
      state.selected.annotationIds = [...state.selectedAnnotationIds];
      if (!state.selected.annotationIds.length) state.selected = null;
    }
    if (state.selected?.type === "mixed") {
      state.selected.assetIds = [...state.selectedAssetIds];
      state.selected.annotationIds = [...state.selectedAnnotationIds];
      if (!state.selected.assetIds.length && !state.selected.annotationIds.length) state.selected = null;
    }
    state.assets.forEach((asset) => {
      renderAsset(asset);
      asset.annotations.forEach((annotation) => renderAnnotation(asset, annotation));
    });
    renderGroupFrames();
    renderMultiSelectionFrame();
    renderScopeUI();
    if (state.selected?.type === "asset" && !findAsset(state.selected.assetId)) state.selected = null;
    if (state.selected?.type === "annotation" && !findAnnotation(state.selected.annotationId)) state.selected = null;
    renderTransform();
    updateEmptyState();
    renderSelectionPanel();
    renderReferenceList();
    renderVideoJobs();
  }

  function renderMultiSelectionFrame() {
    if (state.selectedAssetIds.length < 2) {
      els.scene.querySelectorAll(".multi-selection-frame, .multi-selection-backdrop").forEach((el) => el.remove());
      return;
    }
    const selected = getSelectedAssets();
    if (selected.length < 2) {
      els.scene.querySelectorAll(".multi-selection-frame, .multi-selection-backdrop").forEach((el) => el.remove());
      return;
    }
    const left = Math.min(...selected.map((a) => a.x));
    const top = Math.min(...selected.map((a) => a.y));
    const right = Math.max(...selected.map((a) => a.x + a.width));
    const bottom = Math.max(...selected.map((a) => a.y + a.height));
    const width = Math.max(20, right - left);
    const height = Math.max(20, bottom - top);

    let backdrop = els.scene.querySelector(".multi-selection-backdrop");
    if (!backdrop) {
      backdrop = document.createElement("div");
      backdrop.className = "multi-selection-backdrop";
      backdrop.title = "Drag anywhere inside to move selection";
      els.scene.prepend(backdrop);
    }
    backdrop.style.left = `${left}px`;
    backdrop.style.top = `${top}px`;
    backdrop.style.width = `${width}px`;
    backdrop.style.height = `${height}px`;

    let frame = els.scene.querySelector(".multi-selection-frame");
    if (!frame) {
      frame = document.createElement("div");
      frame.className = "multi-selection-frame";
      ["nw", "ne", "se", "sw"].forEach((handle) => {
        const control = document.createElement("span");
        control.className = "transform-handle multi-handle";
        control.dataset.handle = handle;
        control.dataset.multiHandle = handle;
        control.setAttribute("aria-hidden", "true");
        frame.append(control);
      });
      els.scene.append(frame);
    }
    frame.style.left = `${left}px`;
    frame.style.top = `${top}px`;
    frame.style.width = `${width}px`;
    frame.style.height = `${height}px`;
  }

  function findAsset(assetId) {
    return state.assets.find((asset) => asset.id === assetId);
  }

  function findAnnotation(annotationId) {
    for (const asset of state.assets) {
      const annotation = asset.annotations.find((item) => item.id === annotationId);
      if (annotation) return { asset, annotation };
    }
    return null;
  }

  function selectItem(selection) {
    state.selected = selection;
    state.selectedAssetIds = selection?.type === "assets"
      ? [...selection.assetIds]
      : selection?.type === "mixed"
        ? [...selection.assetIds]
      : selection?.type === "asset"
        ? [selection.assetId]
        : [];
    state.selectedAnnotationIds = selection?.type === "annotations"
      ? [...selection.annotationIds]
      : selection?.type === "mixed"
        ? [...selection.annotationIds]
      : selection?.type === "annotation"
        ? [selection.annotationId]
        : [];
    state.assets.forEach((asset) => {
      renderAsset(asset);
      asset.annotations.forEach((annotation) => renderAnnotation(asset, annotation));
    });
    renderMultiSelectionFrame();
    renderSelectionPanel();
    renderScopeUI();
  }

  function getSelectedAssets() {
    return state.selectedAssetIds.map(findAsset).filter(Boolean);
  }

  function getSelectedAnnotations() {
    return state.selectedAnnotationIds.map(findAnnotation).filter(Boolean);
  }

  function selectIds(assetIds, annotationIds) {
    const assets = [...new Set(assetIds)].filter((id) => Boolean(findAsset(id)));
    const annotations = [...new Set(annotationIds)].filter((id) => Boolean(findAnnotation(id)));
    if (assets.length && annotations.length) selectItem({ type: "mixed", assetIds: assets, annotationIds: annotations });
    else if (assets.length > 1) selectItem({ type: "assets", assetIds: assets });
    else if (assets.length) selectItem({ type: "asset", assetId: assets[0] });
    else if (annotations.length > 1) selectItem({ type: "annotations", annotationIds: annotations });
    else if (annotations.length) selectItem({ type: "annotation", assetId: findAnnotation(annotations[0]).asset.id, annotationId: annotations[0] });
    else selectItem(null);
  }

  function isReferenceActive(assetId, annotationId = null) {
    if (!state.activeScope) return true;
    return state.activeScope.assetIds.includes(assetId) || Boolean(annotationId && state.activeScope.annotationIds.includes(annotationId));
  }

  function setActiveScopeFromSelection() {
    const selectAll = !state.selectedAssetIds.length && !state.selectedAnnotationIds.length;
    const assetIds = selectAll ? state.assets.map((asset) => asset.id) : [...state.selectedAssetIds];
    const annotationIds = [...state.selectedAnnotationIds].filter((id) => !assetIds.includes(findAnnotation(id)?.asset.id));
    if (!assetIds.length && !annotationIds.length) {
      setStatus("Add an image or video before setting an active region");
      return;
    }
    const before = captureSnapshot();
    if (selectAll) selectIds(assetIds, []);
    state.activeScope = { assetIds, annotationIds };
    invalidateAIDraft("Active references changed. Regenerate before exporting.");
    renderAll();
    pushHistory(before, { preserveDraft: true });
    setStatus(`${selectAll ? "All canvas items selected · " : "Active region set · "}${getAllCompiledReferences().length} reference${getAllCompiledReferences().length === 1 ? "" : "s"}`);
  }

  // Focus layout: focused items arranged cleanly on the right and others on the left,
  // preserving every item's real canvas size without zooming or shrinking.
  function arrangeFocus() {
    const scope = state.activeScope;
    if (!scope) return;
    const focused = state.assets.filter((asset) => scope.assetIds.includes(asset.id) || asset.annotations?.some((a) => scope.annotationIds.includes(a.id)));
    const others = state.assets.filter((asset) => !focused.includes(asset));
    if (!focused.length) return;
    const frame = stageFrame();
    const center = screenToWorld(frame.centerX, frame.centerY);
    const gap = 36;
    const layoutRows = (items) => {
      if (!items.length) return { rows: [], width: 0, height: 0 };
      const totalArea = items.reduce((sum, item) => sum + (item.width + gap) * (item.height + gap), 0);
      const targetRow = Math.max(Math.max(...items.map((i) => i.width)) * 1.4, Math.sqrt(totalArea) * 1.35);
      const rows = [[]];
      let curW = 0;
      for (const item of items) {
        if (curW + item.width > targetRow && rows[rows.length - 1].length) {
          rows.push([]);
          curW = 0;
        }
        rows[rows.length - 1].push(item);
        curW += item.width + gap;
      }
      const width = Math.max(...rows.map((r) => r.reduce((s, i) => s + i.width + gap, -gap)));
      const height = rows.reduce((s, r) => s + Math.max(...r.map((i) => i.height)) + gap, -gap);
      return { rows, width, height };
    };
    const rightBlock = layoutRows(focused);
    const leftBlock = layoutRows(others);
    const split = others.length ? 220 : 0;
    const startX = center.x - (leftBlock.width + split + rightBlock.width) / 2;
    const blockHeight = Math.max(leftBlock.height, rightBlock.height);
    const top = center.y - blockHeight / 2;

    if (others.length) {
      let y = top + (blockHeight - leftBlock.height) / 2;
      for (const row of leftBlock.rows) {
        let x = startX;
        const rowH = Math.max(...row.map((i) => i.height));
        for (const asset of row) {
          asset.x = Math.round(x);
          asset.y = Math.round(y + (rowH - asset.height) / 2);
          x += asset.width + gap;
        }
        y += rowH + gap;
      }
    }
    let y = top + (blockHeight - rightBlock.height) / 2;
    for (const row of rightBlock.rows) {
      let x = startX + leftBlock.width + split;
      const rowH = Math.max(...row.map((i) => i.height));
      for (const asset of row) {
        asset.x = Math.round(x);
        asset.y = Math.round(y + (rowH - asset.height) / 2);
        x += asset.width + gap;
      }
      y += rowH + gap;
    }
    renderAll();
    scheduleSave();
  }

  function clearActiveScope() {
    if (!state.activeScope) return;
    const before = captureSnapshot();
    state.activeScope = null;
    invalidateAIDraft("Active references changed. Regenerate before exporting.");
    renderAll();
    pushHistory(before, { preserveDraft: true });
    setStatus("Showing all canvas items");
  }

  function createGroupFromSelection() {
    const assetIds = [...new Set([...state.selectedAssetIds, ...getSelectedAnnotations().map(({ asset }) => asset.id)])]
      .filter((id) => {
        const type = findAsset(id)?.type;
        return type === "image" || type === "video";
      });
    if (assetIds.length < 2) {
      setStatus("Select at least two images or videos to make a group");
      return;
    }
    const before = captureSnapshot();
    const selected = new Set(assetIds);
    state.groups = state.groups.map((group) => ({ ...group, assetIds: group.assetIds.filter((id) => !selected.has(id)) })).filter((group) => group.assetIds.length);
    const name = `Group ${Math.max(0, ...state.groups.map((group) => Number(group.name.match(/^Group (\d+)$/)?.[1]) || 0)) + 1}`;
    state.groups.push({ id: uid("group"), name, assetIds });
    selectIds(assetIds, []);
    renderAll();
    pushHistory(before, { preserveDraft: true });
    setStatus(`${name} created · ${assetIds.length} items`);
  }

  function removeGroup(groupId) {
    const before = captureSnapshot();
    state.groups = state.groups.filter((group) => group.id !== groupId);
    renderAll();
    pushHistory(before, { preserveDraft: true });
    setStatus("Group removed; items remain on the canvas");
  }

  function startGroupDrag(event, members) {
    const memberIds = members.map((asset) => asset.id);
    const alreadyInMultiSelection = state.selectedAssetIds.length > memberIds.length
      && memberIds.every((id) => state.selectedAssetIds.includes(id));
    if (!alreadyInMultiSelection) selectIds(memberIds, []);
    state.interaction = {
      type: "move-assets", pointerId: event.pointerId,
      startPoint: screenToWorld(event.clientX, event.clientY),
      startClientX: event.clientX, startClientY: event.clientY,
      assets: getSelectedAssets().map((asset) => ({ asset, x: asset.x, y: asset.y })),
      before: captureSnapshot(),
    };
    els.workspace.setPointerCapture(event.pointerId);
  }

  function renderGroupFrames() {
    els.scene.querySelectorAll(".canvas-group-frame").forEach((element) => element.remove());
    const selected = new Set(state.selectedAssetIds);
    state.groups.forEach((group) => {
      const members = group.assetIds.map(findAsset).filter(Boolean);
      if (!members.length) return;
      const left = Math.min(...members.map((asset) => asset.x));
      const top = Math.min(...members.map((asset) => asset.y));
      const right = Math.max(...members.map((asset) => asset.x + asset.width));
      const bottom = Math.max(...members.map((asset) => asset.y + asset.height));
      const frame = document.createElement("div");
      frame.className = "canvas-group-frame";
      frame.dataset.groupId = group.id;
      frame.classList.toggle("is-selected", members.every((asset) => selected.has(asset.id)));
      frame.classList.toggle("outside-active-scope", Boolean(state.activeScope) && members.every((asset) => !state.activeScope.assetIds.includes(asset.id) && !asset.annotations.some((annotation) => state.activeScope.annotationIds.includes(annotation.id))));
      // Padding is in screen pixels (scaled with the labels), so the header never collides with file labels.
      frame.style.cssText = `left:calc(${left}px - 16px * var(--label-scale));top:calc(${top}px - 72px * var(--label-scale));`
        + `width:calc(${right - left}px + 32px * var(--label-scale));height:calc(${bottom - top}px + 88px * var(--label-scale))`;
      frame.addEventListener("pointerdown", (event) => {
        if (event.button !== 0 || state.tool !== "select" || event.target.closest?.("button")) return;
        event.stopPropagation();
        event.preventDefault();
        startGroupDrag(event, members);
      });
      const label = document.createElement("button");
      label.type = "button";
      label.className = "canvas-group-label";
      label.textContent = `${group.name} · ${members.length}`;
      label.setAttribute("aria-label", `Select and drag ${group.name}, ${members.length} images`);
      label.title = "Drag to move · Shift+click to select multiple groups";
      label.addEventListener("pointerdown", (event) => {
        event.stopPropagation();
        if (event.button !== 0) return;
        event.preventDefault();
        const memberIds = members.map((asset) => asset.id);
        const additive = event.shiftKey || event.ctrlKey || event.metaKey;
        if (additive) {
          const nextIds = new Set(state.selectedAssetIds);
          const allSelected = memberIds.every((id) => nextIds.has(id));
          memberIds.forEach((id) => {
            if (allSelected) nextIds.delete(id);
            else nextIds.add(id);
          });
          selectIds([...nextIds], []);
          setActivePanelTab("selection");
          return;
        }
        startGroupDrag(event, members);
      });
      label.addEventListener("dblclick", (event) => {
        event.stopPropagation();
        const name = window.prompt("Group name", group.name);
        if (!name || !name.trim() || name.trim() === group.name) return;
        const before = captureSnapshot();
        group.name = name.trim().slice(0, 60);
        renderGroupFrames();
        pushHistory(before, { preserveDraft: true });
      });
      const ungroup = document.createElement("button");
      ungroup.type = "button";
      ungroup.className = "canvas-group-ungroup";
      ungroup.textContent = "×";
      ungroup.title = `Ungroup ${group.name}`;
      ungroup.setAttribute("aria-label", `Ungroup ${group.name}`);
      ungroup.addEventListener("pointerdown", (event) => event.stopPropagation());
      ungroup.addEventListener("click", (event) => {
        event.stopPropagation();
        removeGroup(group.id);
      });
      const header = document.createElement("div");
      header.className = "canvas-group-head";
      header.append(label, ungroup);
      frame.append(header);
      els.scene.prepend(frame); // behind every item
    });
  }

  function renderScopeUI() {
    const count = getAllCompiledReferences().length;
    const scoped = Boolean(state.activeScope);
    els.scopeTitle.textContent = scoped ? "Active region" : "All references";
    els.scopeDescription.textContent = scoped ? `${count} reference${count === 1 ? "" : "s"} included in draft and export.` : "Every annotated reference is included.";
    els.clearActiveScopeButton.hidden = !scoped;
    const hasSelection = Boolean(state.selectedAssetIds.length || state.selectedAnnotationIds.length);
    els.setActiveScopeButton.disabled = !hasSelection && !state.assets.length;
    els.setActiveScopeButton.innerHTML = `${hasSelection ? "Use selection" : "Select all &amp; use"} <kbd>Shift+A</kbd>`;
    els.activeScopeCanvasBadge.hidden = !scoped;
    const focusedItems = state.activeScope?.assetIds.length || 0;
    els.activeScopeCanvasText.textContent = `◎ Focus · ${focusedItems} item${focusedItems === 1 ? "" : "s"}${count ? ` · ${count} marked region${count === 1 ? "" : "s"}` : ""}`;
    els.groupShelf.innerHTML = "";
    if (!state.groups.length) els.groupShelf.innerHTML = "<small>Select images to make a group.</small>";
    state.groups.forEach((group) => {
      const chip = document.createElement("div");
      chip.className = "group-chip";
      const select = document.createElement("button");
      select.type = "button";
      select.textContent = `${group.name} · ${group.assetIds.length}`;
      select.addEventListener("click", () => selectIds(group.assetIds, []));
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "×";
      remove.setAttribute("aria-label", `Ungroup ${group.name}`);
      remove.addEventListener("click", () => removeGroup(group.id));
      chip.append(select, remove);
      els.groupShelf.append(chip);
    });
    els.createGroupButton.disabled = new Set([...state.selectedAssetIds, ...getSelectedAnnotations().map(({ asset }) => asset.id)].filter((id) => findAsset(id)?.type === "image")).size < 2;
  }

  function createAnnotation(asset, start, current) {
    const left = clamp(Math.min(start.x, current.x), asset.x, asset.x + asset.width);
    const top = clamp(Math.min(start.y, current.y), asset.y, asset.y + asset.height);
    const right = clamp(Math.max(start.x, current.x), asset.x, asset.x + asset.width);
    const bottom = clamp(Math.max(start.y, current.y), asset.y, asset.y + asset.height);
    return {
      id: uid("annotation"),
      letter: annotationLetter(asset.annotations.length),
      x: (left - asset.x) / asset.width,
      y: (top - asset.y) / asset.height,
      width: (right - left) / asset.width,
      height: (bottom - top) / asset.height,
      rawInstruction: "",
      label: "Reference",
      description: "",
      use: "",
      avoid: "",
    };
  }

  let activeAnnotationCancel = null;

  // Keeps the note box readable: not under the side panel, the prompt bar or the window edge.
  function keepNoteInView(wrapper) {
    const collapsed = els.shell.classList.contains("panel-collapsed");
    const panel = collapsed ? null : els.panel?.getBoundingClientRect();
    const limit = (panel && panel.left > 420 ? panel.left : window.innerWidth) - 12;
    let box = wrapper.getBoundingClientRect();
    if (box.right > limit) wrapper.style.marginLeft = `${(limit - box.right) / state.scale}px`;
    box = wrapper.getBoundingClientRect();
    const dock = document.querySelector(".dock")?.getBoundingClientRect();
    const underDock = dock && box.bottom > dock.top && box.right > dock.left && box.left < dock.right;
    const anchor = wrapper.parentElement.getBoundingClientRect();
    if ((underDock || box.bottom > window.innerHeight) && anchor.top - box.height > 70) {
      Object.assign(wrapper.style, { top: "auto", bottom: "calc(100% + 10px)", transformOrigin: "left bottom" });
    }
  }

  function openAnnotationInput(asset, annotation, options = {}) {
    if (activeAnnotationCancel) activeAnnotationCancel();
    const element = renderAnnotation(asset, annotation);
    element.querySelector(".annotation-input-wrap")?.remove();
    const before = options.before || captureSnapshot();
    const wasExisting = Boolean(options.editing);
    let closed = false;
    const wrapper = document.createElement("div");
    wrapper.className = "annotation-input-wrap";
    wrapper.addEventListener("pointerdown", (event) => event.stopPropagation());
    wrapper.addEventListener("dblclick", (event) => event.stopPropagation());
    const input = document.createElement("textarea");
    input.rows = 2;
    input.placeholder = "Describe what to take from this region… e.g. jacket without logo";
    input.setAttribute("aria-label", "Describe how to use this region");
    input.value = wasExisting ? annotation.rawInstruction : "";
    const resize = () => {
      input.style.height = "auto";
      input.style.height = `${Math.min(120, Math.max(46, input.scrollHeight))}px`;
    };
    const foot = document.createElement("div");
    foot.className = "annotation-input-foot";
    const hint = document.createElement("span");
    hint.textContent = "Enter save · Shift+↵ line · Esc cancel";
    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "annotation-input-cancel";
    cancelBtn.textContent = "Cancel";
    const saveBtn = document.createElement("button");
    saveBtn.type = "button";
    saveBtn.className = "annotation-input-save";
    saveBtn.textContent = "Save";
    foot.append(hint, cancelBtn, saveBtn);
    wrapper.append(input, foot);
    element.append(wrapper);

    const cancel = () => {
      if (closed) return;
      closed = true;
      if (activeAnnotationCancel === cancel) activeAnnotationCancel = null;
      wrapper.remove();
      if (wasExisting) {
        renderAnnotation(asset, annotation);
        setStatus("Instruction edit cancelled");
      } else {
        asset.annotations = asset.annotations.filter((item) => item.id !== annotation.id);
        els.scene.querySelector(`[data-annotation-id="${annotation.id}"]`)?.remove();
        renderReferenceList();
        selectItem({ type: "asset", assetId: asset.id });
        setStatus("Annotation cancelled");
      }
      setTool("select");
    };
    activeAnnotationCancel = cancel;

    const commit = () => {
      if (closed) return;
      const raw = input.value.trim();
      if (!raw) {
        cancel();
        return;
      }
      closed = true;
      if (activeAnnotationCancel === cancel) activeAnnotationCancel = null;
      Object.assign(annotation, { rawInstruction: raw, ...parseInstruction(raw) });
      wrapper.remove();
      renderAnnotation(asset, annotation);
      selectItem({ type: "annotation", assetId: asset.id, annotationId: annotation.id });
      renderReferenceList();
      pushHistory(before);
      setStatus(`${annotation.label} saved · click title pill to select, or press Esc for image`);
    };

    cancelBtn.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      cancel();
    });
    saveBtn.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      commit();
    });
    input.addEventListener("input", resize);
    input.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        commit();
      } else if (event.key === "Escape") {
        event.preventDefault();
        cancel();
      }
    });

    requestAnimationFrame(() => {
      resize();
      keepNoteInView(wrapper);
      input.focus({ preventScroll: true });
      input.setSelectionRange(input.value.length, input.value.length);
    });
  }

  function openVideoInstructionInput(asset, options = {}) {
    if (activeAnnotationCancel) activeAnnotationCancel();
    const element = renderAsset(asset) || els.scene.querySelector(`[data-asset-id="${asset.id}"]`);
    element.querySelector(".annotation-input-wrap")?.remove();
    const before = options.before || captureSnapshot();
    let closed = false;
    const wrapper = document.createElement("div");
    wrapper.className = "annotation-input-wrap";
    wrapper.addEventListener("pointerdown", (event) => event.stopPropagation());
    wrapper.addEventListener("dblclick", (event) => event.stopPropagation());
    const input = document.createElement("textarea");
    input.rows = 2;
    input.placeholder = "Describe how to use this clip… e.g. camera movement and lighting";
    input.setAttribute("aria-label", "Describe how to use this entire video");
    input.value = asset.videoInstruction || "";
    const resize = () => {
      input.style.height = "auto";
      input.style.height = `${Math.min(120, Math.max(46, input.scrollHeight))}px`;
    };
    const foot = document.createElement("div");
    foot.className = "annotation-input-foot";
    const hint = document.createElement("span");
    hint.textContent = "Enter save · Shift+↵ line · Esc cancel";
    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "annotation-input-cancel";
    cancelBtn.textContent = "Cancel";
    const saveBtn = document.createElement("button");
    saveBtn.type = "button";
    saveBtn.className = "annotation-input-save";
    saveBtn.textContent = "Save";
    foot.append(hint, cancelBtn, saveBtn);
    wrapper.append(input, foot);
    element.append(wrapper);
    const cancel = () => {
      if (closed) return;
      closed = true;
      if (activeAnnotationCancel === cancel) activeAnnotationCancel = null;
      wrapper.remove();
      setTool("select");
      setStatus("Video instruction edit cancelled");
    };
    activeAnnotationCancel = cancel;
    const commit = () => {
      if (closed) return;
      const raw = input.value.trim();
      if (!raw) {
        cancel();
        return;
      }
      closed = true;
      if (activeAnnotationCancel === cancel) activeAnnotationCancel = null;
      const parsed = parseInstruction(raw);
      asset.videoInstruction = raw;
      asset.videoDescription = parsed.description;
      asset.videoUse = parsed.use;
      asset.videoAvoid = parsed.avoid;
      wrapper.remove();
      selectItem({ type: "asset", assetId: asset.id });
      renderReferenceList();
      pushHistory(before);
      setStatus(`${parsed.label} saved for the whole video · select another video or press Esc`);
    };
    cancelBtn.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      cancel();
    });
    saveBtn.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      commit();
    });
    input.addEventListener("input", resize);
    input.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        commit();
      } else if (event.key === "Escape") {
        event.preventDefault();
        cancel();
      }
    });
    requestAnimationFrame(() => {
      resize();
      keepNoteInView(wrapper);
      input.focus({ preventScroll: true });
      input.setSelectionRange(input.value.length, input.value.length);
    });
  }

  function waitForMediaEvent(media, eventName, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error(`Timed out while reading video ${eventName}.`));
      }, timeoutMs);
      const cleanup = () => {
        clearTimeout(timer);
        media.removeEventListener(eventName, success);
        media.removeEventListener("error", failure);
      };
      const success = () => { cleanup(); resolve(); };
      const failure = () => { cleanup(); reject(new Error("The video could not be decoded.")); };
      media.addEventListener(eventName, success, { once: true });
      media.addEventListener("error", failure, { once: true });
    });
  }

  async function loadVideoForFrames(asset) {
    const video = document.createElement("video");
    video.preload = "auto";
    video.muted = true;
    video.playsInline = true;
    video.src = asset.src;
    if (video.readyState < 1) await waitForMediaEvent(video, "loadedmetadata");
    return video;
  }

  async function ensureVideoScrubProxy(asset) {
    const projectId = state.currentProject?.id;
    if (!projectId || !asset?.sourceFile || asset.scrubProxySrc) return asset?.scrubProxySrc || null;
    const key = `${projectId}:${asset.sourceFile}`;
    if (state.videoProxyJobs.has(key)) return state.videoProxyJobs.get(key);
    const job = (async () => {
      try {
        const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/videos/scrub-proxy`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sourceFile: asset.sourceFile }),
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result.src) return null;
        asset.scrubProxySrc = result.src;
        return result.src;
      } catch {
        return null;
      } finally {
        state.videoProxyJobs.delete(key);
      }
    })();
    state.videoProxyJobs.set(key, job);
    return job;
  }

  async function seekVideo(video, time) {
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    const target = clamp(Number(time) || 0, 0, Math.max(0, duration - 0.001));
    if (Math.abs(video.currentTime - target) > 0.015) {
      video.currentTime = target;
      await waitForMediaEvent(video, "seeked");
    } else if (video.readyState < 2) {
      await waitForMediaEvent(video, "loadeddata");
    }
  }

  function drawVideoIntoCanvas(video, maxDimension = 1280) {
    const ratio = Math.min(1, maxDimension / Math.max(video.videoWidth || 1, video.videoHeight || 1));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round((video.videoWidth || 1) * ratio));
    canvas.height = Math.max(1, Math.round((video.videoHeight || 1) * ratio));
    canvas.getContext("2d", { alpha: false }).drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  async function captureVideoFrame(asset, time) {
    const video = await loadVideoForFrames(asset);
    try {
      await seekVideo(video, time);
      const highestQuality = state.exportPreferences.highestQualityMedia;
      const canvas = drawVideoIntoCanvas(video, highestQuality ? Number.POSITIVE_INFINITY : 1280);
      return {
        dataUrl: canvas.toDataURL(highestQuality ? "image/png" : "image/jpeg", highestQuality ? undefined : 0.92),
        width: canvas.width,
        height: canvas.height,
        time: video.currentTime,
      };
    } finally {
      video.removeAttribute("src");
      video.load();
    }
  }

  async function buildVideoContactSheet(asset, frameCount = 4) {
    const video = await loadVideoForFrames(asset);
    const columns = 2;
    const rows = Math.ceil(frameCount / columns);
    const cellWidth = 320;
    const cellHeight = 180;
    const canvas = document.createElement("canvas");
    canvas.width = columns * cellWidth;
    canvas.height = rows * cellHeight;
    const context = canvas.getContext("2d", { alpha: false });
    context.fillStyle = "#111318";
    context.fillRect(0, 0, canvas.width, canvas.height);
    try {
      for (let index = 0; index < frameCount; index += 1) {
        const time = video.duration > 0 ? (video.duration * (index + 0.5)) / frameCount : 0;
        await seekVideo(video, time);
        const sourceRatio = (video.videoWidth || 1) / (video.videoHeight || 1);
        const cellRatio = cellWidth / cellHeight;
        let width = cellWidth;
        let height = cellHeight;
        if (sourceRatio > cellRatio) height = cellWidth / sourceRatio;
        else width = cellHeight * sourceRatio;
        const left = (index % columns) * cellWidth + (cellWidth - width) / 2;
        const top = Math.floor(index / columns) * cellHeight + (cellHeight - height) / 2;
        context.drawImage(video, left, top, width, height);
      }
      return canvas.toDataURL("image/jpeg", 0.88);
    } finally {
      video.removeAttribute("src");
      video.load();
    }
  }

  async function extractVideoFrames(asset, count, currentTime = null) {
    const times = currentTime == null
      ? Array.from({ length: count }, (_, index) => asset.duration > 0 ? (asset.duration * (index + 0.5)) / count : 0)
      : [currentTime];
    setStatus(`Extracting ${times.length} frame${times.length === 1 ? "" : "s"} from ${asset.name}…`);
    try {
      const exportedFrames = [];
      for (let index = 0; index < times.length; index += 1) {
        const time = times[index];
        const frame = await captureVideoFrame(asset, time);
        const baseName = asset.name.replace(/\.[^.]+$/, "") || "Video";
        const actualTime = frame.time;
        const name = `${baseName} - ${formatVideoTime(actualTime)}.${state.exportPreferences.highestQualityMedia ? "png" : "jpg"}`;
        addImage(frame.dataUrl, name, {
          sourceVideoId: asset.id,
          sourceTimestampMs: Math.round(actualTime * 1000),
        });
        exportedFrames.push({ name, time: actualTime, width: frame.width, height: frame.height });
      }
      setStatus(`${times.length} frame${times.length === 1 ? "" : "s"} extracted as image references`);
      return { ok: true, frames: exportedFrames };
    } catch (error) {
      console.error(error);
      setStatus(error.message || "Frame extraction failed");
      return { ok: false, error };
    }
  }

  const MAP_LABELS = { canny: "Canny", lineart: "Outline", depth: "Depth", pose: "Human pose", softedge: "Soft edge", normal: "Normal", scribble: "Scribble", animal_pose: "Animal pose" };
  const MAP_HINTS = { canny: "Sharp edges", lineart: "Drawn contours", depth: "Distance and shape", pose: "Human body, hands, and face", softedge: "Soft contours", normal: "Surface direction", scribble: "Loose sketch", animal_pose: "Animal joints via ComfyUI" };

  function mapControlsMarkup(assetId) {
    return `<section class="map-workbench" aria-label="Create reference maps">
      <div class="map-workbench-heading"><span class="map-workbench-icon" aria-hidden="true">◈</span><div><strong>Reference maps</strong><small>Create local image guides from this reference</small></div></div>
      <div class="map-engine-switch" role="group" aria-label="Map engine">
        <label><input type="radio" name="map-engine" value="built-in" ${state.mapEngine === "built-in" ? "checked" : ""} /><span>Built-in</span></label>
        <label><input type="radio" name="map-engine" value="comfyui" ${state.mapEngine === "comfyui" ? "checked" : ""} /><span>My ComfyUI models</span></label>
      </div>
      <div class="map-type-grid" role="group" aria-label="Map types">
        ${Object.entries(MAP_LABELS).map(([kind, label]) => `<label class="map-type" title="${MAP_HINTS[kind]}"><input type="checkbox" value="${kind}" ${["canny", "lineart", "depth", "pose"].includes(kind) ? "checked" : ""} ${kind === "animal_pose" && state.mapEngine !== "comfyui" ? "disabled" : ""} /><span>${label}</span></label>`).join("")}
      </div>
      <div class="map-comfy-settings" ${state.mapEngine === "comfyui" ? "" : "hidden"}>
        <label class="map-setting-label">Local ComfyUI address<input data-field="comfy-url" value="${escapeAttribute(state.comfyUrl)}" spellcheck="false" /></label>
        <div class="map-workflow-row"><select data-field="workflow-kind" aria-label="Map type for workflow">${Object.entries(MAP_LABELS).map(([kind, label]) => `<option value="${kind}">${label}</option>`).join("")}</select><button class="button secondary" data-action="choose-workflow" type="button">Choose API workflow…</button></div>
        <input data-field="workflow-file" type="file" accept=".json,application/json" hidden />
        <div class="map-workflow-nodes" hidden><label>Image input<select data-field="workflow-input-node"></select></label><label>Map output<select data-field="workflow-output-node"></select></label><button class="button secondary" data-action="save-workflow" type="button">Use this workflow</button></div>
        <small class="map-workflow-summary">Export a map workflow in API format from ComfyUI, with a LoadImage node and a SaveImage or PreviewImage node.</small>
      </div>
      <button class="button primary map-generate-button" data-action="generate-maps" type="button">Generate &amp; export maps</button>
      <div class="map-secondary-actions"><button class="button secondary" data-action="download-maps" type="button" ${state.mapDownloads.has(assetId) ? "" : "hidden"}>Download maps ZIP</button><select data-field="own-map-kind" aria-label="Type of your map">${Object.entries(MAP_LABELS).map(([kind, label]) => `<option value="${kind}">${label}</option>`).join("")}</select><button class="button secondary" data-action="upload-map" type="button">Add my map image…</button></div>
      <input data-field="own-map-file" type="file" accept="image/png,image/jpeg,image/webp" hidden />
      <small class="map-workbench-note">Maps process locally. Learned maps download publisher weights on first use; see THIRD_PARTY_NOTICES.md in the repo for sources and terms. Animal pose uses your local ComfyUI workflow.</small>
      <output class="map-workbench-status" aria-live="polite"></output>
    </section>`;
  }

  function bindMapControls(asset, sourceImage, sourceName) {
    const workbench = els.selectionDetails.querySelector(".map-workbench");
    const button = workbench.querySelector('[data-action="generate-maps"]');
    const status = workbench.querySelector(".map-workbench-status");
    const workflowKind = workbench.querySelector('[data-field="workflow-kind"]');
    const workflowFile = workbench.querySelector('[data-field="workflow-file"]');
    const workflowNodes = workbench.querySelector(".map-workflow-nodes");
    const workflowSummary = workbench.querySelector(".map-workflow-summary");
    const comfyUrl = workbench.querySelector('[data-field="comfy-url"]');
    const downloadButton = workbench.querySelector('[data-action="download-maps"]');
    let pendingWorkflow = null;
    let pendingName = "";
    let savedWorkflows = {};

    const showWorkflowSummary = () => {
      const saved = savedWorkflows[workflowKind.value];
      workflowSummary.textContent = saved
        ? `${MAP_LABELS[workflowKind.value]} uses ${saved.name} · ${saved.serverUrl}`
        : `No ${MAP_LABELS[workflowKind.value]} workflow yet. Export one in API format from ComfyUI, with LoadImage and SaveImage or PreviewImage nodes.`;
    };
    fetch(`/api/projects/${encodeURIComponent(state.currentProject?.id || "")}/map-workflows`)
      .then((response) => response.ok ? response.json() : Promise.reject(new Error("Could not load map workflows.")))
      .then((result) => { savedWorkflows = result.workflows || {}; showWorkflowSummary(); })
      .catch(() => { if (state.mapEngine === "comfyui") workflowSummary.textContent = "Could not load saved workflows."; });
    if (!state.mapDownloads.has(asset.id) && state.currentProject?.id) {
      fetch(`/api/projects/${encodeURIComponent(state.currentProject.id)}/maps`)
        .then((response) => response.ok ? response.json() : null)
        .then((result) => {
          const latest = result?.exports?.find((entry) => entry.sourceAssetId === asset.id);
          if (latest) {
            state.mapDownloads.set(asset.id, latest.downloadUrl);
            downloadButton.hidden = false;
          }
        }).catch(() => {});
    }
    workflowKind.addEventListener("change", showWorkflowSummary);
    workbench.querySelectorAll('input[name="map-engine"]').forEach((input) => input.addEventListener("change", () => {
      state.mapEngine = input.value;
      localStorage.setItem("ai-canvas-map-engine", state.mapEngine);
      workbench.querySelector(".map-comfy-settings").hidden = state.mapEngine !== "comfyui";
      const animalPose = workbench.querySelector('.map-type input[value="animal_pose"]');
      animalPose.disabled = state.mapEngine !== "comfyui";
      if (animalPose.disabled) animalPose.checked = false;
    }));
    comfyUrl.addEventListener("change", () => {
      state.comfyUrl = comfyUrl.value.trim();
      localStorage.setItem("ai-canvas-comfy-url", state.comfyUrl);
    });
    workbench.querySelector('[data-action="choose-workflow"]').addEventListener("click", () => workflowFile.click());
    workflowFile.addEventListener("change", async () => {
      const file = workflowFile.files?.[0];
      if (!file) return;
      try {
        if (file.size > 2 * 1024 * 1024) throw new Error("Choose an API workflow smaller than 2 MB.");
        const workflow = JSON.parse(await file.text());
        if (!workflow || typeof workflow !== "object" || Array.isArray(workflow)) throw new Error("Choose a ComfyUI workflow exported in API format.");
        const inputNodes = Object.entries(workflow).filter(([, node]) => node?.class_type === "LoadImage" && node.inputs?.image !== undefined);
        const outputNodes = Object.entries(workflow).filter(([, node]) => ["SaveImage", "PreviewImage"].includes(node?.class_type));
        if (!inputNodes.length || !outputNodes.length) throw new Error("The workflow needs a LoadImage node and a SaveImage or PreviewImage node.");
        const fillNodes = (selector, nodes) => {
          selector.replaceChildren(...nodes.map(([id, node]) => {
            const option = document.createElement("option");
            option.value = id;
            option.textContent = `${node._meta?.title || node.class_type} · ${id}`;
            return option;
          }));
        };
        fillNodes(workbench.querySelector('[data-field="workflow-input-node"]'), inputNodes);
        fillNodes(workbench.querySelector('[data-field="workflow-output-node"]'), outputNodes);
        pendingWorkflow = workflow;
        pendingName = file.name.replace(/\.json$/i, "");
        workflowNodes.hidden = false;
        workflowSummary.textContent = `${file.name} ready. Choose the image input and map output, then save.`;
      } catch (error) {
        pendingWorkflow = null;
        workflowNodes.hidden = true;
        workflowSummary.textContent = error.message || "Could not read workflow.";
      } finally {
        workflowFile.value = "";
      }
    });
    workbench.querySelector('[data-action="save-workflow"]').addEventListener("click", async () => {
      if (!pendingWorkflow || !state.currentProject?.id) return;
      const saveButton = workbench.querySelector('[data-action="save-workflow"]');
      saveButton.disabled = true;
      try {
        const response = await fetch(`/api/projects/${encodeURIComponent(state.currentProject.id)}/map-workflows`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ type: workflowKind.value, name: pendingName, serverUrl: comfyUrl.value.trim(),
            inputNodeId: workbench.querySelector('[data-field="workflow-input-node"]').value,
            outputNodeId: workbench.querySelector('[data-field="workflow-output-node"]').value,
            workflow: pendingWorkflow }),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not save workflow.");
        savedWorkflows[workflowKind.value] = result.workflow;
        state.comfyUrl = comfyUrl.value.trim();
        localStorage.setItem("ai-canvas-comfy-url", state.comfyUrl);
        pendingWorkflow = null;
        workflowNodes.hidden = true;
        showWorkflowSummary();
        setStatus(`${MAP_LABELS[workflowKind.value]} workflow saved`);
      } catch (error) {
        workflowSummary.textContent = error.message || "Could not save workflow.";
      } finally {
        saveButton.disabled = false;
      }
    });
    downloadButton.addEventListener("click", () => {
      const url = state.mapDownloads.get(asset.id);
      if (!url) return;
      const link = document.createElement("a");
      link.href = url;
      link.download = "reference-maps.zip";
      document.body.append(link);
      link.click();
      link.remove();
    });
    const ownMapFile = workbench.querySelector('[data-field="own-map-file"]');
    workbench.querySelector('[data-action="upload-map"]').addEventListener("click", () => ownMapFile.click());
    ownMapFile.addEventListener("change", async () => {
      const file = ownMapFile.files?.[0];
      if (!file) return;
      try {
        if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error("Choose a PNG, JPEG, or WebP map image.");
        const dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(new Error("Could not read the map image."));
          reader.readAsDataURL(file);
        });
        const kind = workbench.querySelector('[data-field="own-map-kind"]').value;
        const spot = findFreeCanvasSpot({
          width: asset.width,
          height: asset.height,
          anchor: asset,
          preferredSide: "right",
        });
        await addImage(dataUrl, file.name, { derivedFromAssetId: asset.id, derivedMapType: kind,
          mapSource: "uploaded", displayWidth: asset.width, displayHeight: asset.height,
          anchor: asset, x: spot.x, y: spot.y });
        fitAll();
        setStatus(`${MAP_LABELS[kind]} map added from ${file.name}`);
      } catch (error) {
        status.textContent = error.message || "Could not add map image.";
      } finally {
        ownMapFile.value = "";
      }
    });
    button.addEventListener("click", async () => {
      const types = [...workbench.querySelectorAll('.map-type input:checked')].map((input) => input.value);
      if (!types.length) { status.textContent = "Choose at least one map."; return; }
      if (!state.currentProject?.id) { status.textContent = "Open or create a project first."; return; }
      const reserved = [];
      const pending = new Map(types.map((kind) => {
        const key = uid("map-preview");
        const position = findFreeCanvasSpot({
          width: asset.width,
          height: asset.height,
          anchor: asset,
          preferredSide: "right",
          reserved,
          gap: 32,
        });
        reserved.push(position);
        const entry = createPendingPreview(key, `${MAP_LABELS[kind]} map`, {
          x: position.x,
          y: position.y,
          width: asset.width,
          height: asset.height,
          sourceSrc: asset.src,
          badge: `${MAP_LABELS[kind].toUpperCase()} MAP`,
          label: "Rendering locally…",
        });
        return [kind, { key, ...entry }];
      }));
      button.disabled = true;
      button.textContent = "Generating maps…";
      status.textContent = "Processing locally. Keep this project open.";
      try {
        const source = await sourceImage();
        const bytes = await mediaSourceToBytes(source);
        const response = await fetch(`/api/projects/${encodeURIComponent(state.currentProject.id)}/maps`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ imageBase64: exportDataToBase64(bytes), types, sourceName, sourceAssetId: asset.id,
            engine: state.mapEngine }),
        });
        const result = await response.json();
        if (response.status === 404) throw new Error("Maps are unavailable in the running server. Restart AI Canvas, then try again.");
        if (!response.ok) {
          if (result.missingService) window.AICanvasStudio?.promptInstallService?.(result.missingService, result.error);
          throw new Error(result.error || "Map generation failed.");
        }
        for (const [index, map] of (result.maps || []).entries()) {
          const slot = pending.get(map.type);
          await addImage(map.dataUrl, `${sourceName.replace(/\.[^.]+$/, "")} - ${MAP_LABELS[map.type]} map.png`, {
            derivedFromAssetId: asset.id,
            derivedMapType: map.type,
            mapSource: map.engine || "built-in",
            displayWidth: asset.width,
            displayHeight: asset.height,
            pendingKey: slot?.key,
            anchor: asset,
            x: slot?.x,
            y: slot?.y,
          });
          if (slot) removePendingPreview(slot.key);
        }
        if (result.downloadUrl) state.mapDownloads.set(asset.id, result.downloadUrl);
        if (result.maps?.length) fitAll();
        const failures = Object.entries(result.errors || {});
        const fallbackText = result.fallbacks?.length ? ` · built-in: ${result.fallbacks.map((type) => MAP_LABELS[type]).join(", ")}` : "";
        const message = `${result.maps?.length || 0} map${result.maps?.length === 1 ? "" : "s"} exported${fallbackText}${failures.length ? ` · ${failures.map(([type, error]) => `${MAP_LABELS[type]}: ${error}`).join("; ")}` : ""}`;
        status.textContent = message;
        const visibleStatus = els.selectionDetails.querySelector(".map-workbench-status");
        if (visibleStatus) visibleStatus.textContent = message;
        setStatus(message);
      } catch (error) {
        status.textContent = error.message || "Map generation failed.";
        setStatus(status.textContent);
      } finally {
        pending.forEach(({ key }) => removePendingPreview(key));
        button.disabled = false;
        button.textContent = "Generate & export maps";
      }
    });
  }

  function cropAnnotation(asset, annotation) {
    const source = new Image();
    return new Promise((resolve, reject) => {
      source.onload = () => {
        const sx = Math.round(annotation.x * source.naturalWidth);
        const sy = Math.round(annotation.y * source.naturalHeight);
        const sw = Math.max(1, Math.round(annotation.width * source.naturalWidth));
        const sh = Math.max(1, Math.round(annotation.height * source.naturalHeight));
        const max = state.exportPreferences.highestQualityMedia ? Number.POSITIVE_INFINITY : 512;
        const ratio = Math.min(1, max / Math.max(sw, sh));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(sw * ratio));
        canvas.height = Math.max(1, Math.round(sh * ratio));
        const context = canvas.getContext("2d", { alpha: false });
        context.drawImage(source, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/png"));
      };
      source.onerror = () => reject(new Error(asset.mediaError || `Could not read image source: ${asset.name}`));
      source.src = asset.src;
    });
  }

  function cropAnnotationFullRes(asset, annotation) {
    const source = new Image();
    return new Promise((resolve, reject) => {
      source.onload = () => {
        const sx = Math.round(annotation.x * source.naturalWidth);
        const sy = Math.round(annotation.y * source.naturalHeight);
        const sw = Math.max(1, Math.round(annotation.width * source.naturalWidth));
        const sh = Math.max(1, Math.round(annotation.height * source.naturalHeight));
        const canvas = document.createElement("canvas");
        canvas.width = sw;
        canvas.height = sh;
        const context = canvas.getContext("2d");
        context.drawImage(source, sx, sy, sw, sh, 0, 0, sw, sh);
        resolve({ dataUrl: canvas.toDataURL("image/png"), width: sw, height: sh });
      };
      source.onerror = () => reject(new Error(asset.mediaError || `Could not read image source: ${asset.name}`));
      source.src = asset.src;
    });
  }

  async function extractAnnotationCrops(entries = []) {
    const created = [];
    for (const entry of entries) {
      if (!entry?.asset || !entry?.annotation) continue;
      const crop = await cropAnnotationFullRes(entry.asset, entry.annotation);
      const base = (entry.asset.name || "Image").replace(/\.[^.]+$/, "");
      const suffix = entry.annotation.label || entry.annotation.letter || "crop";
      const cropName = `${base} (${suffix}).png`;
      const added = await addImage(crop.dataUrl, cropName, {
        anchor: entry.asset,
        preferredSide: "right",
        derivedFromAssetId: entry.asset.id,
        strictLoad: true,
      });
      if (added) created.push(added);
    }
    if (created.length > 1) {
      selectIds(created.map((asset) => asset.id), []);
    } else if (created.length === 1) {
      selectItem({ type: "asset", assetId: created[0].id });
    }
    if (created.length) {
      setStatus(`Cropped ${created.length} region${created.length === 1 ? "" : "s"} to canvas`);
    }
    return created;
  }

  async function replaceImageAsset(asset, dataUrl, options = {}) {
    if (!asset) return null;
    const before = captureSnapshot();
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Updated image could not be decoded."));
      el.src = dataUrl;
    });
    const natW = options.width || img.naturalWidth || asset.naturalWidth || 1024;
    const natH = options.height || img.naturalHeight || asset.naturalHeight || 1024;
    const oldNatW = asset.naturalWidth || natW;
    const oldNatH = asset.naturalHeight || natH;
    const dimsChanged = natW !== oldNatW || natH !== oldNatH;
    if (dimsChanged) {
      const ratio = Math.min(1, 620 / Math.max(natW, natH));
      asset.width = Math.max(120, Math.round(natW * ratio));
      asset.height = Math.max(90, Math.round(natH * ratio));
    }
    asset.src = dataUrl;
    asset.sourceFile = null;
    asset.naturalWidth = natW;
    asset.naturalHeight = natH;
    if (options.clearAnnotations) asset.annotations = [];
    renderAll();
    selectItem({ type: "asset", assetId: asset.id });
    pushHistory(before);
    scheduleSave();
    setStatus(options.statusText || `Updated ${asset.name}`);
    return asset;
  }

  async function trimAssetToAnnotation(asset, annotation) {
    if (!asset || !annotation) return null;
    const crop = await cropAnnotationFullRes(asset, annotation);
    return replaceImageAsset(asset, crop.dataUrl, {
      width: crop.width,
      height: crop.height,
      clearAnnotations: true,
      statusText: `Trimmed ${asset.name} to "${annotation.label || annotation.letter}"`,
    });
  }

  function getCompiledReferences() {
    const references = [];
    state.assets.forEach((asset, assetIndex) => {
      asset.annotations.forEach((annotation) => {
        if (!isReferenceActive(asset.id, annotation.id)) return;
        if (!annotation.rawInstruction) return;
        const assetNumber = String(asset.referenceNumber || assetIndex + 1).padStart(2, "0");
        references.push({
          asset,
          annotation,
          filename: `R${assetNumber}${annotation.letter}.png`,
        });
      });
    });
    return references;
  }

  function videoExtension(asset) {
    const byMime = {
      "video/mp4": "mp4",
      "video/webm": "webm",
      "video/quicktime": "mov",
      "video/x-matroska": "mkv",
    };
    if (byMime[asset.mimeType]) return byMime[asset.mimeType];
    const match = String(asset.name || asset.sourceFile || "").match(/\.([a-z0-9]{2,5})(?:$|\?)/i);
    return match?.[1]?.toLowerCase() || "mp4";
  }

  function getCompiledVideoReferences() {
    return state.assets
      .filter((asset) => asset.type === "video" && asset.videoInstruction?.trim() && isReferenceActive(asset.id))
      .map((asset, assetIndex) => ({
        kind: "video",
        asset,
        annotation: null,
        filename: `V${String(asset.referenceNumber || assetIndex + 1).padStart(2, "0")}.${videoExtension(asset)}`,
        instruction: asset.videoInstruction.trim(),
      }));
  }

  function getAllCompiledReferences() {
    return [
      ...getCompiledReferences().map((reference) => ({ ...reference, kind: "image", instruction: reference.annotation.rawInstruction })),
      ...getCompiledVideoReferences(),
    ];
  }

  let referenceListRenderId = 0;
  async function renderReferenceList() {
    const renderId = ++referenceListRenderId;
    const references = getAllCompiledReferences();
    els.cropCount.textContent = String(references.length);
    els.referenceList.innerHTML = "";
    if (!references.length) {
      els.referenceList.innerHTML = `<p class="muted">${state.activeScope ? "No annotated references in the active region." : "Annotations will appear here."}</p>`;
      return;
    }
    for (const reference of references) {
      const card = document.createElement("article");
      card.className = "reference-card";
      if (reference.kind === "video") {
        card.innerHTML = `
          <div class="reference-video-thumb" aria-hidden="true">▶</div>
          <div class="reference-copy">
            <strong>${escapeHtml(parseInstruction(reference.instruction).label)}</strong>
            <span>Whole video · ${formatDuration(reference.asset.duration)}</span>
            <small>${reference.filename}</small>
          </div>
        `;
      } else {
        const crop = await cropAnnotation(reference.asset, reference.annotation);
        if (renderId !== referenceListRenderId) return;
        card.innerHTML = `
          <img src="${crop}" alt="${escapeAttribute(reference.annotation.label)}" />
          <div class="reference-copy">
            <strong>${escapeHtml(reference.annotation.label)}</strong>
            <small>${reference.filename}</small>
          </div>
        `;
      }
      card.addEventListener("click", () => {
        selectItem(reference.kind === "video"
          ? { type: "asset", assetId: reference.asset.id }
          : { type: "annotation", assetId: reference.asset.id, annotationId: reference.annotation.id });
        setActivePanelTab("selection");
      });
      els.referenceList.append(card);
    }
  }

  function renderSelectionPanel() {
    const selected = state.selected;
    els.selectionDetails.innerHTML = "";
    els.selectionEmpty.hidden = Boolean(selected);
    els.selectionDetails.hidden = !selected;
    if (!selected) return;

    if (selected.type === "assets") {
      els.selectionDetails.innerHTML = `
        <h2 class="selection-title">${selected.assetIds.length} images selected</h2>
        <p class="muted">Drag any selected image to move the group. Use Delete to remove them.</p>
      `;
      return;
    }

    if (selected.type === "annotations") {
      els.selectionDetails.innerHTML = `
        <h2 class="selection-title">${selected.annotationIds.length} regions selected</h2>
        <p class="muted">Drag any selected region to move the group. Use Delete or Ctrl+D on the full selection.</p>
      `;
      return;
    }

    if (selected.type === "mixed") {
      const imageCount = selected.assetIds.length;
      const regionCount = selected.annotationIds.length;
      els.selectionDetails.innerHTML = `<h2 class="selection-title">${imageCount} image${imageCount === 1 ? "" : "s"} · ${regionCount} region${regionCount === 1 ? "" : "s"}</h2><p class="muted">Press Shift+A to use this selection for AI drafting and export. Selected images include all their annotations.</p>`;
      return;
    }

    if (selected.type === "asset") {
      const asset = findAsset(selected.assetId);
      if (!asset) return;
      if (asset.type === "video") {
        els.selectionDetails.innerHTML = `
          <h2 class="selection-title">Video</h2>
          <video class="selection-video-preview" controls muted playsinline preload="metadata"></video>
          <div class="video-frame-scrubber" aria-label="Frame preview">
            <div class="video-frame-scrubber-header"><strong>Selected frame</strong><output data-field="frame-time">0:00.000</output></div>
            <div class="video-frame-selection">
              <img class="video-frame-thumbnail" data-field="frame-thumbnail" alt="Selected video frame preview" />
              <button class="button secondary" data-action="capture-frame" type="button">Export frame</button>
            </div>
            <div class="video-frame-scrubber-controls">
              <input data-field="frame-timeline" type="range" min="0" max="0" value="0" step="0.001" aria-label="Video timeline" />
            </div>
            <small>Drag to preview · use ← → for frame steps · export uses this exact time</small>
          </div>
          <div class="selection-field"><label>Name</label><input data-field="asset-name" value="${escapeAttribute(asset.name)}" /></div>
          <div class="selection-field"><label>Whole-video instruction</label><textarea data-field="video-instruction" rows="3" placeholder="Use its camera movement and pacing">${escapeHtml(asset.videoInstruction || "")}</textarea></div>
          <p class="muted">${formatDuration(asset.duration)} · ${asset.naturalWidth}×${asset.naturalHeight} · the full video is the reference.</p>
          <div class="video-actions">
            <button class="button primary" data-action="open-frame-picker" type="button">Open frame picker</button>
            <button class="button secondary" data-action="annotate-video" type="button">Edit instruction</button>
          </div>
          <button class="button secondary" data-action="save-canvas-template" type="button">Save as template</button>
          <div class="selection-field">
            <label>Even frame extraction</label>
            <select data-field="frame-count">
              <option value="4">4 frames</option>
              <option value="8" selected>8 frames</option>
              <option value="12">12 frames</option>
            </select>
          </div>
          <button class="button primary" data-action="extract-frames" type="button">Extract evenly across video</button>
          ${asset.mediaError ? `<p class="selection-media-error">${escapeHtml(asset.mediaError)}</p>` : ""}
        `;
        const preview = els.selectionDetails.querySelector(".selection-video-preview");
        preview.src = asset.src;
        const timeline = els.selectionDetails.querySelector('[data-field="frame-timeline"]');
        const frameTime = els.selectionDetails.querySelector('[data-field="frame-time"]');
        const frameThumbnail = els.selectionDetails.querySelector('[data-field="frame-thumbnail"]');
        const renderFrameThumbnail = () => {
          if (preview.readyState < 2 || !preview.videoWidth || !preview.videoHeight) return;
          frameThumbnail.src = drawVideoIntoCanvas(preview, 240).toDataURL("image/jpeg", 0.82);
        };
        const syncFramePreview = () => {
          const time = Number(preview.currentTime) || 0;
          timeline.value = String(time);
          frameTime.value = formatVideoTime(time);
        };
        preview.addEventListener("loadedmetadata", () => {
          timeline.max = String(Number.isFinite(preview.duration) ? preview.duration : asset.duration || 0);
          syncFramePreview();
        });
        preview.addEventListener("timeupdate", syncFramePreview);
        preview.addEventListener("seeked", () => { syncFramePreview(); renderFrameThumbnail(); });
        preview.addEventListener("loadeddata", renderFrameThumbnail, { once: true });
        timeline.addEventListener("input", () => {
          preview.pause();
          preview.currentTime = Number(timeline.value) || 0;
          frameTime.value = formatVideoTime(timeline.value);
        });
        const stepFrame = (direction) => {
          preview.pause();
          const duration = Number.isFinite(preview.duration) ? preview.duration : asset.duration || 0;
          preview.currentTime = clamp((preview.currentTime || 0) + direction / 30, 0, duration);
        };
        timeline.addEventListener("keydown", (event) => {
          if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
            event.preventDefault();
            stepFrame(event.key === "ArrowLeft" ? -1 : 1);
          }
        });
        const nameInput = els.selectionDetails.querySelector('[data-field="asset-name"]');
        const instructionInput = els.selectionDetails.querySelector('[data-field="video-instruction"]');
        let beforeName = null;
        let beforeInstruction = null;
        nameInput.addEventListener("focus", () => { beforeName = captureSnapshot(); });
        nameInput.addEventListener("input", () => { asset.name = nameInput.value; renderAsset(asset); });
        nameInput.addEventListener("change", () => pushHistory(beforeName));
        instructionInput.addEventListener("focus", () => { beforeInstruction = captureSnapshot(); });
        instructionInput.addEventListener("input", () => {
          asset.videoInstruction = instructionInput.value;
          renderReferenceList();
          invalidateAIDraft("A whole-video instruction changed. Regenerate before exporting.");
          scheduleSave();
        });
        instructionInput.addEventListener("change", () => {
          const parsed = parseInstruction(instructionInput.value);
          asset.videoDescription = parsed.description;
          asset.videoUse = parsed.use;
          asset.videoAvoid = parsed.avoid;
          pushHistory(beforeInstruction);
          renderReferenceList();
        });
        els.selectionDetails.querySelector('[data-action="capture-frame"]').addEventListener("click", () => {
          extractVideoFrames(asset, 1, preview.currentTime || 0);
        });
        els.selectionDetails.querySelector('[data-action="annotate-video"]').addEventListener("click", () => {
          openVideoInstructionInput(asset, { before: captureSnapshot() });
        });
        els.selectionDetails.querySelector('[data-action="open-frame-picker"]').addEventListener("click", () => {
          openVideoFrameViewer(asset);
        });
        els.selectionDetails.querySelector('[data-action="extract-frames"]').addEventListener("click", () => {
          const count = Number(els.selectionDetails.querySelector('[data-field="frame-count"]').value) || 8;
          extractVideoFrames(asset, count);
        });
        els.selectionDetails.querySelector('[data-action="save-canvas-template"]').addEventListener("click", () => saveCanvasTemplate([asset], asset.name));
        return;
      }
      els.selectionDetails.innerHTML = `
        <h2 class="selection-title">Image</h2>
        <div class="selection-media-card">
          <img src="${escapeAttribute(asset.src)}" alt="${escapeAttribute(asset.name)} preview" />
          <div><strong>${formatVideoResolution(asset.naturalWidth, asset.naturalHeight)}</strong><span>${asset.derivedMapType ? "Map image" : "Source image"}</span></div>
        </div>
        <div class="selection-field"><label>Name</label><input data-field="asset-name" value="${escapeAttribute(asset.name)}" /></div>
        ${asset.mediaError ? `<p class="selection-media-error">${escapeHtml(asset.mediaError)}</p>` : ""}
        ${asset.derivedMapType ? `<div class="map-asset-detail"><span>${escapeHtml(MAP_LABELS[asset.derivedMapType] || "Custom")} map · ${escapeHtml(asset.mapSource || "local")}</span><button class="button secondary" data-action="download-map-image" type="button">Download image</button></div>` : ""}
        <p class="muted">${asset.annotations.length} annotation${asset.annotations.length === 1 ? "" : "s"}</p>
        ${mapControlsMarkup(asset.id)}
        <button class="button secondary" data-action="save-canvas-template" type="button">Save as template</button>
      `;
      bindMapControls(asset, () => asset.src, asset.name);
      els.selectionDetails.querySelector('[data-action="download-map-image"]')?.addEventListener("click", () => {
        const link = document.createElement("a");
        link.href = asset.src;
        link.download = asset.name;
        document.body.append(link);
        link.click();
        link.remove();
      });
      const input = els.selectionDetails.querySelector('[data-field="asset-name"]');
      let beforeEdit = null;
      input.addEventListener("focus", () => { beforeEdit = captureSnapshot(); });
      input.addEventListener("input", () => {
        asset.name = input.value;
        renderAsset(asset);
      });
      input.addEventListener("change", () => pushHistory(beforeEdit));
      els.selectionDetails.querySelector('[data-action="save-canvas-template"]').addEventListener("click", () => saveCanvasTemplate([asset], asset.name));
      return;
    }

    const result = findAnnotation(selected.annotationId);
    if (!result) return;
    const { asset, annotation } = result;
    const cropWidth = Math.max(1, Math.round((asset.naturalWidth || asset.width) * annotation.width));
    const cropHeight = Math.max(1, Math.round((asset.naturalHeight || asset.height) * annotation.height));
    els.selectionDetails.innerHTML = `
      <h2 class="selection-title">${annotation.letter} · ${escapeHtml(annotation.label)}</h2>
      <div class="selection-media-card annotation-selection-preview">
        <img data-field="annotation-preview" alt="${escapeAttribute(annotation.label)} crop preview" />
        <div><strong>${formatVideoResolution(cropWidth, cropHeight)}</strong><span>Crop from ${escapeHtml(asset.name)}</span></div>
      </div>
      <div class="selection-field"><label>Raw instruction</label><input data-field="raw" value="${escapeAttribute(annotation.rawInstruction)}" /></div>
      <div class="selection-field"><label>Label</label><input data-field="label" value="${escapeAttribute(annotation.label)}" /></div>
      ${mapControlsMarkup(asset.id)}
      <button class="button secondary" data-action="save-canvas-template" type="button">Save crop as template</button>
    `;
    bindMapControls(asset, () => cropAnnotation(asset, annotation), `${asset.name} ${annotation.letter}`);
    const annotationPreview = els.selectionDetails.querySelector('[data-field="annotation-preview"]');
    cropAnnotation(asset, annotation).then((src) => {
      if (state.selected?.annotationId === annotation.id && annotationPreview.isConnected) annotationPreview.src = src;
    }).catch(() => {});
    els.selectionDetails.querySelectorAll("input[data-field]").forEach((input) => {
      let beforeEdit = null;
      input.addEventListener("focus", () => { beforeEdit = captureSnapshot(); });
      input.addEventListener("input", () => {
        const field = input.dataset.field;
        if (field === "raw") {
          annotation.rawInstruction = input.value;
        } else {
          annotation[field] = input.value;
        }
        renderAnnotation(asset, annotation);
        renderReferenceList();
      });
      input.addEventListener("change", () => {
        if (input.dataset.field === "raw" && input.value.trim()) {
          Object.assign(annotation, parseInstruction(input.value));
          renderAnnotation(asset, annotation);
          renderSelectionPanel();
          renderReferenceList();
        }
        pushHistory(beforeEdit);
      });
    });
    els.selectionDetails.querySelector('[data-action="save-canvas-template"]').addEventListener("click", () => {
      const templateAsset = clone(asset);
      templateAsset.annotations = [clone(annotation)];
      saveCanvasTemplate([templateAsset], annotation.label || asset.name);
    });
  }

  function escapeHtml(value) {
    return String(value)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function escapeAttribute(value) {
    return escapeHtml(value);
  }

  const INSTRUCTION_TEMPLATE_KEY = "ai-canvas-instruction-templates-v1";

  function loadInstructionTemplates() {
    try {
      const templates = JSON.parse(localStorage.getItem(INSTRUCTION_TEMPLATE_KEY) || "[]");
      return Array.isArray(templates) ? templates.filter((item) => item?.name && item?.content) : [];
    } catch { return []; }
  }

  function storeInstructionTemplates(templates) {
    localStorage.setItem(INSTRUCTION_TEMPLATE_KEY, JSON.stringify(templates.slice(0, 40)));
    renderInstructionTemplates();
  }

  function applyInstructionTemplate(content) {
    els.formatInput.value = String(content || "");
    invalidateAIDraft("Drafting instructions changed. Regenerate before exporting.");
    scheduleSave();
    els.formatInput.focus();
    setStatus("Prompt instruction template applied");
  }

  function saveInstructionTemplate(name, content) {
    const cleanName = String(name || "").trim().slice(0, 80);
    const cleanContent = String(content || "").trim();
    if (!cleanName || !cleanContent) return false;
    const templates = loadInstructionTemplates();
    const existing = templates.findIndex((item) => item.name.toLowerCase() === cleanName.toLowerCase());
    const record = { id: existing >= 0 ? templates[existing].id : uid("template"), name: cleanName, content: cleanContent };
    if (existing >= 0) templates.splice(existing, 1, record);
    else templates.unshift(record);
    storeInstructionTemplates(templates);
    return true;
  }

  async function importInstructionTemplateFiles(files) {
    for (const file of [...files]) {
      if (!/\.(md|txt)$/i.test(file.name) && !["text/plain", "text/markdown"].includes(file.type)) continue;
      const content = await file.text();
      const name = file.name.replace(/\.(md|txt)$/i, "") || "Imported instructions";
      saveInstructionTemplate(name, content);
    }
    setStatus("Prompt instruction templates imported");
  }

  function renderInstructionTemplates() {
    const templates = loadInstructionTemplates();
    els.instructionTemplateShelf.innerHTML = templates.length ? "" : `<span class="template-empty">Save or drop a .md/.txt template here</span>`;
    templates.forEach((template) => {
      const item = document.createElement("div");
      item.className = "instruction-template";
      item.draggable = true;
      item.innerHTML = `<button type="button" title="Apply ${escapeAttribute(template.name)}">${escapeHtml(template.name)}</button><button type="button" class="instruction-template-remove" aria-label="Delete ${escapeAttribute(template.name)}">×</button>`;
      item.querySelector("button").addEventListener("click", () => applyInstructionTemplate(template.content));
      item.querySelector(".instruction-template-remove").addEventListener("click", () => {
        storeInstructionTemplates(loadInstructionTemplates().filter((entry) => entry.id !== template.id));
      });
      item.addEventListener("dragstart", (event) => {
        event.dataTransfer.effectAllowed = "copy";
        event.dataTransfer.setData("text/plain", template.content);
        event.dataTransfer.setData("application/x-ai-canvas-template", template.id);
      });
      els.instructionTemplateShelf.append(item);
    });
  }

  function buildPromptText() {
    const references = getCompiledReferences();
    const videoReferences = getCompiledVideoReferences();
    const objective = els.objectiveInput.value.trim() || "[Describe what you want to create]";
    const format = els.formatInput.value.trim();
    const lines = ["OBJECTIVE", objective, ""];

    const groups = new Map([["Reference crops", references]]);

    let referenceNumber = 0;
    groups.forEach((groupReferences, groupName) => {
      lines.push(groupName.toUpperCase());
      groupReferences.forEach((reference) => {
        referenceNumber += 1;
        const { annotation, filename } = reference;
        lines.push(`${referenceNumber}. ${filename}`);
        lines.push(`   Instruction: ${annotation.rawInstruction}`);
        lines.push("");
      });
    });

    if (videoReferences.length) {
      lines.push("VIDEO REFERENCES");
      videoReferences.forEach((reference) => {
        referenceNumber += 1;
        lines.push(`${referenceNumber}. ${reference.filename}`);
        lines.push(`   Whole-video instruction: ${reference.instruction}`);
        lines.push("");
      });
    }

    if (format) {
      lines.push("PROMPT DRAFTING INSTRUCTIONS", format, "");
    }
    lines.push(
      "REFERENCE RULE",
      "Use each crop or video only for the purpose described beside its exact filename. Do not assume access to original source images beyond these exported references.",
    );

    return lines.join("\n");
  }

  function compilePrompt() {
    const references = getAllCompiledReferences();
    const before = captureSnapshot();
    const finalPrompt = buildPromptText();
    state.aiDraft = {
      source: "rule-based",
      model: "deterministic-local",
      summary: "Local rule-based draft; crops were not transmitted or visually analyzed.",
      finalPrompt,
      originalPrompt: finalPrompt,
      edited: false,
      stale: false,
      fingerprint: draftFingerprint(),
      generatedAt: new Date().toISOString(),
      responseId: null,
      usage: null,
    };
    state.lastDraftError = "";
    renderPromptState();
    setActivePanelTab("prompt");
    if (els.shell.classList.contains("panel-collapsed")) togglePanel(false);
    pushHistory(before, { preserveDraft: true });
    setStatus(`${references.length} crop${references.length === 1 ? "" : "s"} compiled`);
  }

  function selectedProvider() {
    return state.providers.find((provider) => provider.id === els.providerInput.value) || null;
  }

  function setProviderConnection(kind, title, message) {
    els.providerConnection.className = `provider-connection ${kind}`;
    els.providerConnectionTitle.textContent = title;
    els.keyHint.textContent = message;
  }

  function localServerError(error, action) {
    if (error instanceof TypeError && /fetch|network/i.test(error.message || "")) {
      return `AI Canvas could not reach its local app server while ${action}. Restart the AI Canvas server, then refresh this page.`;
    }
    return error.message || `The local app server could not finish ${action}.`;
  }

  async function readApiResult(response, action) {
    const contentType = response.headers.get("content-type") || "";
    if (!contentType.includes("application/json")) {
      throw new Error(`LOCAL_SERVER_MISSING: This page is running without the AI Canvas app server. Restart it, refresh the page, and try ${action} again.`);
    }
    return response.json().catch(() => ({}));
  }

  function renderProviderOptions() {
    const preferred = state.providerId || els.providerInput.value || "gemini";
    els.providerInput.innerHTML = "";
    state.providers.forEach((provider) => {
      const option = document.createElement("option");
      option.value = provider.id;
      option.textContent = provider.name;
      els.providerInput.append(option);
    });
    els.providerInput.value = state.providers.some((provider) => provider.id === preferred)
      ? preferred
      : state.providers[0]?.id || "gemini";
    window.dispatchEvent(new Event("aicanvas:providers"));
  }

  function renderProviderSettings() {
    const provider = selectedProvider();
    if (!provider) {
      els.modelInput.innerHTML = "";
      setProviderConnection("error", "Provider unavailable", "Reload AI Canvas and try again.");
      return;
    }
    state.providerId = provider.id;
    const previousModel = savedWriterModels()[provider.id] || state.providerModels[provider.id];
    els.modelInput.innerHTML = "";
    provider.models.forEach((model) => {
      const option = document.createElement("option");
      option.value = model.id;
      option.textContent = `${model.name}${model.note ? ` · ${model.note}` : ""}`;
      els.modelInput.append(option);
    });
    const modelIds = provider.models.map((model) => model.id);
    if (previousModel && !modelIds.includes(previousModel)) {
      const option = document.createElement("option");
      option.value = previousModel;
      option.textContent = `${previousModel} · Custom`;
      els.modelInput.append(option);
      modelIds.push(previousModel);
    }
    els.modelInput.value = modelIds.includes(previousModel) ? previousModel : provider.defaultModel;
    els.customModelInput.value = modelIds.includes(previousModel) && !provider.models.some((model) => model.id === previousModel) ? previousModel : "";
    els.customApiBaseField.hidden = provider.id !== "custom";
    state.providerModel = els.modelInput.value;
    state.providerModels[provider.id] = els.modelInput.value;
    const panelProviderLabel = document.querySelector("#panelProviderLabel");
    if (panelProviderLabel) panelProviderLabel.textContent = provider.configured
      ? `${provider.name} · ready for drafting`
      : `${provider.name} · connect to draft`;
    document.querySelector("#panelProviderButton")?.classList.toggle("connected", Boolean(provider.configured));
    if (provider.configured) {
      els.providerStatus.textContent = `${provider.name} · connected`;
      setProviderConnection(
        "success",
        state.mockMode ? "Connected in test mode" : "Connected",
        provider.credentialStorage === "device-keychain"
          ? `${provider.name} is ready. Your key is saved on this device.`
          : `${provider.name} is ready for this session.`,
      );
      els.removeProviderButton.hidden = false;
    } else {
      els.providerStatus.textContent = `${provider.name} · not connected`;
      setProviderConnection("neutral", "Not connected", provider.id === "custom"
        ? "Enter your API base URL and key below."
        : `Add a ${provider.name} key under AI connections.`);
      els.removeProviderButton.hidden = true;
    }
    els.apiKeyInput.placeholder = `Paste ${provider.name} API key`;
  }

  async function checkProviderHealth() {
    try {
      const response = await fetch("/api/health", { cache: "no-store" });
      if (!response.ok) throw new Error("Local drafting server unavailable");
      const health = await response.json();
      const requestedProvider = state.providerId || savedDefaultWriter() || els.providerInput.value;
      state.providers = health.providers?.length ? health.providers : cloneProviderRegistry(FALLBACK_PROVIDERS);
      state.mockMode = Boolean(health.mockMode);
      els.projectsFolderPath.textContent = health.projectsFolder || "Project folder unavailable";
      const knownProviderIds = state.providers.map((provider) => provider.id);
      state.providerId = knownProviderIds.includes(requestedProvider) ? requestedProvider : knownProviderIds[0] || "gemini";
      renderProviderOptions();
      renderProviderSettings();
      const projectsReady = await refreshProjects();
      return { ...health, projectsReady };
    } catch (error) {
      state.providers = cloneProviderRegistry(FALLBACK_PROVIDERS);
      state.mockMode = false;
      renderProviderOptions();
      renderProviderSettings();
      els.providerStatus.textContent = "AI server not running";
      setProviderConnection("error", "Local server unavailable", localServerError(error, "checking provider settings"));
      els.projectsFolderPath.textContent = "AI Canvas app server not running";
      renderProjectList();
      return null;
    }
  }

  function renderExportPreferences() {
    els.copyPromptOnExportInput.checked = state.exportPreferences.copyPrompt;
    els.openFolderOnExportInput.checked = state.exportPreferences.openFolder;
    els.highestQualityMediaInput.checked = true;
  }

  async function loadExportPreferences() {
    try {
      const response = await fetch("/api/preferences", { cache: "no-store" });
      if (!response.ok) throw new Error("Could not load export settings");
      const result = await response.json();
      state.exportPreferences = {
        copyPrompt: result.preferences?.copyPromptOnExport !== false,
        openFolder: result.preferences?.openFolderOnExport !== false,
        highestQualityMedia: true,
      };
      state.workspacePreferences = {
        lastActiveProjectId: result.preferences?.lastActiveProjectId || null,
        openProjectIds: Array.isArray(result.preferences?.openProjectIds) ? result.preferences.openProjectIds : [],
      };
      state.providerId = savedDefaultWriter() || result.preferences?.providerId || "gemini";
      els.customApiBaseInput.value = result.preferences?.customApiBase || "http://127.0.0.1:1234/v1";
      renderExportPreferences();
    } catch (error) {
      console.error(error);
      renderExportPreferences();
    }
  }

  async function saveExportPreferences() {
    state.exportPreferences = {
      copyPrompt: els.copyPromptOnExportInput.checked,
      openFolder: els.openFolderOnExportInput.checked,
      highestQualityMedia: true,
    };
    try {
      const response = await fetch("/api/preferences", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          copyPromptOnExport: state.exportPreferences.copyPrompt,
          openFolderOnExport: state.exportPreferences.openFolder,
          highestQualityMedia: state.exportPreferences.highestQualityMedia,
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Could not save export settings");
      setStatus("Export settings saved");
    } catch (error) {
      console.error(error);
      setStatus("Export settings could not be saved");
    }
  }

  function scheduleWorkspacePreferences() {
    clearTimeout(state.preferencesSaveTimer);
    state.preferencesSaveTimer = setTimeout(async () => {
      const openProjectIds = state.projects
        .filter((project) => state.openProjectIds.has(project.id))
        .map((project) => project.id);
      state.workspacePreferences = {
        lastActiveProjectId: state.currentProject?.id || null,
        openProjectIds,
      };
      try {
        await fetch("/api/preferences", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...state.workspacePreferences, providerId: state.providerId }),
        });
      } catch (error) {
        console.error(error);
      }
    }, 180);
  }

  async function saveProviderCredential() {
    const providerId = els.providerInput.value;
    const apiKey = els.apiKeyInput.value.trim();
    if (!apiKey) {
      setStatus("Paste an API key first");
      setProviderConnection("error", "API key required", "Paste the selected provider's API key before connecting.");
      els.apiKeyInput.focus();
      return false;
    }
    els.saveProviderButton.disabled = true;
    els.saveProviderButton.textContent = "Connecting…";
    setProviderConnection("connecting", "Checking key…", `Connecting to ${selectedProvider()?.name || "provider"}.`);
    try {
      const response = await fetch(`/api/providers/${encodeURIComponent(providerId)}/credential`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey, apiBase: providerId === "custom" ? els.customApiBaseInput.value.trim() : undefined }),
      });
      const result = await readApiResult(response, "connecting the provider");
      if (!response.ok) throw new Error(result.error || "Provider setup failed");
      els.apiKeyInput.value = "";
      await checkProviderHealth();
      setStatus(`${selectedProvider()?.name || "Provider"} connected`);
      return true;
    } catch (error) {
      const isLocalFailure = (error instanceof TypeError && /fetch|network/i.test(error.message || ""))
        || String(error.message || "").startsWith("LOCAL_SERVER_MISSING:");
      const message = isLocalFailure && String(error.message || "").startsWith("LOCAL_SERVER_MISSING:")
        ? String(error.message).replace("LOCAL_SERVER_MISSING: ", "")
        : localServerError(error, "connecting the provider");
      setProviderConnection("error", isLocalFailure ? "Local server unavailable" : "Could not connect", message);
      setStatus(message);
      return false;
    } finally {
      els.saveProviderButton.disabled = false;
      els.saveProviderButton.textContent = "Connect";
    }
  }

  async function removeProviderCredential() {
    const provider = selectedProvider();
    if (!provider) return;
    try {
      setProviderConnection("connecting", "Removing key…", `Disconnecting ${provider.name}.`);
      const response = await fetch(`/api/providers/${encodeURIComponent(provider.id)}/credential`, { method: "DELETE" });
      const result = await readApiResult(response, "removing the provider key");
      if (!response.ok) throw new Error(result.error || "Could not remove provider key");
      await checkProviderHealth();
      setStatus(`${provider.name} key removed`);
    } catch (error) {
      const isLocalFailure = (error instanceof TypeError && /fetch|network/i.test(error.message || ""))
        || String(error.message || "").startsWith("LOCAL_SERVER_MISSING:");
      const message = isLocalFailure && String(error.message || "").startsWith("LOCAL_SERVER_MISSING:")
        ? String(error.message).replace("LOCAL_SERVER_MISSING: ", "")
        : localServerError(error, "removing the provider key");
      setProviderConnection("error", isLocalFailure ? "Local server unavailable" : "Could not remove key", message);
      setStatus(message);
    }
  }

  function setCurrentProject(project) {
    state.currentProject = project;
    if (project?.id) state.openProjectIds.add(project.id);
    els.currentProjectName.textContent = project?.name || "No project loaded";
    els.saveProjectButton.disabled = !project;
    renderProjectList();
    renderVideoJobs();
    renderProjectTabs();
  }

  async function openProjectFolder(projectId) {
    if (!projectId) return;
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/open-folder`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Couldn't open the project folder.");
      if (result.desktopIsolated) {
        setStatus(`Folder ready: ${result.folder}`);
        window.dispatchEvent(new CustomEvent("aicanvas:browse-folder", {
          detail: {
            mode: "view",
            initialPath: result.folder,
            title: state.currentProject?.name ? `${state.currentProject.name} folder` : "Project folder",
            subtitle: "Contents of this project directory on disk",
            banner: "Tip: Start AI Canvas from your own terminal (python start.py) to open Windows Explorer directly.",
          },
        }));
        return;
      }
      setStatus("Opened project folder in Explorer");
    } catch (error) {
      const message = error.message || "Couldn't open the project folder.";
      setStatus(message);
      window.dispatchEvent(new CustomEvent("aicanvas:notice", { detail: { title: "Couldn't open folder", tone: "error", body: message } }));
    }
  }

  function renderProjectTabs() {
    els.projectTabs.innerHTML = "";
    state.projects
      .filter((project) => state.openProjectIds.has(project.id))
      .forEach((project) => {
        const tab = document.createElement("div");
        tab.className = "project-tab";
        tab.classList.toggle("current", project.id === state.currentProject?.id);
        if (project.id === state.currentProject?.id) requestAnimationFrame(() => tab.scrollIntoView({ block: "nearest", inline: "nearest" }));
        if (state.renamingProjectId === project.id) {
          const input = document.createElement("input");
          input.className = "project-tab-rename";
          input.value = project.name;
          input.setAttribute("aria-label", "Rename project");
          const finish = async () => {
            if (state.renamingProjectId !== project.id) return;
            await renameCurrentProject(input.value, project.id);
          };
          input.addEventListener("keydown", (event) => {
            if (event.key === "Enter") finish();
            if (event.key === "Escape") {
              state.renamingProjectId = null;
              renderProjectTabs();
            }
          });
          input.addEventListener("blur", finish);
          tab.append(input);
          requestAnimationFrame(() => {
            input.focus();
            input.select();
          });
        } else {
          const name = document.createElement("button");
          name.type = "button";
          name.className = "project-tab-name";
          name.textContent = project.name;
          name.title = `${project.name} — double-click to rename`;
          name.addEventListener("click", () => loadProject(project.id));
          name.addEventListener("dblclick", async (event) => {
            event.preventDefault();
            if (project.id !== state.currentProject?.id) await loadProject(project.id);
            state.renamingProjectId = project.id;
            renderProjectTabs();
          });
          tab.append(name);
          if (project.id === state.currentProject?.id) {
            const folder = document.createElement("button");
            folder.type = "button";
            folder.className = "project-tab-folder";
            folder.title = "Open project folder";
            folder.setAttribute("aria-label", `Open ${project.name} folder`);
            folder.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 7.5h6l1.8 2h9.2v8.8a1.7 1.7 0 0 1-1.7 1.7H5.2a1.7 1.7 0 0 1-1.7-1.7V7.5Z"/><path d="M3.5 7.5V5.7A1.7 1.7 0 0 1 5.2 4h4.1l2 2h7.5a1.7 1.7 0 0 1 1.7 1.7v1.8"/></svg>`;
            folder.addEventListener("click", (event) => {
              event.stopPropagation();
              openProjectFolder(project.id);
            });
            tab.append(folder);
          }
        }
        const close = document.createElement("button");
        close.type = "button";
        close.className = "project-tab-close";
        close.textContent = "×";
        close.title = "Close tab (folder is kept)";
        close.setAttribute("aria-label", `Close ${project.name} tab`);
        close.addEventListener("click", () => closeProjectTab(project.id));
        tab.append(close);
        els.projectTabs.append(tab);
      });
  }

  async function closeProjectTab(projectId) {
    if (projectId === state.currentProject?.id) await saveCurrentProject({ quiet: true, refresh: false });
    state.openProjectIds.delete(projectId);
    if (projectId === state.currentProject?.id) {
      const next = state.projects.find((project) => state.openProjectIds.has(project.id));
      if (next) await loadProject(next.id);
      else {
        state.currentProject = null;
        applySnapshot({}, { save: false, preserveProviderSettings: true });
        setCurrentProject(null);
        setStatus("Project tab closed; its folder is still saved");
      }
    }
    renderProjectTabs();
    scheduleWorkspacePreferences();
  }

  function renderProjectList() {
    els.projectList.innerHTML = "";
    if (!state.projects.length) {
      els.projectList.innerHTML = `<p class="muted">No saved projects yet.</p>`;
      return;
    }
    state.projects.forEach((project) => {
      const card = document.createElement("article");
      card.className = "project-card";
      card.classList.toggle("current", project.id === state.currentProject?.id);
      const updated = project.updatedAt ? new Date(project.updatedAt).toLocaleString() : "Not saved";
      card.innerHTML = `
        <div class="project-card-copy">
          <strong>${escapeHtml(project.name)}</strong>
          <small>${project.assetCount || 0} asset${project.assetCount === 1 ? "" : "s"} · ${escapeHtml(updated)}</small>
        </div>
        <div class="project-card-actions">
          <button class="button ghost project-switch-button" type="button">${project.id === state.currentProject?.id ? "Open" : "Switch"}</button>
          <button class="text-button project-duplicate-button" type="button">Duplicate</button>
          <button class="text-button danger project-delete-button" type="button">Delete</button>
        </div>
      `;
      card.querySelector(".project-switch-button").addEventListener("click", () => {
        state.openProjectIds.add(project.id);
        loadProject(project.id);
      });
      card.querySelector(".project-duplicate-button").addEventListener("click", () => duplicateProject(project.id));
      card.querySelector(".project-delete-button").addEventListener("click", () => deleteProject(project));
      els.projectList.append(card);
    });
  }

  async function duplicateProject(projectId) {
    try {
      if (state.currentProject?.id === projectId && !(await saveCurrentProject({ quiet: true, refresh: false }))) return;
      setStatus("Duplicating project…");
      const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/duplicate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const project = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(project.error || "Project duplication failed");
      state.openProjectIds.add(project.id);
      await refreshProjects();
      await loadProject(project.id);
      setStatus(`${project.name} created`);
    } catch (error) {
      setStatus(error.message || "Project duplication failed");
    }
  }

  async function deleteProject(project) {
    const confirmed = window.confirm(
      `Delete “${project.name}” permanently?\n\nIts project folder, source media, and every export package will be removed. This cannot be undone.`,
    );
    if (!confirmed) return;
    try {
      clearTimeout(state.folderSaveTimer);
      const response = await fetch(`/api/projects/${encodeURIComponent(project.id)}`, { method: "DELETE" });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Project deletion failed");
      const wasCurrent = state.currentProject?.id === project.id;
      state.openProjectIds.add(project.id);
      if (wasCurrent) {
        state.currentProject = null;
        applySnapshot({}, { save: false, preserveProviderSettings: true });
        setCurrentProject(null);
      }
      await refreshProjects();
      if (wasCurrent) {
        const next = state.projects[0];
        if (next) await loadProject(next.id);
        else await createProject({ quick: true, startup: true });
      }
      scheduleWorkspacePreferences();
      setStatus(`${project.name} and its folder were deleted permanently`);
    } catch (error) {
      setStatus(error.message || "Project deletion failed");
    }
  }

  async function refreshProjects() {
    try {
      const response = await fetch("/api/projects", { cache: "no-store" });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Could not load projects");
      state.projects = result.projects || [];
      if (!state.workspaceTabsInitialized) {
        const openIds = new Set(state.workspacePreferences.openProjectIds || []);
        const existing = new Set(state.projects.map((project) => project.id));
        state.openProjectIds = new Set([...openIds].filter((id) => existing.has(id)));
        const fallback = state.workspacePreferences.lastActiveProjectId;
        if (!state.openProjectIds.size && existing.has(fallback)) state.openProjectIds.add(fallback);
        state.workspaceTabsInitialized = true;
      }
      if (result.folder) els.projectsFolderPath.textContent = result.folder;
      renderProjectList();
      renderProjectTabs();
      return true;
    } catch {
      state.projects = [];
      renderProjectList();
      renderProjectTabs();
      return false;
    }
  }

  async function saveCurrentProject(options = {}) {
    // One save at a time per window, each based on the revision the previous one produced.
    while (state.saveInFlight) await state.saveInFlight.catch(() => false);
    const run = saveCurrentProjectOnce(options);
    state.saveInFlight = run;
    try {
      return await run;
    } finally {
      if (state.saveInFlight === run) state.saveInFlight = null;
    }
  }

  async function saveCurrentProjectOnce({ quiet = false, refresh = true, force = false } = {}) {
    if (!state.currentProject) {
      if (!quiet) {
        setStatus("Create or load a project first");
        setActivePanelTab("projects");
      }
      return false;
    }
    const targetProjectId = state.currentProject.id;
    const targetProjectName = state.currentProject.name;
    if (state.projectConflict?.projectId === targetProjectId && !force) return false;
    const snapshot = captureSnapshot();
    const snapshotRevision = Math.max(Date.now(), state.projectSaveRevision + 1);
    state.projectSaveRevision = snapshotRevision;
    els.saveProjectButton.disabled = true;
    els.saveProjectButton.textContent = "Saving…";
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(targetProjectId)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ snapshot, snapshotRevision, baseRevision: state.projectBaseRevision ?? undefined, force }),
      });
      const project = await response.json().catch(() => ({}));
      if (response.status === 409 && project.conflict) {
        markProjectConflict(targetProjectId, project.revision);
        return false;
      }
      if (!response.ok) throw new Error(project.error || "Project save failed");
      if (state.currentProject?.id === targetProjectId) {
        state.projectBaseRevision = project.revision ?? snapshotRevision;
        if (force) clearProjectConflict();
        projectChannel?.postMessage({ type: "saved", projectId: targetProjectId, revision: state.projectBaseRevision, from: windowId });
      }
      if (refresh) await refreshProjects();
      else {
        const index = state.projects.findIndex((item) => item.id === project.id);
        if (index >= 0) state.projects[index] = project;
      }
      if (state.currentProject?.id === targetProjectId) {
        state.currentProject = project;
        setCurrentProject(project);
        els.saveText.textContent = `Saved to ${project.name}`;
      }
      if (!quiet) setStatus(`${project.name} saved`);
      return true;
    } catch (error) {
      setStatus(error.message || `${targetProjectName} save failed`);
      return false;
    } finally {
      els.saveProjectButton.disabled = !state.currentProject;
      els.saveProjectButton.textContent = "Save current project";
    }
  }

  async function createProject({ quick = false, preserveCanvas = false, startup = false } = {}) {
    clearTimeout(state.folderSaveTimer);
    if (state.currentProject && !(await saveCurrentProject({ quiet: true, refresh: false }))) return;
    const preservedSnapshot = preserveCanvas ? captureSnapshot() : null;
    const name = quick ? "Untitled project" : els.newProjectNameInput.value.trim() || "Untitled project";
    els.createProjectButton.disabled = true;
    els.topCreateProjectButton.disabled = true;
    try {
      const response = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const project = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(project.error || "Project creation failed");
      state.history.past = [];
      state.history.future = [];
      state.openProjectIds.add(project.id);
      state.pendingPreviews.forEach(({ element, timer }) => {
        if (timer) window.clearInterval(timer);
        element.remove();
      });
      state.pendingPreviews.clear();
      setCurrentProject(project);
      applySnapshot(preservedSnapshot || {}, { save: false, preserveProviderSettings: true });
      els.newProjectNameInput.value = "";
      await saveCurrentProject({ quiet: true });
      scheduleWorkspacePreferences();
      if (quick && !startup) {
        state.renamingProjectId = project.id;
        renderProjectTabs();
      }
      if (startup) setStatus(`${project.name} created and loaded`);
    } catch (error) {
      setStatus(error.message || "Project creation failed");
    } finally {
      els.createProjectButton.disabled = false;
      els.topCreateProjectButton.disabled = false;
    }
  }

  async function renameCurrentProject(value, projectId = state.currentProject?.id) {
    if (!projectId || projectId !== state.currentProject?.id) return false;
    const name = String(value || "").trim();
    if (!name) {
      setStatus("Project name cannot be empty");
      state.renamingProjectId = projectId;
      renderProjectTabs();
      return false;
    }
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const project = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(project.error || "Project rename failed");
      state.currentProject = project;
      state.renamingProjectId = null;
      await refreshProjects();
      setCurrentProject(project);
      setStatus(`Renamed to ${project.name}`);
      return true;
    } catch (error) {
      setStatus(error.message || "Project rename failed");
      return false;
    }
  }

  async function loadProject(projectId) {
    if (projectId === state.currentProject?.id) {
      return;
    }
    if (state.projectSwitching) return;
    state.projectSwitching = true;
    try {
    clearTimeout(state.folderSaveTimer);
    const conflicted = state.projectConflict?.projectId === state.currentProject?.id;
    if (state.currentProject && !conflicted && !(await saveCurrentProject({ quiet: true, refresh: false }))) return;
    clearProjectConflict();
    setStatus("Loading project…");
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, { cache: "no-store" });
      const project = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(project.error || "Project load failed");
      state.history.past = [];
      state.history.future = [];
      state.openProjectIds.add(project.id);
      state.renamingProjectId = null;
      setCurrentProject(project);
      state.projectBaseRevision = project.revision ?? null;
      applySnapshot(project.snapshot || {}, { save: false, preserveProviderSettings: true });
      state.assets.filter((asset) => asset.type === "video").forEach((asset) => { ensureVideoScrubProxy(asset); });
      await restoreVideoJobs(project.id);
      updateHistoryButtons();
      els.saveText.textContent = `Saved to ${project.name}`;
      setStatus(`${project.name} loaded`);
      const mediaErrors = (project.snapshot?.assets || []).filter((asset) => asset.mediaError);
      if (mediaErrors.length) {
        setStatus(`${project.name} loaded with ${mediaErrors.length} missing media file${mediaErrors.length === 1 ? "" : "s"}. Select the red placeholder for details.`);
      }
      scheduleWorkspacePreferences();
      closeAssetLibrary();
    } catch (error) {
      setStatus(error.message || "Project load failed");
    }
    } finally { state.projectSwitching = false; }
  }

  async function initializeWorkspace() {
    await loadExportPreferences();
    const health = await checkProviderHealth();
    if (!health) {
      await restoreProject();
      return;
    }
    if (!health.projectsReady) {
      await restoreProject();
      setStatus("Project folders could not be scanned");
      return;
    }
    const preferredProject = state.projects.find((project) => project.id === state.workspacePreferences.lastActiveProjectId)
      || state.projects[0];
    if (preferredProject) {
      await loadProject(preferredProject.id);
      return;
    }
    const restored = await restoreProject();
    await createProject({ quick: true, preserveCanvas: restored, startup: true });
  }

  async function buildDraftPayload() {
    const references = getCompiledReferences();
    const videos = getCompiledVideoReferences();
    const payloadReferences = [];
    for (const reference of references) {
      payloadReferences.push({
        filename: reference.filename,
        instruction: reference.annotation.rawInstruction,
        imageDataUrl: await cropAnnotation(reference.asset, reference.annotation),
      });
    }
    for (const reference of videos) {
      payloadReferences.push({
        filename: reference.filename,
        instruction: `${reference.instruction} The attached image is a contact sheet sampled across the entire video. Infer only motion or temporal qualities supported by those samples.`,
        imageDataUrl: await buildVideoContactSheet(reference.asset),
      });
    }
    return {
      provider: els.providerInput.value,
      model: els.modelInput.value,
      imageDetail: els.imageDetailInput.value,
      objective: els.objectiveInput.value.trim(),
      draftingInstructions: els.formatInput.value.trim(),
      references: payloadReferences,
    };
  }

  function validateStructuredDraft(result, compiled) {
    const finalPrompt = String(result.finalPrompt || "").trim();
    if (!finalPrompt) throw new Error("The drafting model returned an empty prompt.");
    if (!Array.isArray(result.references)) throw new Error("The drafting model returned no structured reference analysis.");
    const expected = compiled.map((reference) => reference.filename);
    const expectedSet = new Set(expected);
    const returned = result.references.map((reference) => String(reference?.filename || ""));
    const returnedSet = new Set(returned);
    const duplicates = returned.filter((filename, index) => returned.indexOf(filename) !== index);
    const missing = expected.filter((filename) => !returnedSet.has(filename));
    const unknown = returned.filter((filename) => !expectedSet.has(filename));
    if (duplicates.length || missing.length || unknown.length || returned.length !== expected.length) {
      const details = [
        missing.length ? `missing ${missing.join(", ")}` : "",
        unknown.length ? `unknown ${[...new Set(unknown)].join(", ")}` : "",
        duplicates.length ? `duplicate ${[...new Set(duplicates)].join(", ")}` : "",
      ].filter(Boolean).join("; ");
      throw new Error(`Draft reference analysis did not match the submitted crops${details ? ` (${details})` : ""}.`);
    }
    const missingInPrompt = expected.filter((filename) => !finalPrompt.includes(filename));
    if (missingInPrompt.length) {
      throw new Error(`Draft omitted reference filename${missingInPrompt.length === 1 ? "" : "s"}: ${missingInPrompt.join(", ")}`);
    }
    const promptFilenames = finalPrompt.match(/\bR\d{2,}[A-Z]+\.png\b/g) || [];
    const unknownInPrompt = [...new Set(promptFilenames.filter((filename) => !expectedSet.has(filename)))];
    if (unknownInPrompt.length) throw new Error(`Draft cited unknown reference filename${unknownInPrompt.length === 1 ? "" : "s"}: ${unknownInPrompt.join(", ")}`);
    return finalPrompt;
  }

  function applyStructuredDraft(result, before, fingerprint) {
    const compiled = getAllCompiledReferences();
    const compiledByFilename = new Map(compiled.map((reference) => [reference.filename, reference]));
    const finalPrompt = validateStructuredDraft(result, compiled);
    (result.references || []).forEach((analysis) => {
      const reference = compiledByFilename.get(analysis.filename);
      if (!reference) return;
      if (reference.kind === "video") {
        reference.asset.videoDescription = analysis.description || reference.asset.videoDescription;
        reference.asset.videoUse = analysis.use || reference.asset.videoUse;
        reference.asset.videoAvoid = analysis.avoid || "";
        reference.asset.videoObservations = Array.isArray(analysis.observations) ? analysis.observations : [];
      } else {
        reference.annotation.description = analysis.description || reference.annotation.description;
        reference.annotation.use = analysis.use || reference.annotation.use;
        reference.annotation.avoid = analysis.avoid || "";
        reference.annotation.aiObservations = Array.isArray(analysis.observations)
          ? analysis.observations
          : [];
      }
    });
    state.aiDraft = {
      source: "vision-model",
      provider: result.provider || els.providerInput.value,
      model: result.model || els.modelInput.value,
      summary: result.summary || "",
      finalPrompt,
      originalPrompt: finalPrompt,
      edited: false,
      stale: false,
      fingerprint,
      generatedAt: new Date().toISOString(),
      responseId: result.responseId || null,
      usage: result.usage || null,
    };
    state.lastDraftError = "";
    renderPromptState();
    renderReferenceList();
    renderSelectionPanel();
    setActivePanelTab("prompt");
    if (els.shell.classList.contains("panel-collapsed")) togglePanel(false);
    pushHistory(before, { preserveDraft: true });
  }

  async function analyzeAndDraft() {
    if (state.draftController) {
      state.draftController.abort();
      setStatus("Cancelling analysis…");
      return;
    }
    const references = getAllCompiledReferences();
    if (!references.length) {
      setStatus(state.activeScope ? "Active region has no annotated references" : "Annotate at least one reference crop first");
      return;
    }
    if (els.apiKeyInput.value.trim() && !(await saveProviderCredential())) return;
    const before = captureSnapshot();
    const fingerprint = draftFingerprint();
    const requestId = ++state.draftRequestId;
    const originalLabel = els.previewButton.textContent;
    const controller = new AbortController();
    state.draftController = controller;
    state.lastDraftError = "";
    renderPromptState();
    els.previewButton.textContent = "Cancel";
    setStatus(`Preparing ${references.length} crop${references.length === 1 ? "" : "s"}…`);
    try {
      const payload = await buildDraftPayload();
      if (controller.signal.aborted) throw new DOMException("Draft cancelled", "AbortError");
      if (fingerprint !== draftFingerprint()) throw new DOMException("Canvas changed while crops were being prepared", "AbortError");
      setStatus(`Analyzing with ${payload.model}…`);
      const response = await fetch("/api/draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || `Drafting failed (${response.status})`);
      if (requestId !== state.draftRequestId || fingerprint !== draftFingerprint()) {
        const staleError = new Error("The AI response was discarded because the canvas changed while it was drafting. Retry with the current references.");
        staleError.name = "StaleDraftError";
        throw staleError;
      }
      applyStructuredDraft(result, before, fingerprint);
      setStatus(`Drafted with ${result.model || payload.model}`);
      checkProviderHealth();
      return true;
    } catch (error) {
      if (error.name === "AbortError") setStatus("Analysis cancelled");
      else {
        console.error(error);
        state.lastDraftError = error.message || "Image-aware drafting failed";
        renderPromptState();
        setStatus(state.lastDraftError);
      }
    } finally {
      if (state.draftController === controller) state.draftController = null;
      els.previewButton.textContent = originalLabel;
    }
    return false;
  }

  function dataUrlToBytes(dataUrl) {
    const base64 = dataUrl.split(",")[1] || "";
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  }

  async function mediaSourceToBytes(source) {
    if (String(source).startsWith("data:")) return dataUrlToBytes(source);
    const response = await fetch(source);
    if (!response.ok) throw new Error(`Could not read local media for export (${response.status}).`);
    return new Uint8Array(await response.arrayBuffer());
  }

  let exportSourceProvider = null;

  function referenceIsCited(filename, refTag, prompt) {
    if (!prompt) return false;
    if (filename && prompt.includes(filename)) return true;
    if (refTag) {
      const escaped = refTag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (new RegExp(`${escaped}\\b`, "i").test(prompt)) return true;
    }
    const match = String(filename || "").match(/^(image|video)(\d+)\.[a-z0-9]+$/i);
    if (match) {
      const [, kind, num] = match;
      return new RegExp(`(?:@\\s*${kind}\\s*${num}\\b|\\b${kind}\\s*${num}\\b)`, "i").test(prompt);
    }
    return false;
  }

  function resolveExportContext() {
    const provided = typeof exportSourceProvider === "function" ? exportSourceProvider() : null;
    const rawSources = Array.isArray(provided?.sources) ? provided.sources : [];
    let sources = [];
    if (typeof exportSourceProvider === "function") {
      let imgIdx = 0;
      let vidIdx = 0;
      sources = rawSources.map((source) => {
        if (source.isVideo) {
          vidIdx += 1;
          const num = Number((source.refName || "").match(/\d+/)?.[0]) || vidIdx;
          const filename = source.exportFilename || `video${num}.${videoExtension(source.asset)}`;
          return {
            kind: "video",
            asset: source.asset,
            annotation: null,
            filename,
            refTag: source.refName || `@video${num}`,
            instruction: source.note || source.asset.videoInstruction?.trim() || "Use video reference as instructed.",
          };
        }
        imgIdx += 1;
        const num = Number((source.refName || "").match(/\d+/)?.[0]) || imgIdx;
        const filename = source.exportFilename || `image${num}.png`;
        return {
          kind: "image",
          asset: source.asset,
          annotation: source.annotation || null,
          filename,
          refTag: source.refName || `@image${num}`,
          instruction: source.note || source.annotation?.rawInstruction || "Use image reference as instructed.",
        };
      });
    } else {
      const compiledImages = getCompiledReferences().map((reference, index) => ({
        kind: "image",
        asset: reference.asset,
        annotation: reference.annotation,
        filename: `image${index + 1}.png`,
        refTag: `@image${index + 1}`,
        instruction: reference.annotation.rawInstruction,
      }));
      const compiledVideos = getCompiledVideoReferences().map((reference, index) => ({
        kind: "video",
        asset: reference.asset,
        annotation: null,
        filename: `video${index + 1}.${videoExtension(reference.asset)}`,
        refTag: `@video${index + 1}`,
        instruction: reference.instruction,
      }));
      sources = [...compiledImages, ...compiledVideos];
    }
    let prompt = String(
      provided?.prompt
      || state.aiDraft?.finalPrompt
      || els.objectiveInput.value.trim()
      || buildPromptText()
    ).trim();
    for (const entry of sources) {
      const m = String(entry.filename || "").match(/^(image|video)(\d+)\.[a-z0-9]+$/i);
      if (!m) continue;
      const [, kind, num] = m;
      const handle = `@${kind.toLowerCase()}${num}`;
      if (!new RegExp(`${handle}\\b`, "i").test(prompt)) {
        prompt = prompt.replace(
          new RegExp(`(^|[^@\\w])${kind}\\s*${num}\\b`, "gi"),
          (_, prefix) => `${prefix}${handle}`,
        );
      }
    }
    const uncited = sources.filter((entry) => !referenceIsCited(entry.filename, entry.refTag, prompt));
    if (uncited.length) {
      const refLines = uncited.map((entry) => `- ${entry.refTag || entry.filename} (${entry.filename}): ${entry.instruction}`);
      prompt = [prompt, "References:", ...refLines].filter(Boolean).join("\n");
    }
    return { sources, prompt, draft: provided?.draft ?? state.aiDraft, hasProvider: Boolean(exportSourceProvider) };
  }

  async function buildExportFiles(context = null) {
    const ctx = context || resolveExportContext();
    const manifest = {
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      scope: state.activeScope ? { mode: "active-region", ...clone(state.activeScope) } : { mode: "all" },
      objective: els.objectiveInput.value.trim(),
      draftingInstructions: els.formatInput.value.trim(),
      promptFile: "prompt.md",
      draft: ctx.draft
        ? {
            source: ctx.draft.source,
            provider: ctx.draft.provider || null,
            model: ctx.draft.model,
            generatedAt: ctx.draft.generatedAt,
            responseId: ctx.draft.responseId,
            summary: ctx.draft.summary,
            usage: ctx.draft.usage,
            edited: Boolean(ctx.draft.edited),
            stale: ctx.hasProvider ? false : Boolean(ctx.draft.stale),
          }
        : null,
      references: ctx.sources.map((entry) => entry.kind === "video" ? ({
        type: "whole-video",
        filename: entry.filename,
        refTag: entry.refTag,
        sourceAssetName: entry.asset.name,
        sourceReferenceNumber: entry.asset.referenceNumber,
        durationSeconds: entry.asset.duration,
        sourceUrl: entry.asset.sourceUrl || null,
        sourceTitle: entry.asset.sourceTitle || entry.asset.name,
        extractor: entry.asset.sourceExtractor || null,
        retrievedAt: entry.asset.retrievedAt || null,
        instruction: entry.instruction,
        description: entry.asset.videoDescription,
        use: entry.asset.videoUse,
        avoid: entry.asset.videoAvoid,
        observations: entry.asset.videoObservations || [],
      }) : ({
        type: entry.annotation ? "image-crop" : "image-full",
        filename: entry.filename,
        refTag: entry.refTag,
        sourceAssetName: entry.asset.name,
        sourceReferenceNumber: entry.asset.referenceNumber,
        sourceVideoId: entry.asset.sourceVideoId || null,
        sourceTimestampMs: entry.asset.sourceTimestampMs ?? null,
        derivedFromAssetId: entry.asset.derivedFromAssetId || null,
        derivedMapType: entry.asset.derivedMapType || null,
        mapSource: entry.asset.mapSource || null,
        annotationId: entry.annotation?.id || null,
        label: entry.annotation?.label || entry.asset.name,
        instruction: entry.instruction,
        description: entry.annotation?.description || "",
        use: entry.annotation?.use || "",
        avoid: entry.annotation?.avoid || "",
        observations: entry.annotation?.aiObservations || [],
      })),
    };
    const files = [
      { name: "prompt.md", data: ctx.prompt || buildPromptText() },
      { name: "manifest.json", data: `${JSON.stringify(manifest, null, 2)}\n` },
    ];
    for (const entry of ctx.sources) {
      if (entry.kind === "video") {
        files.push({ name: entry.filename, data: await mediaSourceToBytes(entry.asset.src) });
      } else {
        const region = entry.annotation || { x: 0, y: 0, width: 1, height: 1 };
        const crop = await cropAnnotation(entry.asset, region);
        files.push({ name: entry.filename, data: dataUrlToBytes(crop) });
      }
    }
    return files;
  }

  function validateExportFiles(files, context = null) {
    const ctx = context || resolveExportContext();
    const sources = ctx.sources;
    if (!sources.length) throw new Error(state.activeScope ? "The active region has no references." : "No references to export. Drag references into the prompt bar or chat, then Get prompt before exporting.");
    const expected = sources.map((entry) => entry.filename);
    const expectedSet = new Set(expected);
    const expectedStems = new Set(expected.map((name) => name.replace(/\.[^.]+$/, "").toLowerCase()));
    if (expectedSet.size !== expected.length) throw new Error("Reference filenames are not unique. Reopen the project and try again.");
    const names = files.map((file) => file.name);
    if (new Set(names).size !== names.length) throw new Error("Export package contains duplicate filenames.");
    const required = ["prompt.md", "manifest.json", ...expected];
    const missingFiles = required.filter((name) => !names.includes(name));
    const extraFiles = names.filter((name) => !required.includes(name));
    if (missingFiles.length || extraFiles.length) {
      throw new Error(`Export file set is invalid${missingFiles.length ? `; missing ${missingFiles.join(", ")}` : ""}${extraFiles.length ? `; unexpected ${extraFiles.join(", ")}` : ""}.`);
    }
    const prompt = String(files.find((file) => file.name === "prompt.md")?.data || "");
    const missingRefs = sources.filter((entry) => !referenceIsCited(entry.filename, entry.refTag, prompt));
    if (missingRefs.length) {
      const labels = missingRefs.map((entry) => entry.refTag || entry.filename).join(", ");
      throw new Error(`Prompt does not cite ${labels}. Click Get prompt first or cite them in the prompt before exporting.`);
    }
    const compactNames = prompt.match(/\b(?:R\d{2,}[A-Z]+\.png|V\d{2,}\.(?:mp4|webm|mov|mkv))\b/g) || [];
    const unknownCompact = compactNames.filter((filename) => !expectedSet.has(filename));
    const handleMatches = [...prompt.matchAll(/@\s*(image|video)\s*(\d+)\b/gi)].map((m) => ({
      tag: m[0].replace(/\s+/g, ""),
      stem: `${m[1].toLowerCase()}${m[2]}`,
    }));
    const unknownHandles = handleMatches.filter((h) => !expectedStems.has(h.stem)).map((h) => h.tag);
    const unknownInPrompt = [...new Set([...unknownCompact, ...unknownHandles])];
    if (unknownInPrompt.length) throw new Error(`Prompt cites unknown reference${unknownInPrompt.length === 1 ? "" : "s"}: ${unknownInPrompt.join(", ")}.`);
    const manifestText = String(files.find((file) => file.name === "manifest.json")?.data || "");
    let manifest;
    try {
      manifest = JSON.parse(manifestText);
    } catch {
      throw new Error("Export manifest is not valid JSON.");
    }
    const manifestNames = (manifest.references || []).map((reference) => reference.filename);
    if (manifestNames.length !== expected.length || expected.some((filename) => !manifestNames.includes(filename))) {
      throw new Error("Export manifest does not match the current reference set.");
    }
    return { referenceCount: sources.length, prompt };
  }

  function exportDataToBase64(data) {
    const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
    let binary = "";
    const chunkSize = 0x8000;
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
    }
    return btoa(binary);
  }

  async function copyTextToClipboard(text) {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.append(textarea);
    textarea.select();
    document.execCommand("copy");
    textarea.remove();
  }

  async function exportPackage() {
    if (!state.currentProject) {
      setStatus("Open or create a project before exporting");
      setActivePanelTab("projects");
      if (els.shell.classList.contains("panel-collapsed")) togglePanel(false);
      return;
    }
    if (!state.assets.length) {
      setStatus("Add and annotate an image before exporting");
      window.dispatchEvent(new CustomEvent("aicanvas:notice", { detail: { title: "Nothing to export", tone: "error", body: "Add and annotate an image or video first." } }));
      return;
    }
    const ctx = resolveExportContext();
    if (!ctx.hasProvider && state.aiDraft?.stale) {
      setStatus(state.aiDraft.staleReason || "Prompt is out of date. Regenerate before exporting.");
      renderPromptState();
      setActivePanelTab("prompt");
      return;
    }
    els.exportButton.disabled = true;
    setStatus("Preparing export…");
    try {
      if (state.currentProject) {
        if (!(await saveCurrentProject({ quiet: true, refresh: false }))) throw new Error("Project save failed before export.");
        const files = await buildExportFiles(ctx);
        validateExportFiles(files, ctx);
        const response = await fetch(`/api/projects/${encodeURIComponent(state.currentProject.id)}/export`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            files: files.map((file) => ({ name: file.name, base64: exportDataToBase64(file.data) })),
            openFolder: state.exportPreferences.openFolder,
          }),
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || "Project export failed");
        if (state.exportPreferences.copyPrompt) {
          const promptFile = files.find((file) => file.name === "prompt.md");
          if (promptFile) await copyTextToClipboard(String(promptFile.data));
        }
        const actions = [
          state.exportPreferences.copyPrompt ? "prompt copied" : "",
          result.folderOpened ? "folder opened" : "",
          state.exportPreferences.openFolder && !result.folderOpened ? "folder could not be opened" : "",
        ].filter(Boolean);
        setStatus(`${files.length} files saved in ${result.folder}${actions.length ? ` · ${actions.join(" · ")}` : ""}`);
        window.dispatchEvent(new CustomEvent("aicanvas:notice", {
          detail: { title: `Exported ${files.length} files`, tone: "success", body: `${result.folder}${actions.length ? ` · ${actions.join(" · ")}` : ""}` },
        }));
      }
    } catch (error) {
      if (error?.name === "AbortError") setStatus("Export cancelled");
      else {
        console.error(error);
        setStatus(error.message || "Export failed");
        window.dispatchEvent(new CustomEvent("aicanvas:notice", {
          detail: { title: "Export failed", tone: "error", body: error.message || "Could not export reference package." },
        }));
      }
    } finally {
      els.exportButton.disabled = false;
    }
  }

  function setActivePanelTab(tab, force = false) {
    if (tab === "selection") return;
    if (tab === "prompt") {
      if (!force) return;
      tab = "chat";
    }
    document.querySelectorAll(".panel-tab").forEach((button) => {
      button.classList.toggle("active", button.dataset.tab === tab);
    });
    const chatTab = document.querySelector("#chatTab");
    const skillsTab = document.querySelector("#skillsTab");
    if (chatTab) chatTab.hidden = tab !== "chat";
    if (skillsTab) skillsTab.hidden = tab !== "skills";
    els.projectsTab.hidden = tab !== "projects";
    els.promptTab.hidden = true;
    els.selectionTab.hidden = true;
    if (tab === "chat") window.dispatchEvent(new Event("aicanvas:chat-open"));
    if (tab === "skills") window.dispatchEvent(new Event("aicanvas:skills-open"));
  }

  function togglePanel(collapsed) {
    els.shell.classList.toggle("panel-collapsed", collapsed);
    els.expandPanelButton.hidden = !collapsed;
  }

  function toggleToolbar(collapsed) {
    els.shell.classList.toggle("toolbar-collapsed", collapsed);
    els.collapseToolbarButton.setAttribute("aria-label", collapsed ? "Expand tools" : "Collapse tools");
    els.collapseToolbarButton.title = collapsed ? "Expand tools" : "Collapse tools";
  }

  function fitAll() {
    if (!state.assets.length) {
      state.scale = 1;
      state.panX = 80;
      state.panY = 70;
      renderTransform();
      scheduleSave();
      return;
    }
    const bounds = state.assets.reduce(
      (acc, asset) => ({
        left: Math.min(acc.left, asset.x),
        top: Math.min(acc.top, asset.y),
        right: Math.max(acc.right, asset.x + asset.width),
        bottom: Math.max(acc.bottom, asset.y + asset.height),
      }),
      { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity },
    );
    const frame = stageFrame();
    const padding = 36;
    const width = Math.max(1, bounds.right - bounds.left);
    const height = Math.max(1, bounds.bottom - bounds.top);
    state.scale = clamp(Math.min((frame.width - padding * 2) / width, (frame.height - padding * 2) / height), 0.1, 2.5);
    state.panX = frame.offsetX + (frame.width - width * state.scale) / 2 - bounds.left * state.scale;
    state.panY = frame.offsetY + (frame.height - height * state.scale) / 2 - bounds.top * state.scale;
    renderTransform();
    scheduleSave();
  }

  function fitToAssets(assets) {
    if (!assets.length) return;
    const bounds = assets.reduce((acc, asset) => ({ left: Math.min(acc.left, asset.x), top: Math.min(acc.top, asset.y),
      right: Math.max(acc.right, asset.x + asset.width), bottom: Math.max(acc.bottom, asset.y + asset.height) }),
    { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity });
    const frame = stageFrame();
    const width = Math.max(1, bounds.right - bounds.left);
    const height = Math.max(1, bounds.bottom - bounds.top);
    state.scale = clamp(Math.min((frame.width - 72) / width, (frame.height - 72) / height), 0.05, 2);
    state.panX = frame.offsetX + (frame.width - width * state.scale) / 2 - bounds.left * state.scale;
    state.panY = frame.offsetY + (frame.height - height * state.scale) / 2 - bounds.top * state.scale;
    renderTransform();
    scheduleSave();
  }

  function deleteSelected() {
    if (!state.selected) { setStatus("Select an image or annotation to delete"); return; }
    const assetCount = state.selected.type === "asset" ? 1 : state.selected.type === "assets" ? state.selected.assetIds.length : state.selected.type === "mixed" ? state.selectedAssetIds.length : 0;
    const annotationCount = state.selected.type === "annotation" ? 1 : state.selected.type === "annotations" ? state.selected.annotationIds.length : state.selected.type === "mixed" ? state.selectedAnnotationIds.length : 0;
    const description = [assetCount && `${assetCount} image${assetCount === 1 ? "" : "s"} or video${assetCount === 1 ? "" : "s"}`, annotationCount && `${annotationCount} annotation${annotationCount === 1 ? "" : "s"}`].filter(Boolean).join(" and ");
    const before = captureSnapshot();
    if (state.selected.type === "mixed") {
      const assetIds = new Set(state.selectedAssetIds);
      const annotationIds = new Set(state.selectedAnnotationIds);
      state.assets = state.assets.filter((asset) => !assetIds.has(asset.id));
      state.assets.forEach((asset) => { asset.annotations = asset.annotations.filter((annotation) => !annotationIds.has(annotation.id)); });
    } else if (state.selected.type === "assets") {
      const selectedIds = new Set(state.selected.assetIds);
      state.assets = state.assets.filter((asset) => !selectedIds.has(asset.id));
      selectedIds.forEach((assetId) => els.scene.querySelector(`[data-asset-id="${assetId}"]`)?.remove());
    } else if (state.selected.type === "annotations") {
      const selectedIds = new Set(state.selected.annotationIds);
      state.assets.forEach((asset) => {
        asset.annotations = asset.annotations.filter((annotation) => !selectedIds.has(annotation.id));
      });
    } else if (state.selected.type === "asset") {
      const index = state.assets.findIndex((asset) => asset.id === state.selected.assetId);
      if (index >= 0) {
        const [asset] = state.assets.splice(index, 1);
        els.scene.querySelector(`[data-asset-id="${asset.id}"]`)?.remove();
      }
    } else if (state.selected.type === "annotation") {
      const result = findAnnotation(state.selected.annotationId);
      if (result) {
        result.asset.annotations = result.asset.annotations.filter((item) => item.id !== result.annotation.id);
        els.scene.querySelector(`[data-annotation-id="${result.annotation.id}"]`)?.remove();
      }
    }
    state.groups = state.groups.map((group) => ({ ...group, assetIds: group.assetIds.filter((id) => Boolean(findAsset(id))) })).filter((group) => group.assetIds.length);
    selectItem(null);
    renderAll();
    pushHistory(before);
    persistProjectImmediately();
    setStatus(`${description} removed from canvas`);
    window.dispatchEvent(new CustomEvent("aicanvas:deleted", { detail: { description } }));
  }

  function duplicateSelected() {
    if (!state.selected) return;
    const before = captureSnapshot();
    if (state.selected.type === "mixed") {
      const sourceAssetIds = new Set(state.selectedAssetIds);
      const copies = getSelectedAssets().map((source) => {
        const copy = clone(source);
        copy.id = uid("asset");
        copy.referenceNumber = nextReferenceNumber();
        copy.name = `${source.name} copy`;
        copy.x += 24;
        copy.y += 24;
        copy.annotations = copy.annotations.map((annotation) => ({ ...annotation, id: uid("annotation") }));
        state.assets.push(copy);
        return copy;
      });
      const annotationCopies = getSelectedAnnotations().filter(({ asset }) => !sourceAssetIds.has(asset.id)).map(({ asset, annotation }) => {
        const copy = clone(annotation);
        copy.id = uid("annotation");
        copy.letter = annotationLetter(asset.annotations.length);
        copy.x = clamp(copy.x + 0.025, 0, 1 - copy.width);
        copy.y = clamp(copy.y + 0.025, 0, 1 - copy.height);
        asset.annotations.push(copy);
        return copy;
      });
      state.selectedAssetIds = copies.map((asset) => asset.id);
      state.selectedAnnotationIds = annotationCopies.map((annotation) => annotation.id);
      state.selected = { type: "mixed", assetIds: state.selectedAssetIds, annotationIds: state.selectedAnnotationIds };
    } else if (state.selected.type === "assets") {
      const copies = getSelectedAssets().map((source) => {
        const copy = clone(source);
        copy.id = uid("asset");
        copy.referenceNumber = nextReferenceNumber();
        copy.name = `${source.name} copy`;
        copy.x += 24;
        copy.y += 24;
        copy.annotations = copy.annotations.map((annotation) => ({ ...annotation, id: uid("annotation") }));
        state.assets.push(copy);
        return copy;
      });
      state.selected = { type: "assets", assetIds: copies.map((asset) => asset.id) };
      state.selectedAssetIds = [...state.selected.assetIds];
    } else if (state.selected.type === "annotations") {
      const copies = getSelectedAnnotations().map(({ asset, annotation }) => {
        const copy = clone(annotation);
        copy.id = uid("annotation");
        copy.letter = annotationLetter(asset.annotations.length);
        copy.x = clamp(copy.x + 0.025, 0, 1 - copy.width);
        copy.y = clamp(copy.y + 0.025, 0, 1 - copy.height);
        asset.annotations.push(copy);
        return copy;
      });
      state.selected = { type: "annotations", annotationIds: copies.map((annotation) => annotation.id) };
      state.selectedAnnotationIds = [...state.selected.annotationIds];
    } else if (state.selected.type === "asset") {
      const source = findAsset(state.selected.assetId);
      if (!source) return;
      const copy = clone(source);
      copy.id = uid("asset");
      copy.referenceNumber = nextReferenceNumber();
      copy.name = `${source.name} copy`;
      copy.x += 24;
      copy.y += 24;
      copy.annotations = copy.annotations.map((annotation) => ({ ...annotation, id: uid("annotation") }));
      state.assets.push(copy);
      state.selected = { type: "asset", assetId: copy.id };
    } else if (state.selected.type === "annotation") {
      const result = findAnnotation(state.selected.annotationId);
      if (!result) return;
      const copy = clone(result.annotation);
      copy.id = uid("annotation");
      copy.letter = annotationLetter(result.asset.annotations.length);
      copy.x = clamp(copy.x + 0.025, 0, 1 - copy.width);
      copy.y = clamp(copy.y + 0.025, 0, 1 - copy.height);
      result.asset.annotations.push(copy);
      state.selected = { type: "annotation", assetId: result.asset.id, annotationId: copy.id };
    }
    renderAll();
    pushHistory(before);
    setStatus("Duplicated");
  }

  function nudgeSelected(key, largeStep) {
    if (!state.selected) return false;
    const before = captureSnapshot();
    const direction = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    }[key];
    if (!direction) return false;
    const multiplier = largeStep ? 10 : 1;
    if (state.selected.type === "mixed") {
      const selectedAssets = new Set(state.selectedAssetIds);
      getSelectedAssets().forEach((asset) => {
        asset.x += direction[0] * multiplier;
        asset.y += direction[1] * multiplier;
      });
      getSelectedAnnotations().filter(({ asset }) => !selectedAssets.has(asset.id)).forEach(({ asset, annotation }) => {
        annotation.x = clamp(annotation.x + direction[0] * multiplier / asset.width, 0, 1 - annotation.width);
        annotation.y = clamp(annotation.y + direction[1] * multiplier / asset.height, 0, 1 - annotation.height);
      });
    } else if (state.selected.type === "assets") {
      getSelectedAssets().forEach((asset) => {
        asset.x += direction[0] * multiplier;
        asset.y += direction[1] * multiplier;
      });
    } else if (state.selected.type === "annotations") {
      getSelectedAnnotations().forEach(({ asset, annotation }) => {
        const dx = direction[0] * multiplier / asset.width;
        const dy = direction[1] * multiplier / asset.height;
        annotation.x = clamp(annotation.x + dx, 0, 1 - annotation.width);
        annotation.y = clamp(annotation.y + dy, 0, 1 - annotation.height);
      });
    } else if (state.selected.type === "asset") {
      const asset = findAsset(state.selected.assetId);
      if (!asset) return false;
      asset.x += direction[0] * multiplier;
      asset.y += direction[1] * multiplier;
    } else if (state.selected.type === "annotation") {
      const result = findAnnotation(state.selected.annotationId);
      if (!result) return false;
      const dx = direction[0] * multiplier / result.asset.width;
      const dy = direction[1] * multiplier / result.asset.height;
      result.annotation.x = clamp(result.annotation.x + dx, 0, 1 - result.annotation.width);
      result.annotation.y = clamp(result.annotation.y + dy, 0, 1 - result.annotation.height);
    }
    renderAll();
    pushHistory(before);
    setStatus(largeStep ? "Nudged 10 px" : "Nudged 1 px");
    return true;
  }

  function changeLayer(direction) {
    const assetId = state.selected?.type === "asset"
      ? state.selected.assetId
      : state.selected?.assetId;
    const index = state.assets.findIndex((asset) => asset.id === assetId);
    const nextIndex = clamp(index + direction, 0, state.assets.length - 1);
    if (index < 0 || nextIndex === index) return;
    const before = captureSnapshot();
    const [asset] = state.assets.splice(index, 1);
    state.assets.splice(nextIndex, 0, asset);
    renderAll();
    pushHistory(before);
    setStatus(direction > 0 ? "Brought forward" : "Sent backward");
  }

  els.workspace.addEventListener("wheel", (event) => {
    event.preventDefault();
    const rect = els.workspace.getBoundingClientRect();
    const mouseX = event.clientX - rect.left;
    const mouseY = event.clientY - rect.top;
    const worldX = (mouseX - state.panX) / state.scale;
    const worldY = (mouseY - state.panY) / state.scale;
    const nextScale = clamp(state.scale * Math.exp(-event.deltaY * 0.0014), 0.08, 6);
    state.panX = mouseX - worldX * nextScale;
    state.panY = mouseY - worldY * nextScale;
    state.scale = nextScale;
    renderTransform();
    scheduleSave();
  }, { passive: false });

  function annotationPoint(asset, clientX, clientY) {
    const point = screenToWorld(clientX, clientY);
    return {
      x: (point.x - asset.x) / asset.width,
      y: (point.y - asset.y) / asset.height,
    };
  }

  function resizeAsset(interaction, point, fromCenter) {
    const { asset, geometry, handle } = interaction;
    const ratio = geometry.width / geometry.height;
    const center = {
      x: geometry.x + geometry.width / 2,
      y: geometry.y + geometry.height / 2,
    };
    const opposite = {
      x: handle.includes("w") ? geometry.x + geometry.width : geometry.x,
      y: handle.includes("n") ? geometry.y + geometry.height : geometry.y,
    };
    const anchor = fromCenter ? center : opposite;
    const multiplier = fromCenter ? 2 : 1;
    const rawWidth = Math.abs(point.x - anchor.x) * multiplier;
    const rawHeight = Math.abs(point.y - anchor.y) * multiplier;
    let width = Math.max(rawWidth, rawHeight * ratio, 80);
    let height = width / ratio;
    if (height < 60) {
      height = 60;
      width = height * ratio;
    }
    if (fromCenter) {
      asset.x = center.x - width / 2;
      asset.y = center.y - height / 2;
    } else {
      asset.x = handle.includes("w") ? opposite.x - width : opposite.x;
      asset.y = handle.includes("n") ? opposite.y - height : opposite.y;
    }
    asset.width = width;
    asset.height = height;
  }

  function resizeAnnotation(interaction, point) {
    const { asset, annotation, geometry, handle } = interaction;
    const minWidth = Math.max(8 / asset.naturalWidth, 0.008);
    const minHeight = Math.max(8 / asset.naturalHeight, 0.008);
    let left = geometry.x;
    let top = geometry.y;
    let right = geometry.x + geometry.width;
    let bottom = geometry.y + geometry.height;
    if (handle.includes("w")) left = clamp(point.x, 0, right - minWidth);
    if (handle.includes("e")) right = clamp(point.x, left + minWidth, 1);
    if (handle.includes("n")) top = clamp(point.y, 0, bottom - minHeight);
    if (handle.includes("s")) bottom = clamp(point.y, top + minHeight, 1);
    Object.assign(annotation, {
      x: left,
      y: top,
      width: right - left,
      height: bottom - top,
    });
  }

  let lastVideoPointer = null;
  let lastVideoOpenAt = 0;
  els.workspace.addEventListener("pointerdown", (event) => {
    if (event.target.closest?.(".active-scope-canvas-badge, .empty-state, .selection-bar, .mode-hint")) return;
    if (event.button !== 0 || event.ctrlKey || event.metaKey || state.tool !== "select") return;
    const assetElement = event.target.closest?.(".asset");
    const asset = assetElement && findAsset(assetElement.dataset.assetId);
    const now = performance.now();
    const previous = lastVideoPointer;
    const sameSpot = previous && now - previous.at < 430
      && Math.hypot(event.clientX - previous.x, event.clientY - previous.y) < 10;
    const previousAsset = sameSpot && findAsset(previous.assetId);
    if (previousAsset?.type === "video" || previousAsset?.type === "image") {
      lastVideoPointer = null;
      lastVideoOpenAt = now;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (previousAsset.type === "video") openVideoFrameViewer(previousAsset);
      else if (previousAsset.modelSrc || previousAsset.modelFile) window.dispatchEvent(new CustomEvent("aicanvas:open-3d", { detail: { assetId: previousAsset.id } }));
      else openMapRadialMenu(previousAsset, event.clientX, event.clientY);
      return;
    }
    lastVideoPointer = ["video", "image"].includes(asset?.type) && !event.target.closest?.(".transform-handle, .annotation-badge")
      ? { assetId: asset.id, x: event.clientX, y: event.clientY, at: now }
      : null;
  }, { capture: true });

  els.workspace.addEventListener("pointerdown", (event) => {
    if (event.target.closest?.(".active-scope-canvas-badge, .empty-state, .selection-bar, .mode-hint")) return;
    if (event.button === 1 || state.isSpaceDown || state.tool === "hand") {
      state.interaction = {
        type: "pan",
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        panX: state.panX,
        panY: state.panY,
      };
      els.workspace.classList.add("is-panning");
      els.workspace.setPointerCapture(event.pointerId);
      return;
    }

    if (event.target.closest?.(".annotation-input-wrap")) return;
    const multiHandleEl = event.target.closest?.("[data-multi-handle]");
    if (multiHandleEl && state.selectedAssetIds.length > 1) {
      const selected = getSelectedAssets();
      if (selected.length > 1) {
        const left = Math.min(...selected.map((a) => a.x));
        const top = Math.min(...selected.map((a) => a.y));
        const right = Math.max(...selected.map((a) => a.x + a.width));
        const bottom = Math.max(...selected.map((a) => a.y + a.height));
        state.interaction = {
          type: "resize-assets",
          pointerId: event.pointerId,
          handle: multiHandleEl.dataset.multiHandle,
          box: { x: left, y: top, width: Math.max(20, right - left), height: Math.max(20, bottom - top) },
          assets: selected.map((a) => ({ asset: a, x: a.x, y: a.y, width: a.width, height: a.height })),
          before: captureSnapshot(),
        };
        els.workspace.setPointerCapture(event.pointerId);
        return;
      }
    }
    const handleElement = event.target.closest?.(".transform-handle");
    const annotationElement = event.target.closest?.(".annotation");
    const assetElement = event.target.closest?.(".asset");

    if (state.tool === "region") {
      if (!assetElement) {
        state.interaction = { type: "region-seek", pointerId: event.pointerId, start: screenToWorld(event.clientX, event.clientY), before: captureSnapshot() };
        els.workspace.setPointerCapture(event.pointerId);
        return;
      }
      const asset = findAsset(assetElement.dataset.assetId);
      const before = captureSnapshot();
      if (asset.type === "video") {
        selectItem({ type: "asset", assetId: asset.id });
        openVideoInstructionInput(asset, { before });
        setActivePanelTab("selection");
        return;
      }
      const start = screenToWorld(event.clientX, event.clientY);
      const annotation = createAnnotation(asset, start, start);
      asset.annotations.push(annotation);
      renderAnnotation(asset, annotation);
      state.interaction = { type: "region", pointerId: event.pointerId, asset, annotation, start, before };
      els.workspace.setPointerCapture(event.pointerId);
      return;
    }

    if (handleElement && annotationElement) {
      const result = findAnnotation(annotationElement.dataset.annotationId);
      if (!result) return;
      selectItem({ type: "annotation", assetId: result.asset.id, annotationId: result.annotation.id });
      state.interaction = {
        type: "resize-annotation",
        pointerId: event.pointerId,
        ...result,
        handle: handleElement.dataset.handle,
        geometry: clone({
          x: result.annotation.x,
          y: result.annotation.y,
          width: result.annotation.width,
          height: result.annotation.height,
        }),
        before: captureSnapshot(),
      };
      els.workspace.setPointerCapture(event.pointerId);
      return;
    }

    if (handleElement && assetElement) {
      const asset = findAsset(assetElement.dataset.assetId);
      selectItem({ type: "asset", assetId: asset.id });
      state.interaction = {
        type: "resize-asset",
        pointerId: event.pointerId,
        asset,
        handle: handleElement.dataset.handle,
        geometry: clone({ x: asset.x, y: asset.y, width: asset.width, height: asset.height }),
        before: captureSnapshot(),
      };
      els.workspace.setPointerCapture(event.pointerId);
      return;
    }

    if (annotationElement) {
      const result = findAnnotation(annotationElement.dataset.annotationId);
      if (!result) return;
      const clickedBadge = Boolean(event.target.closest?.(".annotation-badge"));
      const additive = event.shiftKey || event.ctrlKey || event.metaKey;
      const inSelectedMultiAssets = state.selectedAssetIds.length > 1 && state.selectedAssetIds.includes(result.asset.id);
      const addingAssetToSelection = additive && state.selectedAssetIds.length > 0 && state.selectedAnnotationIds.length === 0;
      const alreadySelected = state.selectedAnnotationIds.includes(result.annotation.id);
      // By default, clicking anywhere on the image selects the image; click the annotation title pill (or an already-selected box) to select/drag the annotation.
      const passThroughToAsset = !clickedBadge && (
        !alreadySelected
        || isFullImageAnnotation(result.annotation)
        || inSelectedMultiAssets
        || addingAssetToSelection
      );
      if (!passThroughToAsset) {
        if (additive) {
          const nextIds = new Set(state.selectedAnnotationIds);
          if (nextIds.has(result.annotation.id)) nextIds.delete(result.annotation.id);
          else nextIds.add(result.annotation.id);
          const annotationIds = [...nextIds];
          selectIds(state.selectedAssetIds, annotationIds);
          setActivePanelTab("selection");
          return;
        }
        if (state.selectedAnnotationIds.length > 1 && state.selectedAnnotationIds.includes(result.annotation.id)) {
          state.interaction = {
            type: "move-annotations",
            pointerId: event.pointerId,
            startPoint: screenToWorld(event.clientX, event.clientY),
            annotations: getSelectedAnnotations().map((entry) => ({
              ...entry,
              x: entry.annotation.x,
              y: entry.annotation.y,
            })),
            before: captureSnapshot(),
          };
          setActivePanelTab("selection");
          els.workspace.setPointerCapture(event.pointerId);
          return;
        }
        selectItem({ type: "annotation", assetId: result.asset.id, annotationId: result.annotation.id });
        const point = annotationPoint(result.asset, event.clientX, event.clientY);
        state.interaction = {
          type: "move-annotation",
          pointerId: event.pointerId,
          ...result,
          startPoint: point,
          geometry: clone({ x: result.annotation.x, y: result.annotation.y }),
          before: captureSnapshot(),
        };
        setActivePanelTab("selection");
        els.workspace.setPointerCapture(event.pointerId);
        return;
      }
    }

    if (assetElement) {
      const asset = findAsset(assetElement.dataset.assetId);
      const additive = event.shiftKey || event.ctrlKey || event.metaKey;
      if (additive) {
        const nextIds = new Set(state.selectedAssetIds);
        if (nextIds.has(asset.id)) nextIds.delete(asset.id);
        else nextIds.add(asset.id);
        const assetIds = [...nextIds];
        selectIds(assetIds, state.selectedAnnotationIds);
        return;
      }
      const point = screenToWorld(event.clientX, event.clientY);
      if (state.selectedAssetIds.length > 1 && state.selectedAssetIds.includes(asset.id)) {
        state.interaction = {
          type: "move-assets",
          pointerId: event.pointerId,
          startPoint: point,
          startClientX: event.clientX,
          startClientY: event.clientY,
          assets: getSelectedAssets().map((selectedAsset) => ({
            asset: selectedAsset,
            x: selectedAsset.x,
            y: selectedAsset.y,
          })),
          before: captureSnapshot(),
        };
        els.workspace.setPointerCapture(event.pointerId);
        return;
      }
      state.interaction = {
        type: "move-asset",
        pointerId: event.pointerId,
        asset,
        startX: asset.x,
        startY: asset.y,
        startClientX: event.clientX,
        startClientY: event.clientY,
        offsetX: point.x - asset.x,
        offsetY: point.y - asset.y,
        before: captureSnapshot(),
      };
      els.workspace.setPointerCapture(event.pointerId);
      return;
    }

    if (state.selectedAssetIds.length > 1 && state.tool !== "region" && !(event.shiftKey || event.ctrlKey || event.metaKey)) {
      const selected = getSelectedAssets();
      if (selected.length > 1) {
        const point = screenToWorld(event.clientX, event.clientY);
        const left = Math.min(...selected.map((a) => a.x));
        const top = Math.min(...selected.map((a) => a.y));
        const right = Math.max(...selected.map((a) => a.x + a.width));
        const bottom = Math.max(...selected.map((a) => a.y + a.height));
        const insideBackdrop = Boolean(event.target.closest?.(".multi-selection-backdrop"))
          || (point.x >= left && point.x <= right && point.y >= top && point.y <= bottom);
        if (insideBackdrop) {
          state.interaction = {
            type: "move-assets",
            pointerId: event.pointerId,
            fromFrameBackdrop: true,
            startPoint: point,
            startClientX: event.clientX,
            startClientY: event.clientY,
            assets: selected.map((selectedAsset) => ({
              asset: selectedAsset,
              x: selectedAsset.x,
              y: selectedAsset.y,
            })),
            before: captureSnapshot(),
          };
          els.workspace.setPointerCapture(event.pointerId);
          return;
        }
      }
    }

    const workspaceRect = els.workspace.getBoundingClientRect();
    const start = screenToWorld(event.clientX, event.clientY);
    const marquee = document.createElement("div");
    marquee.className = "selection-marquee";
    marquee.style.left = `${event.clientX - workspaceRect.left}px`;
    marquee.style.top = `${event.clientY - workspaceRect.top}px`;
    marquee.style.width = "0px";
    marquee.style.height = "0px";
    els.workspace.append(marquee);
    const additive = Boolean(event.shiftKey || event.ctrlKey || event.metaKey);
    const startingIds = additive ? [...state.selectedAssetIds] : [];
    const startingAnnotationIds = additive ? [...state.selectedAnnotationIds] : [];
    if (!startingIds.length && !startingAnnotationIds.length) selectItem(null);
    state.interaction = {
      type: "marquee",
      pointerId: event.pointerId,
      additive,
      start,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startingIds,
      startingAnnotationIds,
      marquee,
    };
    els.workspace.setPointerCapture(event.pointerId);
  });

  // Drag-to-reference: the shared controller (studio.js) arms the prompt bar / chat, draws the ghost and hit-tests.
  const refDrag = () => window.AICanvasRefDrag || null;
  const isRefAsset = (asset) => asset.type === "image" || asset.type === "video";
  function interactionRefAssets(interaction) {
    const list = interaction.type === "move-assets" ? interaction.assets.map((entry) => entry.asset) : [interaction.asset];
    return list.filter(isRefAsset);
  }
  // Called from pointermove with the pointer; returns true while the pointer is over a drop target
  // (the dragged items then stay at their origin instead of following the pointer).
  function trackRefDrag(interaction, event) {
    const ctl = refDrag();
    if (!ctl) return false;
    const refs = interactionRefAssets(interaction);
    if (!refs.length) return false;
    if (!interaction.refDragging) {
      interaction.refDragging = true;
      ctl.begin({ assetIds: refs.map((asset) => asset.id), count: refs.length });
    }
    if (ctl.isCancelled()) { interaction.refCancelled = true; interaction.refDropTarget = null; return "cancelled"; }
    interaction.refDropTarget = ctl.move(event.clientX, event.clientY);
    return Boolean(interaction.refDropTarget);
  }
  function snapInteractionHome(interaction) {
    const entries = interaction.type === "move-assets"
      ? interaction.assets
      : [{ asset: interaction.asset, x: interaction.startX, y: interaction.startY }];
    entries.forEach((entry) => {
      entry.asset.x = entry.x;
      entry.asset.y = entry.y;
      renderAsset(entry.asset);
      entry.asset.annotations.forEach((annotation) => renderAnnotation(entry.asset, annotation));
    });
    renderGroupFrames();
    if (interaction.type === "move-assets") renderMultiSelectionFrame();
  }

  els.workspace.addEventListener("pointermove", (event) => {
    const interaction = state.interaction;
    if (!interaction || interaction.pointerId !== event.pointerId) return;
    if (interaction.type === "pan") {
      state.panX = interaction.panX + event.clientX - interaction.startX;
      state.panY = interaction.panY + event.clientY - interaction.startY;
      renderTransform();
      return;
    }
    if (interaction.type === "move-asset") {
      if (Math.hypot(event.clientX - interaction.startClientX, event.clientY - interaction.startClientY) < 5) return;
      interaction.moved = true;
      const refState = trackRefDrag(interaction, event);
      if (refState) { snapInteractionHome(interaction); return; }
      const point = screenToWorld(event.clientX, event.clientY);
      let dx = point.x - interaction.offsetX - interaction.startX;
      let dy = point.y - interaction.offsetY - interaction.startY;
      ({ dx, dy } = constrainAndSnap([{ asset: interaction.asset, x: interaction.startX, y: interaction.startY }], dx, dy, event));
      interaction.asset.x = interaction.startX + dx;
      interaction.asset.y = interaction.startY + dy;
      renderAsset(interaction.asset);
      interaction.asset.annotations.forEach((annotation) => renderAnnotation(interaction.asset, annotation));
      renderGroupFrames();
      return;
    }
    if (interaction.type === "move-assets") {
      if (Math.hypot(event.clientX - interaction.startClientX, event.clientY - interaction.startClientY) < 5) return;
      interaction.moved = true;
      const refState = trackRefDrag(interaction, event);
      if (refState) { snapInteractionHome(interaction); return; }
      const point = screenToWorld(event.clientX, event.clientY);
      const snapped = constrainAndSnap(interaction.assets, point.x - interaction.startPoint.x, point.y - interaction.startPoint.y, event);
      const { dx, dy } = snapped;
      interaction.assets.forEach((entry) => {
        entry.asset.x = entry.x + dx;
        entry.asset.y = entry.y + dy;
        renderAsset(entry.asset);
        entry.asset.annotations.forEach((annotation) => renderAnnotation(entry.asset, annotation));
      });
      renderGroupFrames();
      renderMultiSelectionFrame();
      return;
    }
    if (interaction.type === "marquee") {
      const current = screenToWorld(event.clientX, event.clientY);
      const left = Math.min(interaction.start.x, current.x);
      const top = Math.min(interaction.start.y, current.y);
      const right = Math.max(interaction.start.x, current.x);
      const bottom = Math.max(interaction.start.y, current.y);
      const workspaceRect = els.workspace.getBoundingClientRect();
      interaction.marquee.style.left = `${Math.min(interaction.startClientX, event.clientX) - workspaceRect.left}px`;
      interaction.marquee.style.top = `${Math.min(interaction.startClientY, event.clientY) - workspaceRect.top}px`;
      interaction.marquee.style.width = `${Math.abs(event.clientX - interaction.startClientX)}px`;
      interaction.marquee.style.height = `${Math.abs(event.clientY - interaction.startClientY)}px`;
      const hitIds = state.assets
        .filter((asset) => asset.x < right && asset.x + asset.width > left && asset.y < bottom && asset.y + asset.height > top)
        .map((asset) => asset.id);
      const assetIds = [...new Set([...interaction.startingIds, ...hitIds])];
      selectIds(assetIds, interaction.startingAnnotationIds);
      return;
    }
    if (interaction.type === "resize-assets") {
      const point = screenToWorld(event.clientX, event.clientY);
      const { box, handle, assets } = interaction;
      const fromCenter = event.altKey;
      const anchorX = fromCenter ? box.x + box.width / 2 : (handle.includes("w") ? box.x + box.width : box.x);
      const anchorY = fromCenter ? box.y + box.height / 2 : (handle.includes("n") ? box.y + box.height : box.y);
      const mult = fromCenter ? 2 : 1;
      const rawW = Math.abs(point.x - anchorX) * mult;
      const rawH = Math.abs(point.y - anchorY) * mult;
      const minScale = Math.max(...assets.map((entry) => Math.max(60 / entry.width, 45 / entry.height)));
      const rawScale = Math.max(rawW / box.width, rawH / box.height);
      const scale = clamp(rawScale, minScale, 12);
      assets.forEach((entry) => {
        entry.asset.x = anchorX + (entry.x - anchorX) * scale;
        entry.asset.y = anchorY + (entry.y - anchorY) * scale;
        entry.asset.width = entry.width * scale;
        entry.asset.height = entry.height * scale;
        renderAsset(entry.asset);
        entry.asset.annotations.forEach((annotation) => renderAnnotation(entry.asset, annotation));
      });
      renderGroupFrames();
      renderMultiSelectionFrame();
      return;
    }
    if (interaction.type === "resize-asset") {
      resizeAsset(interaction, screenToWorld(event.clientX, event.clientY), event.altKey);
      renderAsset(interaction.asset);
      interaction.asset.annotations.forEach((annotation) => renderAnnotation(interaction.asset, annotation));
      renderGroupFrames();
      return;
    }
    if (interaction.type === "move-annotation") {
      const point = annotationPoint(interaction.asset, event.clientX, event.clientY);
      interaction.annotation.x = clamp(
        interaction.geometry.x + point.x - interaction.startPoint.x,
        0,
        1 - interaction.annotation.width,
      );
      interaction.annotation.y = clamp(
        interaction.geometry.y + point.y - interaction.startPoint.y,
        0,
        1 - interaction.annotation.height,
      );
      renderAnnotation(interaction.asset, interaction.annotation);
      return;
    }
    if (interaction.type === "move-annotations") {
      const point = screenToWorld(event.clientX, event.clientY);
      const dx = point.x - interaction.startPoint.x;
      const dy = point.y - interaction.startPoint.y;
      interaction.annotations.forEach((entry) => {
        entry.annotation.x = clamp(entry.x + dx / entry.asset.width, 0, 1 - entry.annotation.width);
        entry.annotation.y = clamp(entry.y + dy / entry.asset.height, 0, 1 - entry.annotation.height);
        renderAnnotation(entry.asset, entry.annotation);
      });
      return;
    }
    if (interaction.type === "resize-annotation") {
      resizeAnnotation(interaction, annotationPoint(interaction.asset, event.clientX, event.clientY));
      renderAnnotation(interaction.asset, interaction.annotation);
      return;
    }
    if (interaction.type === "region-seek") {
      const current = screenToWorld(event.clientX, event.clientY);
      const rect = { left: Math.min(interaction.start.x, current.x), top: Math.min(interaction.start.y, current.y),
        right: Math.max(interaction.start.x, current.x), bottom: Math.max(interaction.start.y, current.y) };
      let best = null, bestArea = 0;
      state.assets.filter((asset) => asset.type === "image").forEach((asset) => {
        const width = Math.min(rect.right, asset.x + asset.width) - Math.max(rect.left, asset.x);
        const height = Math.min(rect.bottom, asset.y + asset.height) - Math.max(rect.top, asset.y);
        if (width > 0 && height > 0 && width * height > bestArea) { best = asset; bestArea = width * height; }
      });
      if (best) {
        const annotation = createAnnotation(best, interaction.start, current);
        best.annotations.push(annotation);
        renderAnnotation(best, annotation);
        Object.assign(interaction, { type: "region", asset: best, annotation });
      }
      return;
    }
    if (interaction.type === "region") {
      const current = screenToWorld(event.clientX, event.clientY);
      const next = createAnnotation(interaction.asset, interaction.start, current);
      Object.assign(interaction.annotation, {
        x: next.x,
        y: next.y,
        width: next.width,
        height: next.height,
      });
      renderAnnotation(interaction.asset, interaction.annotation);
    }
  });

  // Alignment like design tools: edges and centres snap to nearby items, with guide lines.
  function constrainAndSnap(entries, dx, dy, event) {
    if (event.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
    clearSnapGuides();
    if (event.altKey || !entries.length) return { dx, dy };
    const moving = new Set(entries.map((entry) => entry.asset.id));
    const box = {
      left: Math.min(...entries.map((e) => e.x)) + dx, top: Math.min(...entries.map((e) => e.y)) + dy,
      right: Math.max(...entries.map((e) => e.x + e.asset.width)) + dx, bottom: Math.max(...entries.map((e) => e.y + e.asset.height)) + dy,
    };
    const threshold = 7 / state.scale;
    const xs = [box.left, (box.left + box.right) / 2, box.right];
    const ys = [box.top, (box.top + box.bottom) / 2, box.bottom];
    let bestX = null, bestY = null;
    for (const other of state.assets) {
      if (moving.has(other.id)) continue;
      const ox = [other.x, other.x + other.width / 2, other.x + other.width];
      const oy = [other.y, other.y + other.height / 2, other.y + other.height];
      for (const a of xs) for (const b of ox) { const d = b - a; if (Math.abs(d) <= threshold && (!bestX || Math.abs(d) < Math.abs(bestX.d))) bestX = { d, at: b, other }; }
      for (const a of ys) for (const b of oy) { const d = b - a; if (Math.abs(d) <= threshold && (!bestY || Math.abs(d) < Math.abs(bestY.d))) bestY = { d, at: b, other }; }
    }
    if (bestX && !(event.shiftKey && dx === 0)) dx += bestX.d;
    if (bestY && !(event.shiftKey && dy === 0)) dy += bestY.d;
    const top = box.top + (bestY?.d || 0), bottom = box.bottom + (bestY?.d || 0);
    const left = box.left + (bestX?.d || 0), right = box.right + (bestX?.d || 0);
    if (bestX) drawSnapGuide("v", bestX.at, Math.min(top, bestX.other.y) - 20 / state.scale, Math.max(bottom, bestX.other.y + bestX.other.height) + 20 / state.scale);
    if (bestY) drawSnapGuide("h", bestY.at, Math.min(left, bestY.other.x) - 20 / state.scale, Math.max(right, bestY.other.x + bestY.other.width) + 20 / state.scale);
    return { dx, dy };
  }
  function drawSnapGuide(direction, at, from, to) {
    const line = document.createElement("div");
    line.className = `snap-guide ${direction}`;
    line.style.cssText = direction === "v"
      ? `left:${at}px;top:${from}px;height:${to - from}px`
      : `top:${at}px;left:${from}px;width:${to - from}px`;
    els.scene.append(line);
  }
  function clearSnapGuides() { els.scene.querySelectorAll(".snap-guide").forEach((line) => line.remove()); }

  function finishPointerInteraction(event) {
    const interaction = state.interaction;
    if (!interaction || interaction.pointerId !== event.pointerId) return;
    clearSnapGuides();
    if (interaction.type === "region-seek") {
      state.interaction = null;
      setStatus("Drag across an image to mark part of it, or click an image to mark all of it");
      return;
    }
    state.interaction = null;
    els.workspace.classList.remove("is-panning");
    const wasCancelled = Boolean(interaction.refCancelled || event.type === "pointercancel" || (interaction.refDragging && refDrag()?.isCancelled()));
    const dropTarget = interaction.refDragging ? refDrag()?.end() : null;
    if (interaction.moved && wasCancelled) {
      snapInteractionHome(interaction); // Esc: back where it started, nothing is added
      return;
    }
    if (interaction.moved && dropTarget && (interaction.type === "move-asset" || interaction.type === "move-assets")) {
      snapInteractionHome(interaction);
      const assetIds = interactionRefAssets(interaction).map((asset) => asset.id);
      selectItem(null);
      if (assetIds.length) {
        window.dispatchEvent(new CustomEvent("aicanvas:add-ref", { detail: { assetIds, target: dropTarget.id } }));
      }
      return;
    }
    if (interaction.type === "marquee") {
      interaction.marquee.remove();
      const clickedEmpty = Math.hypot(event.clientX - interaction.startClientX, event.clientY - interaction.startClientY) < 5;
      if (clickedEmpty && !interaction.additive && state.activeScope) {
        clearActiveScope();
        return;
      }
      if (state.selectedAssetIds.length) setActivePanelTab("selection");
      setStatus(state.selectedAssetIds.length
        ? `${state.selectedAssetIds.length} image${state.selectedAssetIds.length === 1 ? "" : "s"} selected`
        : "Selection cleared");
    }
    if (interaction.type === "pan") scheduleSave();
    if (interaction.type === "move-asset" && !interaction.moved) {
      selectItem({ type: "asset", assetId: interaction.asset.id });
    }
    if ((interaction.type === "resize-asset" || interaction.type === "resize-assets" || interaction.moved)
      && ["move-asset", "move-assets", "resize-asset", "resize-assets"].includes(interaction.type)) {
      if (pushHistory(interaction.before)) {
        setStatus(interaction.type === "resize-asset"
          ? "Image resized"
          : interaction.type === "resize-assets"
            ? `${interaction.assets.length} items scaled`
            : interaction.type === "move-assets"
              ? `${interaction.assets.length} images moved`
              : "Image moved");
      }
      if (interaction.moved && interaction.type === "move-asset" && !state.selectedAssetIds.includes(interaction.asset.id)) {
        selectItem({ type: "asset", assetId: interaction.asset.id });
      }
      renderGroupFrames();
    }
    if (["move-annotation", "move-annotations", "resize-annotation"].includes(interaction.type)) {
      pushHistory(interaction.before);
      renderReferenceList();
      renderSelectionPanel();
      setStatus(interaction.type === "resize-annotation"
        ? "Region resized"
        : interaction.type === "move-annotations"
          ? `${interaction.annotations.length} regions moved`
          : "Region moved");
    }
    if (interaction.type === "region") {
      const { asset, annotation } = interaction;
      const pixelWidth = annotation.width * asset.width * state.scale;
      const pixelHeight = annotation.height * asset.height * state.scale;
      if (pixelWidth < 8 && pixelHeight < 8) {
        Object.assign(annotation, { x: 0, y: 0, width: 1, height: 1 });
        renderAnnotation(asset, annotation);
        setStatus("Whole image marked");
      } else if (pixelWidth < 8 || pixelHeight < 8) {
        asset.annotations = asset.annotations.filter((item) => item.id !== annotation.id);
        els.scene.querySelector(`[data-annotation-id="${annotation.id}"]`)?.remove();
        setStatus("Region was too thin");
        return;
      }
      state.annotationCounter += 1;
      selectItem({ type: "annotation", assetId: asset.id, annotationId: annotation.id });
      openAnnotationInput(asset, annotation, { before: interaction.before });
    }
  }

  els.workspace.addEventListener("pointerup", finishPointerInteraction);
  els.workspace.addEventListener("pointercancel", finishPointerInteraction);

  function openVideoFrameViewer(asset) {
    const proxyReady = ensureVideoScrubProxy(asset);
    const viewer = document.querySelector("#videoFrameViewer");
    const video = viewer.querySelector('[data-field="viewer-video"]');
    const videoStage = viewer.querySelector(".video-frame-viewer-stage");
    const time = viewer.querySelector('[data-field="viewer-time"]');
    const frameIndexEl = viewer.querySelector("#viewerFrameIndex");
    const fpsBadge = viewer.querySelector("#viewerFpsBadge");
    const play = viewer.querySelector('[data-action="viewer-play"]');
    const loopBtn = viewer.querySelector("#viewerLoopTrim");
    const exportFrameButton = viewer.querySelector('[data-action="viewer-export-frame"]');
    const exportFirstFrameButton = viewer.querySelector('[data-action="viewer-export-first-frame"]');
    const exportLastFrameButton = viewer.querySelector('[data-action="viewer-export-last-frame"]');
    const exportStatus = viewer.querySelector('[data-field="viewer-export-status"]');
    const exportButtons = [exportFirstFrameButton, exportFrameButton, exportLastFrameButton];

    const cropOverlay = viewer.querySelector("#viewerCropOverlay");
    const cropBox = viewer.querySelector("#viewerCropBox");
    const cropDimBadge = viewer.querySelector("#viewerCropDims");
    const trimRegion = viewer.querySelector("#viewerTrimRegion");
    const trimCurtainLeft = viewer.querySelector("#viewerTrimCurtainLeft");
    const trimCurtainRight = viewer.querySelector("#viewerTrimCurtainRight");
    const trimFill = viewer.querySelector("#viewerTrimFill");
    const trimStartHandle = viewer.querySelector('[data-trim-handle="start"]');
    const trimEndHandle = viewer.querySelector('[data-trim-handle="end"]');
    const trimInLabel = viewer.querySelector("#viewerTrimIn");
    const trimOutLabel = viewer.querySelector("#viewerTrimOut");
    const trimDurLabel = viewer.querySelector("#viewerTrimDuration");
    const cropAspectSelect = viewer.querySelector("#viewerCropAspect");
    const resSelect = viewer.querySelector("#viewerEditResolution");
    const customResWrap = viewer.querySelector("#viewerCustomResWrap");
    const customWInput = viewer.querySelector("#viewerCustomWidth");
    const customHInput = viewer.querySelector("#viewerCustomHeight");
    const fpsSelect = viewer.querySelector("#viewerEditFps");
    const customFpsInput = viewer.querySelector("#viewerCustomFps");
    const speedSelect = viewer.querySelector("#viewerEditSpeed");
    const rotateButton = viewer.querySelector("#viewerRotateButton");
    const muteCheckbox = viewer.querySelector("#viewerEditMute");
    const saveNewBtn = viewer.querySelector("#viewerSaveNewClip");
    const replaceBtn = viewer.querySelector("#viewerReplaceClip");
    const editStatus = viewer.querySelector("#viewerEditStatus");

    const timelineScaleLabel = viewer.querySelector("#viewerTimelineScale");
    const zoomSlider = viewer.querySelector("#viewerZoomSlider");
    const zoomInBtn = viewer.querySelector("#viewerZoomIn");
    const zoomOutBtn = viewer.querySelector("#viewerZoomOut");
    const zoomFitBtn = viewer.querySelector("#viewerZoomFit");
    const timelineViewport = viewer.querySelector("#viewerTimelineViewport");
    const timelineTrack = viewer.querySelector("#viewerTimelineTrack");
    const rulerCanvas = viewer.querySelector("#viewerRulerCanvas");
    const filmstripTrack = viewer.querySelector("#viewerFilmstripTrack");
    const playheadEl = viewer.querySelector("#viewerPlayhead");

    const session = (Number(viewer.dataset.session) || 0) + 1;
    viewer.dataset.assetId = asset.id;

    let zoomNorm = 0; // 0 = Fit whole clip, 1 = Frame-accurate zoom
    let frameRate = 30;
    let loopTrim = true;
    let zoomDecodeTimer = null;
    let timelineGeneration = 0;
    let seekFrame = null;
    let pendingSeek = null;
    let exportingFrame = false;
    let encodingVideo = false;
    let thumbnailSource = null;
    let thumbnailSourceUrl = "";
    let thumbnailWork = null;
    let queuedGeneration = 0;
    let trimStart = 0;
    let trimEnd = asset.duration || 0;
    let rotateDeg = 0;
    let cropDrag = null;
    let trimDrag = null;
    let scrubDrag = null;
    const crop = { enabled: false, x: 0.08, y: 0.08, width: 0.84, height: 0.84, aspect: null };
    const tileFrameCache = new Map(); // rounded time key -> dataUrl
    let currentTileSecStep = 1;

    const canvasVideo = els.scene.querySelector(`[data-asset-id="${asset.id}"] video`);
    const openingTime = Number(canvasVideo?.currentTime) || 0;
    viewer.dataset.session = String(session);
    const isCurrent = () => viewer.dataset.session === String(session) && !viewer.hidden;
    const getDuration = () => Math.max(0.1, Number(video.duration) || Number(asset.duration) || 1);

    const zoomRange = () => {
      const duration = getDuration();
      const vw = Math.max(320, timelineViewport?.clientWidth || 720);
      const minPxPerSec = vw / duration;
      const maxPxPerSec = Math.max(minPxPerSec * 14, frameRate * 54);
      const pxPerSec = minPxPerSec * Math.pow(maxPxPerSec / minPxPerSec, clamp(zoomNorm, 0, 1));
      const trackWidth = Math.max(vw, Math.round(duration * pxPerSec));
      return { duration, vw, minPxPerSec, maxPxPerSec, pxPerSec: trackWidth / duration, trackWidth };
    };

    const pickStep = (pxPerSec) => {
      const candidates = [1 / frameRate, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60];
      for (const s of candidates) {
        if (s * pxPerSec >= 68) return s;
      }
      return 60;
    };

    const formatRulerLabel = (sec, step) => {
      if (step < 1) {
        const mins = Math.floor(sec / 60);
        const rem = sec - mins * 60;
        const text = rem.toFixed(step < 0.09 ? 2 : 1).padStart(step < 0.09 ? 5 : 4, "0");
        return mins > 0 ? `${mins}:${text}` : `${text}s`;
      }
      return formatDuration(sec);
    };

    const drawRuler = () => {
      if (!rulerCanvas || !timelineViewport || !isCurrent()) return;
      const { duration, vw, pxPerSec, trackWidth } = zoomRange();
      const dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
      const h = 24;
      if (rulerCanvas.width !== Math.round(vw * dpr) || rulerCanvas.height !== Math.round(h * dpr)) {
        rulerCanvas.width = Math.round(vw * dpr);
        rulerCanvas.height = Math.round(h * dpr);
      }
      rulerCanvas.style.width = `${vw}px`;
      const scrollLeft = timelineViewport.scrollLeft;
      rulerCanvas.style.transform = `translateX(${scrollLeft}px)`;
      const ctx = rulerCanvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, vw, h);

      const startSec = Math.max(0, scrollLeft / pxPerSec);
      const endSec = Math.min(duration, (scrollLeft + vw) / pxPerSec);
      const majorStep = pickStep(pxPerSec);
      const minorDivs = majorStep >= 5 ? 5 : majorStep >= 1 ? 4 : 2;
      const minorStep = majorStep / minorDivs;

      ctx.strokeStyle = "rgba(255,255,255,0.12)";
      ctx.lineWidth = 1;
      const firstMinor = Math.floor(startSec / minorStep) * minorStep;
      for (let t = firstMinor; t <= endSec + minorStep; t += minorStep) {
        if (t < 0 || t > duration) continue;
        const x = Math.round(t * pxPerSec - scrollLeft) + 0.5;
        if (x < -2 || x > vw + 2) continue;
        ctx.beginPath();
        ctx.moveTo(x, h - 5);
        ctx.lineTo(x, h);
        ctx.stroke();
      }

      ctx.strokeStyle = "rgba(255,255,255,0.34)";
      ctx.fillStyle = "rgba(205,207,220,0.78)";
      ctx.font = '500 10px "JetBrains Mono", ui-monospace, monospace';
      ctx.textBaseline = "top";
      const firstMajor = Math.floor(startSec / majorStep) * majorStep;
      for (let t = firstMajor; t <= endSec + majorStep; t += majorStep) {
        if (t < 0 || t > duration + 0.0001) continue;
        const x = Math.round(t * pxPerSec - scrollLeft) + 0.5;
        if (x < -40 || x > vw + 40) continue;
        ctx.beginPath();
        ctx.moveTo(x, h - 10);
        ctx.lineTo(x, h);
        ctx.stroke();
        ctx.fillText(formatRulerLabel(t, majorStep), Math.max(2, x + 4), 4);
      }
      if (timelineScaleLabel) {
        const visibleSec = Math.min(duration, vw / pxPerSec);
        if (zoomNorm <= 0.02) {
          timelineScaleLabel.textContent = `Fit · ${duration.toFixed(1)}s`;
        } else if (pxPerSec >= frameRate * 36) {
          timelineScaleLabel.textContent = `Frame accurate · ${Math.round(frameRate)} fps · ${visibleSec.toFixed(2)}s view`;
        } else {
          timelineScaleLabel.textContent = `${visibleSec.toFixed(visibleSec < 5 ? 2 : 1)}s window · ${(trackWidth / vw).toFixed(1)}×`;
        }
      }
    };

    const syncPlayheadAndTrim = () => {
      const { duration, trackWidth } = zoomRange();
      const cur = clamp(Number(video.currentTime) || 0, 0, duration);
      const curPct = (cur / duration) * 100;
      if (playheadEl) playheadEl.style.left = `${(curPct / 100 * trackWidth).toFixed(2)}px`;
      if (!trimEnd || trimEnd > duration) trimEnd = duration;
      trimStart = clamp(trimStart, 0, Math.max(0, trimEnd - 0.1));
      const inPx = (trimStart / duration) * trackWidth;
      const outPx = (trimEnd / duration) * trackWidth;
      if (trimCurtainLeft) trimCurtainLeft.style.width = `${Math.max(0, inPx).toFixed(1)}px`;
      if (trimCurtainRight) trimCurtainRight.style.width = `${Math.max(0, trackWidth - outPx).toFixed(1)}px`;
      if (trimFill) {
        trimFill.style.left = `${inPx.toFixed(1)}px`;
        trimFill.style.width = `${Math.max(2, outPx - inPx).toFixed(1)}px`;
      }
      if (trimStartHandle) trimStartHandle.style.left = `${inPx.toFixed(1)}px`;
      if (trimEndHandle) trimEndHandle.style.left = `${outPx.toFixed(1)}px`;
      if (trimInLabel) trimInLabel.textContent = formatVideoTime(trimStart);
      if (trimOutLabel) trimOutLabel.textContent = formatVideoTime(trimEnd);
      if (trimDurLabel) trimDurLabel.textContent = `${Math.max(0.1, trimEnd - trimStart).toFixed(2)}s`;
    };

    const nearestCachedSrc = (targetTime, maxDelta) => {
      let bestSrc = "";
      let bestDist = maxDelta;
      for (const [t, src] of tileFrameCache.entries()) {
        const d = Math.abs(t - targetTime);
        if (d < bestDist) { bestDist = d; bestSrc = src; }
      }
      return bestSrc;
    };

    const layoutFilmstripTiles = (decodeMissing = false) => {
      if (!filmstripTrack || !timelineViewport || !isCurrent()) return;
      const { duration, vw, pxPerSec, trackWidth } = zoomRange();
      timelineTrack.style.width = `${trackWidth}px`;
      const tileWidth = 88;
      const totalTiles = Math.max(2, Math.ceil(trackWidth / tileWidth));
      const exactTileW = trackWidth / totalTiles;
      const scrollLeft = timelineViewport.scrollLeft;
      const firstIdx = Math.max(0, Math.floor(scrollLeft / exactTileW) - 2);
      const lastIdx = Math.min(totalTiles - 1, Math.ceil((scrollLeft + vw) / exactTileW) + 2);
      currentTileSecStep = duration / totalTiles;

      filmstripTrack.innerHTML = "";
      const missing = [];
      for (let idx = firstIdx; idx <= lastIdx; idx += 1) {
        const centerTime = clamp(((idx + 0.5) / totalTiles) * duration, 0, Math.max(0, duration - 0.01));
        const tile = document.createElement("div");
        tile.className = "viewer-filmstrip-tile";
        tile.style.left = `${(idx * exactTileW).toFixed(2)}px`;
        tile.style.width = `${Math.ceil(exactTileW) + 1}px`;
        const cached = nearestCachedSrc(centerTime, Math.max(0.08, currentTileSecStep * 1.4));
        if (cached) {
          const img = document.createElement("img");
          img.alt = "";
          img.src = cached;
          img.draggable = false;
          tile.append(img);
        } else {
          tile.classList.add("loading");
          missing.push({ tile, time: centerTime });
        }
        filmstripTrack.append(tile);
      }
      drawRuler();
      syncPlayheadAndTrim();

      if (decodeMissing && missing.length) {
        queuedGeneration = ++timelineGeneration;
        scheduleTileDecode(queuedGeneration, missing);
      }
    };

    const scheduleTileDecode = (generation, missingTiles) => {
      if (thumbnailWork) return;
      thumbnailWork = (async () => {
        try {
          const desiredUrl = asset.scrubProxySrc || asset.src;
          if (!thumbnailSource || thumbnailSourceUrl !== desiredUrl) {
            if (thumbnailSource) { thumbnailSource.removeAttribute("src"); thumbnailSource.load(); }
            thumbnailSource = null;
            const loaded = await loadVideoForFrames({ ...asset, src: desiredUrl });
            if (!isCurrent()) { loaded.removeAttribute("src"); loaded.load(); return; }
            thumbnailSource = loaded;
            thumbnailSourceUrl = desiredUrl;
          }
          const ordered = [...missingTiles].sort((a, b) => Math.abs(a.time - (video.currentTime || 0)) - Math.abs(b.time - (video.currentTime || 0)));
          for (const item of ordered) {
            if (!isCurrent() || generation !== timelineGeneration) break;
            const keyTime = Math.round(item.time * 1000) / 1000;
            let src = tileFrameCache.get(keyTime);
            if (!src) {
              await seekVideo(thumbnailSource, item.time);
              if (!isCurrent() || generation !== timelineGeneration) break;
              src = drawVideoIntoCanvas(thumbnailSource, 128).toDataURL("image/jpeg", 0.68);
              tileFrameCache.set(keyTime, src);
              while (tileFrameCache.size > 180) {
                tileFrameCache.delete(tileFrameCache.keys().next().value);
              }
            }
            if (item.tile.isConnected) {
              item.tile.classList.remove("loading");
              const img = document.createElement("img");
              img.alt = "";
              img.src = src;
              img.draggable = false;
              item.tile.replaceChildren(img);
            }
            await new Promise((r) => requestAnimationFrame(r));
          }
        } catch { /* overview + playhead scrub still operate smoothly */ }
      })().finally(() => {
        thumbnailWork = null;
        if (queuedGeneration > generation && isCurrent()) {
          layoutFilmstripTiles(true);
        }
      });
    };

    const queueDecodeVisible = () => {
      clearTimeout(zoomDecodeTimer);
      zoomDecodeTimer = setTimeout(() => layoutFilmstripTiles(true), 70);
    };

    const setZoom = (nextNorm, anchorViewportX = null) => {
      if (!timelineViewport) return;
      const before = zoomRange();
      const anchorX = anchorViewportX ?? (before.vw / 2);
      const anchorTime = (timelineViewport.scrollLeft + anchorX) / before.pxPerSec;
      zoomNorm = clamp(nextNorm, 0, 1);
      if (zoomSlider) zoomSlider.value = String(Math.round(zoomNorm * 1000));
      const after = zoomRange();
      timelineTrack.style.width = `${after.trackWidth}px`;
      const maxScroll = Math.max(0, after.trackWidth - after.vw);
      timelineViewport.scrollLeft = clamp(anchorTime * after.pxPerSec - anchorX, 0, maxScroll);
      layoutFilmstripTiles(false);
      queueDecodeVisible();
    };

    const ensurePlayheadInView = () => {
      if (!timelineViewport || zoomNorm <= 0.01) return;
      const { vw, pxPerSec } = zoomRange();
      const px = (video.currentTime || 0) * pxPerSec;
      const margin = Math.min(80, vw * 0.15);
      if (px < timelineViewport.scrollLeft + margin || px > timelineViewport.scrollLeft + vw - margin) {
        timelineViewport.scrollLeft = clamp(px - vw * 0.35, 0, Math.max(0, timelineTrack.offsetWidth - vw));
      }
    };

    const syncCropOverlay = () => {
      if (!cropOverlay || !cropBox) return;
      const show = crop.enabled && video.videoWidth > 0;
      cropOverlay.hidden = !show;
      if (!show) return;
      const stageRect = videoStage.getBoundingClientRect();
      const videoRect = video.getBoundingClientRect();
      cropOverlay.style.left = `${Math.max(0, videoRect.left - stageRect.left)}px`;
      cropOverlay.style.top = `${Math.max(0, videoRect.top - stageRect.top)}px`;
      cropOverlay.style.width = `${Math.max(1, videoRect.width)}px`;
      cropOverlay.style.height = `${Math.max(1, videoRect.height)}px`;
      cropBox.style.left = `${(crop.x * 100).toFixed(3)}%`;
      cropBox.style.top = `${(crop.y * 100).toFixed(3)}%`;
      cropBox.style.width = `${(crop.width * 100).toFixed(3)}%`;
      cropBox.style.height = `${(crop.height * 100).toFixed(3)}%`;
      if (cropDimBadge) {
        const srcW = asset.naturalWidth || video.videoWidth || 0;
        const srcH = asset.naturalHeight || video.videoHeight || 0;
        const pxW = Math.max(2, Math.round((srcW * crop.width) / 2) * 2);
        const pxH = Math.max(2, Math.round((srcH * crop.height) / 2) * 2);
        cropDimBadge.textContent = `${pxW}×${pxH}`;
      }
    };

    const fitVideoToStage = () => {
      if (!video.videoWidth || !video.videoHeight) return;
      const stageRect = videoStage.getBoundingClientRect();
      const sourceRatio = video.videoWidth / video.videoHeight;
      const stageRatio = stageRect.width / Math.max(1, stageRect.height);
      const width = stageRatio > sourceRatio ? stageRect.height * sourceRatio : stageRect.width;
      const height = stageRatio > sourceRatio ? stageRect.height : stageRect.width / sourceRatio;
      video.style.width = `${Math.max(1, Math.floor(width))}px`;
      video.style.height = `${Math.max(1, Math.floor(height))}px`;
      syncCropOverlay();
      layoutFilmstripTiles(false);
    };

    const sync = () => {
      const cur = Number(video.currentTime) || 0;
      time.value = formatVideoTime(cur);
      if (frameIndexEl) frameIndexEl.textContent = `f ${Math.round(cur * frameRate)}`;
      syncPlayheadAndTrim();
    };

    const seekTo = (value) => {
      const duration = getDuration();
      pendingSeek = clamp(Number(value) || 0, 0, duration);
      if (seekFrame) return;
      seekFrame = requestAnimationFrame(() => {
        seekFrame = null;
        if (!isCurrent()) return;
        const target = pendingSeek;
        exportButtons.forEach((button) => { button.disabled = true; });
        time.value = formatVideoTime(target);
        if (frameIndexEl) frameIndexEl.textContent = `f ${Math.round(target * frameRate)}`;
        video.currentTime = target;
        syncPlayheadAndTrim();
      });
    };

    const stepFrame = (direction) => {
      video.pause();
      const frameIndex = Math.round((video.currentTime || 0) * frameRate);
      seekTo((frameIndex + direction) / frameRate);
      ensurePlayheadInView();
    };

    const close = () => {
      viewer.dataset.session = String(session + 1);
      timelineGeneration += 1;
      queuedGeneration = 0;
      if (seekFrame) cancelAnimationFrame(seekFrame);
      clearTimeout(zoomDecodeTimer);
      video.pause();
      video.playbackRate = 1;
      video.muted = true;
      video.style.transform = "";
      video.removeAttribute("src");
      video.load();
      if (thumbnailSource) { thumbnailSource.removeAttribute("src"); thumbnailSource.load(); thumbnailSource = null; }
      if (cropOverlay) cropOverlay.hidden = true;
      window.removeEventListener("resize", fitVideoToStage);
      viewer.hidden = true;
    };

    const exportFrameAt = async (targetTime, label) => {
      if (exportingFrame) return;
      if (video.seeking && label === "current frame") {
        exportStatus.value = "Wait for frame to finish loading";
        exportStatus.dataset.state = "error";
        return;
      }
      exportingFrame = true;
      exportButtons.forEach((button) => { button.disabled = true; });
      exportStatus.value = `Exporting ${label}…`;
      exportStatus.dataset.state = "busy";
      const result = await extractVideoFrames(asset, 1, targetTime);
      if (!isCurrent()) return;
      exportingFrame = false;
      exportButtons.forEach((button) => { button.disabled = false; });
      if (result?.ok && result.frames?.[0]) {
        const frame = result.frames[0];
        exportStatus.value = `✓ Added ${frame.width}×${frame.height} frame`;
        exportStatus.dataset.state = "success";
      } else {
        exportStatus.value = result?.error?.message || `Could not export ${label}`;
        exportStatus.dataset.state = "error";
      }
    };

    viewer.hidden = false;
    viewer.tabIndex = -1;
    viewer.focus();
    exportStatus.value = "";
    delete exportStatus.dataset.state;
    exportButtons.forEach((button) => { button.disabled = false; });
    viewer.querySelector('[data-field="viewer-title"]').textContent = asset.name || "Video Studio";
    viewer.querySelector('[data-field="viewer-resolution"]').textContent = formatVideoResolution(asset.naturalWidth, asset.naturalHeight);
    viewer.querySelector('[data-field="viewer-duration"]').textContent = formatDuration(asset.duration);
    if (fpsBadge) fpsBadge.textContent = `${Math.round(frameRate)} fps`;

    video.playbackRate = 1;
    video.muted = true;
    video.style.transform = "";
    if (resSelect) resSelect.value = "original";
    if (customResWrap) customResWrap.hidden = true;
    if (fpsSelect) fpsSelect.value = "original";
    if (customFpsInput) customFpsInput.hidden = true;
    if (speedSelect) speedSelect.value = "1";
    if (rotateButton) rotateButton.textContent = "Rotate 0°";
    if (muteCheckbox) muteCheckbox.checked = false;
    if (cropAspectSelect) cropAspectSelect.value = "off";
    if (loopBtn) {
      loopBtn.classList.toggle("on", loopTrim);
      loopBtn.setAttribute("aria-pressed", String(loopTrim));
      loopBtn.onclick = () => {
        loopTrim = !loopTrim;
        loopBtn.classList.toggle("on", loopTrim);
        loopBtn.setAttribute("aria-pressed", String(loopTrim));
      };
    }
    if (editStatus) { editStatus.textContent = ""; delete editStatus.dataset.state; }
    if (zoomSlider) zoomSlider.value = "0";

    video.onplay = () => { play.textContent = "❚❚"; play.setAttribute("aria-label", "Pause video"); };
    video.onpause = () => { play.textContent = "▶"; play.setAttribute("aria-label", "Play video"); };
    play.onclick = () => {
      if (video.paused) {
        if (loopTrim && (video.currentTime < trimStart || video.currentTime >= trimEnd - 0.03)) {
          video.currentTime = trimStart;
        }
        video.play();
      } else {
        video.pause();
      }
    };
    if (muteCheckbox) {
      muteCheckbox.onchange = () => { video.muted = muteCheckbox.checked; };
    }

    viewer.onkeydown = (event) => {
      if (event.key === "Escape") { close(); return; }
      const tag = event.target?.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        stepFrame((event.key === "ArrowLeft" ? -1 : 1) * (event.shiftKey ? 10 : 1));
      } else if (event.code === "Space") {
        event.preventDefault();
        play.click();
      } else if (event.key.toLowerCase() === "i") {
        event.preventDefault();
        trimStart = clamp(video.currentTime || 0, 0, Math.max(0, trimEnd - 0.1));
        syncPlayheadAndTrim();
      } else if (event.key.toLowerCase() === "o") {
        event.preventDefault();
        trimEnd = clamp(video.currentTime || getDuration(), Math.min(getDuration(), trimStart + 0.1), getDuration());
        syncPlayheadAndTrim();
      } else if (event.key === "=" || event.key === "+") {
        event.preventDefault();
        setZoom(zoomNorm + 0.15);
      } else if (event.key === "-") {
        event.preventDefault();
        setZoom(zoomNorm - 0.15);
      } else if (event.key === "0" || event.key.toLowerCase() === "f") {
        event.preventDefault();
        setZoom(0);
      }
    };

    // Timeline scrub, ruler, wheel-zoom (Ctrl/pinch) & horizontal pan
    if (timelineViewport && timelineTrack) {
      const timeFromPointer = (clientX) => {
        const rect = timelineViewport.getBoundingClientRect();
        const { duration, pxPerSec } = zoomRange();
        const x = (clientX - rect.left) + timelineViewport.scrollLeft;
        return clamp(x / pxPerSec, 0, duration);
      };
      timelineViewport.onscroll = () => {
        layoutFilmstripTiles(false);
        queueDecodeVisible();
      };
      timelineViewport.onwheel = (event) => {
        event.preventDefault();
        if (event.ctrlKey || event.metaKey || event.altKey) {
          const rect = timelineViewport.getBoundingClientRect();
          const anchorX = clamp(event.clientX - rect.left, 0, rect.width);
          setZoom(zoomNorm - event.deltaY * 0.0018, anchorX);
          return;
        }
        const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
        timelineViewport.scrollLeft += delta;
      };
      timelineTrack.onpointerdown = (event) => {
        if (event.target.closest("[data-trim-handle]")) return;
        event.preventDefault();
        video.pause();
        scrubDrag = { pointerId: event.pointerId };
        timelineTrack.setPointerCapture?.(event.pointerId);
        seekTo(timeFromPointer(event.clientX));
      };
      timelineTrack.onpointermove = (event) => {
        if (!scrubDrag || event.pointerId !== scrubDrag.pointerId) return;
        seekTo(timeFromPointer(event.clientX));
      };
      timelineTrack.onpointerup = timelineTrack.onpointercancel = () => { scrubDrag = null; };
    }
    if (zoomSlider) {
      zoomSlider.oninput = () => setZoom(Number(zoomSlider.value) / 1000);
    }
    if (zoomInBtn) zoomInBtn.onclick = () => setZoom(zoomNorm + 0.14);
    if (zoomOutBtn) zoomOutBtn.onclick = () => setZoom(zoomNorm - 0.14);
    if (zoomFitBtn) zoomFitBtn.onclick = () => setZoom(0);

    // Trim handles integrated directly on the timeline
    if (timelineTrack) {
      const bindTrim = (handle, which) => {
        if (!handle) return;
        handle.onpointerdown = (event) => {
          event.preventDefault();
          event.stopPropagation();
          trimDrag = { pointerId: event.pointerId, which };
          handle.setPointerCapture?.(event.pointerId);
        };
        handle.onpointermove = (event) => {
          if (!trimDrag || event.pointerId !== trimDrag.pointerId || !timelineViewport) return;
          const rect = timelineViewport.getBoundingClientRect();
          const { duration, pxPerSec } = zoomRange();
          const t = clamp(((event.clientX - rect.left) + timelineViewport.scrollLeft) / pxPerSec, 0, duration);
          if (trimDrag.which === "start") trimStart = clamp(t, 0, Math.max(0, trimEnd - 0.1));
          else trimEnd = clamp(t, Math.min(duration, trimStart + 0.1), duration);
          syncPlayheadAndTrim();
          video.pause();
          seekTo(trimDrag.which === "start" ? trimStart : trimEnd);
        };
        handle.onpointerup = handle.onpointercancel = () => { trimDrag = null; };
      };
      bindTrim(trimStartHandle, "start");
      bindTrim(trimEndHandle, "end");
    }

    const setInBtn = viewer.querySelector('[data-action="trim-set-in"]');
    const setOutBtn = viewer.querySelector('[data-action="trim-set-out"]');
    const trimResetBtn = viewer.querySelector('[data-action="trim-reset"]');
    if (setInBtn) setInBtn.onclick = () => {
      trimStart = clamp(video.currentTime || 0, 0, Math.max(0, (trimEnd || getDuration()) - 0.1));
      syncPlayheadAndTrim();
    };
    if (setOutBtn) setOutBtn.onclick = () => {
      const duration = getDuration();
      trimEnd = clamp(video.currentTime || duration, Math.min(duration, trimStart + 0.1), duration);
      syncPlayheadAndTrim();
    };
    if (trimResetBtn) trimResetBtn.onclick = () => {
      trimStart = 0;
      trimEnd = getDuration();
      crop.enabled = false;
      if (cropAspectSelect) cropAspectSelect.value = "off";
      rotateDeg = 0;
      if (rotateButton) rotateButton.textContent = "Rotate 0°";
      video.style.transform = "";
      video.playbackRate = 1;
      if (speedSelect) speedSelect.value = "1";
      if (resSelect) resSelect.value = "original";
      if (customResWrap) customResWrap.hidden = true;
      if (fpsSelect) fpsSelect.value = "original";
      if (customFpsInput) customFpsInput.hidden = true;
      if (muteCheckbox) muteCheckbox.checked = false;
      video.muted = false;
      syncPlayheadAndTrim();
      syncCropOverlay();
    };

    if (cropAspectSelect) {
      cropAspectSelect.onchange = () => {
        const val = cropAspectSelect.value;
        if (val === "off") { crop.enabled = false; syncCropOverlay(); return; }
        crop.enabled = true;
        if (val === "free") {
          crop.aspect = null;
        } else {
          const [aw, ah] = val.split(":").map(Number);
          const videoRatio = (asset.naturalWidth || video.videoWidth || 16) / Math.max(1, asset.naturalHeight || video.videoHeight || 9);
          crop.aspect = (aw / ah) / videoRatio;
          let w = Math.min(0.84, crop.aspect * 0.84);
          let h = w / crop.aspect;
          if (h > 0.84) { h = 0.84; w = h * crop.aspect; }
          crop.width = clamp(w, 0.08, 1);
          crop.height = clamp(h, 0.08, 1);
          crop.x = (1 - crop.width) / 2;
          crop.y = (1 - crop.height) / 2;
        }
        syncCropOverlay();
      };
    }
    if (cropBox && cropOverlay) {
      cropBox.onpointerdown = (event) => {
        const handle = event.target.closest("[data-crop-handle]")?.dataset.cropHandle || "move";
        event.preventDefault();
        event.stopPropagation();
        const rect = cropOverlay.getBoundingClientRect();
        cropDrag = { pointerId: event.pointerId, handle, startX: event.clientX, startY: event.clientY, rect, orig: { ...crop } };
        cropBox.setPointerCapture?.(event.pointerId);
      };
      cropBox.onpointermove = (event) => {
        if (!cropDrag || event.pointerId !== cropDrag.pointerId) return;
        const dx = (event.clientX - cropDrag.startX) / Math.max(1, cropDrag.rect.width);
        const dy = (event.clientY - cropDrag.startY) / Math.max(1, cropDrag.rect.height);
        const o = cropDrag.orig;
        const minSize = 0.06;
        if (cropDrag.handle === "move") {
          crop.x = clamp(o.x + dx, 0, 1 - o.width);
          crop.y = clamp(o.y + dy, 0, 1 - o.height);
        } else {
          let x1 = o.x, y1 = o.y, x2 = o.x + o.width, y2 = o.y + o.height;
          if (cropDrag.handle.includes("w")) x1 = clamp(o.x + dx, 0, x2 - minSize);
          if (cropDrag.handle.includes("e")) x2 = clamp(o.x + o.width + dx, x1 + minSize, 1);
          if (cropDrag.handle.includes("n")) y1 = clamp(o.y + dy, 0, y2 - minSize);
          if (cropDrag.handle.includes("s")) y2 = clamp(o.y + o.height + dy, y1 + minSize, 1);
          if (crop.aspect) {
            const w = x2 - x1;
            const h = w / crop.aspect;
            if (y1 + h <= 1) y2 = y1 + h;
            else { y2 = Math.min(1, y2); x2 = Math.min(1, x1 + (y2 - y1) * crop.aspect); }
          }
          crop.x = x1; crop.y = y1; crop.width = Math.max(minSize, x2 - x1); crop.height = Math.max(minSize, y2 - y1);
        }
        syncCropOverlay();
      };
      cropBox.onpointerup = cropBox.onpointercancel = () => { cropDrag = null; };
    }

    if (resSelect) resSelect.onchange = () => { if (customResWrap) customResWrap.hidden = resSelect.value !== "custom"; };
    if (fpsSelect) fpsSelect.onchange = () => { if (customFpsInput) customFpsInput.hidden = fpsSelect.value !== "custom"; };
    if (speedSelect) speedSelect.onchange = () => { video.playbackRate = clamp(Number(speedSelect.value) || 1, 0.25, 4); };
    if (rotateButton) rotateButton.onclick = () => {
      rotateDeg = (rotateDeg + 90) % 360;
      rotateButton.textContent = `Rotate ${rotateDeg}°`;
      video.style.transform = rotateDeg ? `rotate(${rotateDeg}deg)` : "";
    };

    const applyVideoEdit = async (replaceExisting) => {
      if (encodingVideo) return;
      if (!state.currentProject?.id) {
        if (editStatus) { editStatus.textContent = "Save or open a project first."; editStatus.dataset.state = "error"; }
        return;
      }
      encodingVideo = true;
      if (saveNewBtn) saveNewBtn.disabled = true;
      if (replaceBtn) replaceBtn.disabled = true;
      if (editStatus) { editStatus.textContent = "Rendering with FFmpeg…"; editStatus.dataset.state = "busy"; }
      const resolution = resSelect?.value === "custom"
        ? { width: Number(customWInput?.value) || 1280, height: Number(customHInput?.value) || 720 }
        : (resSelect?.value || "original");
      const fps = fpsSelect?.value === "custom" ? (Number(customFpsInput?.value) || 30) : (fpsSelect?.value || "original");
      try {
        const response = await fetch(`/api/projects/${encodeURIComponent(state.currentProject.id)}/videos/edit`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sourceFile: asset.sourceFile,
            src: asset.src,
            name: asset.name,
            trimStart,
            trimEnd,
            crop: crop.enabled ? { x: crop.x, y: crop.y, width: crop.width, height: crop.height } : null,
            resolution,
            fps,
            speed: Number(speedSelect?.value) || 1,
            rotate: rotateDeg,
            mute: Boolean(muteCheckbox?.checked),
          }),
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) {
          if (result.missingService || /ffmpeg is (?:not installed|required|missing)/i.test(result.error || "")) {
            window.AICanvasStudio?.promptInstallService?.(result.missingService || "ffmpeg", result.error);
          }
          throw new Error(result.error || "Video editing failed.");
        }
        if (!isCurrent()) return;
        if (replaceExisting) {
          const before = captureSnapshot();
          asset.src = result.src;
          asset.sourceFile = result.sourceFile;
          asset.scrubProxySrc = null;
          asset.name = result.name || asset.name;
          if (result.width > 0) asset.naturalWidth = result.width;
          if (result.height > 0) asset.naturalHeight = result.height;
          if (result.duration > 0) asset.duration = result.duration;
          if (asset.naturalWidth && asset.naturalHeight) {
            const maxSide = Math.max(asset.width, asset.height);
            const ratio = asset.naturalWidth / asset.naturalHeight;
            if (ratio >= 1) { asset.width = maxSide; asset.height = Math.max(90, Math.round(maxSide / ratio)); }
            else { asset.height = maxSide; asset.width = Math.max(120, Math.round(maxSide * ratio)); }
          }
          renderAll();
          pushHistory(before);
          scheduleSave();
          ensureVideoScrubProxy(asset);
          setStatus(`Updated ${asset.name} (${result.width}×${result.height})`);
          close();
          openVideoFrameViewer(asset);
          return;
        }
        await addVideo(result.src, result.name || `${asset.name} (edited).mp4`, {
          sourceFile: result.sourceFile,
          x: asset.x + asset.width + 28,
          y: asset.y,
        });
        if (editStatus) {
          editStatus.textContent = `✓ Saved ${result.width}×${result.height}${result.fps ? ` · ${result.fps} fps` : ""}`;
          editStatus.dataset.state = "success";
        }
        setStatus(`Edited video saved (${result.width}×${result.height})`);
      } catch (error) {
        if (isCurrent() && editStatus) {
          editStatus.textContent = error.message || "Could not edit video.";
          editStatus.dataset.state = "error";
        }
      } finally {
        encodingVideo = false;
        if (saveNewBtn) saveNewBtn.disabled = false;
        if (replaceBtn) replaceBtn.disabled = false;
      }
    };
    if (saveNewBtn) saveNewBtn.onclick = () => applyVideoEdit(false);
    if (replaceBtn) replaceBtn.onclick = () => applyVideoEdit(true);

    viewer.querySelector('[data-action="viewer-previous-frame"]').onclick = () => stepFrame(-1);
    viewer.querySelector('[data-action="viewer-next-frame"]').onclick = () => stepFrame(1);
    video.ontimeupdate = () => {
      sync();
      if (loopTrim && !video.paused && trimEnd > trimStart + 0.1 && video.currentTime >= trimEnd) {
        video.currentTime = trimStart;
      }
      if (!video.paused && !scrubDrag) ensurePlayheadInView();
    };
    video.onseeked = () => {
      sync();
      if (!exportingFrame) exportButtons.forEach((button) => { button.disabled = false; });
    };
    video.onloadedmetadata = () => {
      const duration = getDuration();
      viewer.querySelector('[data-field="viewer-resolution"]').textContent = formatVideoResolution(asset.naturalWidth || video.videoWidth, asset.naturalHeight || video.videoHeight);
      viewer.querySelector('[data-field="viewer-duration"]').textContent = formatDuration(duration);
      if (video.videoWidth && video.videoHeight) video.style.aspectRatio = `${video.videoWidth} / ${video.videoHeight}`;
      trimStart = 0;
      trimEnd = duration;
      if (customWInput && !customWInput.value) customWInput.value = String(asset.naturalWidth || video.videoWidth || 1280);
      if (customHInput && !customHInput.value) customHInput.value = String(asset.naturalHeight || video.videoHeight || 720);
      fitVideoToStage();
      video.currentTime = clamp(openingTime, 0, duration);
      sync();
      layoutFilmstripTiles(true);
    };

    video.src = asset.scrubProxySrc || asset.src;
    if (state.currentProject?.id && asset.sourceFile) {
      fetch(`/api/projects/${encodeURIComponent(state.currentProject.id)}/videos/metadata`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sourceFile: asset.sourceFile }),
      }).then((response) => response.ok ? response.json() : null).then((metadata) => {
        if (!isCurrent() || !metadata?.frameRate) return;
        frameRate = metadata.frameRate;
        if (fpsBadge) fpsBadge.textContent = `${metadata.frameRate} fps`;
        if (video.readyState >= 1) layoutFilmstripTiles(false);
      }).catch(() => {});
    }
    proxyReady?.then((src) => {
      if (src && isCurrent() && video.readyState >= 1) layoutFilmstripTiles(true);
    });
    window.addEventListener("resize", fitVideoToStage);
    exportFrameButton.onclick = () => exportFrameAt(video.currentTime || 0, "current frame");
    exportFirstFrameButton.onclick = () => exportFrameAt(0, "first frame");
    exportLastFrameButton.onclick = () => exportFrameAt(Math.max(0, getDuration() - 1 / frameRate), "last frame");
    viewer.querySelector('[data-action="close-frame-viewer"]').onclick = close;
    viewer.onclick = (event) => { if (event.target === viewer) close(); };
  }

  let mapRadialMenu = null;
  function closeMapRadialMenu() {
    mapRadialMenu?.remove();
    mapRadialMenu = null;
  }

  function focusCanvasAsset(asset) {
    selectItem({ type: "asset", assetId: asset.id });
    setActivePanelTab("selection");
    const frame = stageFrame();
    const fitScale = Math.min((frame.width - 60) / asset.width, (frame.height - 60) / asset.height);
    if (fitScale < state.scale) state.scale = clamp(fitScale, 0.1, 2.5);
    state.panX = frame.offsetX + frame.width / 2 - (asset.x + asset.width / 2) * state.scale;
    state.panY = frame.offsetY + frame.height / 2 - (asset.y + asset.height / 2) * state.scale;
    renderTransform();
    scheduleSave();
  }

  function openMapRadialMenu(clickedAsset, clientX, clientY) {
    closeMapRadialMenu();
    const source = findAsset(clickedAsset.derivedFromAssetId) || clickedAsset;
    if (source.type !== "image") return;
    const menu = document.createElement("div");
    menu.className = "map-radial-menu";
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", `Maps for ${source.name}`);
    const diameter = 320;
    menu.style.left = `${clamp(clientX - diameter / 2, 8, Math.max(8, innerWidth - diameter - 8))}px`;
    menu.style.top = `${clamp(clientY - diameter / 2, 8, Math.max(8, innerHeight - diameter - 8))}px`;
    const center = document.createElement("button");
    center.type = "button";
    center.className = "map-radial-center is-action";
    center.setAttribute("role", "menuitem");
    center.setAttribute("aria-label", `Edit ${source.name} in Image Studio`);
    center.title = "Open in Image Studio";
    center.innerHTML = `<img alt="" /><span>✎ Edit</span>`;
    center.querySelector("img").src = source.src;
    center.addEventListener("click", () => {
      closeMapRadialMenu();
      window.AICanvasImageEditor?.open(clickedAsset);
    });
    menu.append(center);
    const symbols = { canny: "◇", lineart: "✎", depth: "◒", pose: "♙", softedge: "〰", normal: "◐", scribble: "⌁", animal_pose: "✳" };
    Object.entries(MAP_LABELS).forEach(([kind, label], index) => {
      const existing = [...state.assets].reverse().find((item) => item.derivedFromAssetId === source.id && item.derivedMapType === kind);
      const angle = (-90 + index * 45) * Math.PI / 180;
      const button = document.createElement("button");
      button.type = "button";
      button.className = `map-radial-option${existing ? " has-map" : ""}`;
      button.setAttribute("role", "menuitem");
      button.setAttribute("aria-label", `${existing ? "Open" : "Generate"} ${label} map`);
      button.style.left = `${160 + Math.cos(angle) * 119}px`;
      button.style.top = `${160 + Math.sin(angle) * 119}px`;
      const visual = existing ? document.createElement("img") : document.createElement("span");
      visual.className = existing ? "map-radial-thumb" : "map-radial-symbol";
      if (existing) { visual.src = existing.src; visual.alt = ""; }
      else visual.textContent = symbols[kind];
      const caption = document.createElement("small");
      caption.textContent = label;
      button.append(visual, caption);
      button.addEventListener("click", () => {
        closeMapRadialMenu();
        if (existing) { focusCanvasAsset(existing); return; }
        selectItem({ type: "asset", assetId: source.id });
        setActivePanelTab("selection");
        const workbench = els.selectionDetails.querySelector(".map-workbench");
        if (!workbench) return;
        if (kind === "animal_pose" && state.mapEngine !== "comfyui") {
          const engine = workbench.querySelector('input[name="map-engine"][value="comfyui"]');
          engine.checked = true;
          engine.dispatchEvent(new Event("change", { bubbles: true }));
        }
        workbench.querySelectorAll(".map-type input").forEach((input) => { input.checked = input.value === kind; });
        workbench.querySelector('[data-action="generate-maps"]').click();
      });
      menu.append(button);
    });
    document.body.append(menu);
    mapRadialMenu = menu;
    menu.querySelector("button")?.focus();
  }

  document.addEventListener("pointerdown", (event) => {
    if (mapRadialMenu && !mapRadialMenu.contains(event.target)) closeMapRadialMenu();
  }, { capture: true });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeMapRadialMenu();
  });

  els.workspace.addEventListener("dblclick", (event) => {
    if (performance.now() - lastVideoOpenAt < 600) { event.preventDefault(); event.stopPropagation(); return; }
    const assetElement = event.target.closest?.(".asset");
    const asset = assetElement && findAsset(assetElement.dataset.assetId);
    if (asset?.type === "video" && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      event.stopPropagation();
      openVideoFrameViewer(asset);
      return;
    }
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      els.fileInput.click();
      return;
    }
    const annotationElement = event.target.closest?.(".annotation");
    if (annotationElement && !event.target.closest?.(".transform-handle")) {
      const result = findAnnotation(annotationElement.dataset.annotationId);
      const onBadgeOrSelected = result && (Boolean(event.target.closest?.(".annotation-badge")) || state.selectedAnnotationIds.includes(result.annotation.id));
      if (result && onBadgeOrSelected) {
        event.preventDefault();
        selectItem({ type: "annotation", assetId: result.asset.id, annotationId: result.annotation.id });
        openAnnotationInput(result.asset, result.annotation, { editing: true, before: captureSnapshot() });
        return;
      }
    }
    if (asset?.type === "image" && (asset.modelSrc || asset.modelFile)) {
      event.preventDefault();
      event.stopPropagation();
      window.dispatchEvent(new CustomEvent("aicanvas:open-3d", { detail: { assetId: asset.id } }));
      return;
    }
    if (asset?.type === "image") {
      event.preventDefault();
      event.stopPropagation();
      openMapRadialMenu(asset, event.clientX, event.clientY);
      return;
    }
    if (assetElement) return;
    event.preventDefault();
    openCanvasTemplatePicker();
  }, { capture: true });

  document.addEventListener("paste", (event) => {
    const target = event.target;
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return;
    const items = [...(event.clipboardData?.items || [])];
    const mediaItems = items.filter((item) => item.type.startsWith("image/") || item.type.startsWith("video/"));
    if (mediaItems.length) {
      event.preventDefault();
      mediaItems.forEach((item, index) => {
        const file = item.getAsFile();
        if (file) loadImageFile(new File([file], file.name || `Pasted reference ${index + 1}`, { type: file.type }));
      });
      return;
    }
    const text = event.clipboardData?.getData("text/plain")?.trim() || "";
    if (/^https?:\/\/\S+$/i.test(text)) {
      event.preventDefault();
      if (/\.(png|jpe?g|webp)(?:[?#]|$)/i.test(text)) importImageUrl(text);
      else importVideoUrl(text);
    }
  });

  async function importImageUrl(url) {
    if (!state.currentProject) { setStatus("Open or create a project before importing an image link"); return; }
    const key = uid("image-download");
    const pending = createPendingPreview(key, "Image from link", { width: 360, height: 270, badge: "IMAGE DOWNLOAD", label: "Downloading image…" });
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(state.currentProject.id)}/images/import-url`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Image link import failed.");
      await addImage(result.src, result.name, { x: pending.x, y: pending.y, pendingKey: key, sourceFile: result.sourceFile, strictLoad: true });
      setStatus(`Image downloaded · ${result.name}`);
    } catch (error) {
      setStatus(error.message || "Image link import failed.");
    } finally { removePendingPreview(key); }
  }

  function videoJobTitle(job) {
    try { return new URL(job.url).hostname.replace(/^www\./, ""); } catch { return "Public video"; }
  }

  function videoJobStateLabel(job) {
    if (job.state === "resolving") return "Resolving public video page";
    if (job.state === "downloading") return `Downloading${Number.isFinite(job.progress) ? ` · ${job.progress}%` : ""}`;
    if (job.state === "processing") return "Processing downloaded media";
    if (job.state === "ready") return job.added ? "Added to canvas" : "Ready to add to canvas";
    if (job.state === "cancelled") return "Download cancelled";
    return job.error || "Video download failed";
  }

  function addCompletedVideo(job) {
    if (!job.result || job.added || state.currentProject?.id !== job.projectId) return;
    if (state.assets.some((asset) => asset.sourceFile && asset.sourceFile === job.result.sourceFile)) {
      job.added = true;
      return;
    }
    const pending = state.pendingPreviews.get(job.id);
    const isImage = job.result.kind === "image" || String(job.result.mimeType || "").startsWith("image/");
    if (isImage) {
      addImage(job.result.src, job.result.name, {
        x: pending?.x,
        y: pending?.y,
        pendingKey: job.id,
        sourceFile: job.result.sourceFile,
        strictLoad: true,
      }).finally(() => removePendingPreview(job.id));
    } else {
      addVideo(job.result.src, job.result.name, {
        mimeType: job.result.mimeType, sourceFile: job.result.sourceFile, sourceUrl: job.result.sourceUrl,
        sourceTitle: job.result.title, sourceExtractor: job.result.extractor, retrievedAt: job.result.retrievedAt,
        x: pending?.x, y: pending?.y, pendingKey: job.id,
        onReady: () => removePendingPreview(job.id), onError: () => removePendingPreview(job.id),
      });
    }
    job.added = true;
  }

  function renderVideoJobs() {
    const jobs = [...state.videoJobs.values()].filter((job) => job.projectId === state.currentProject?.id && job.state !== "ready");
    els.videoJobsBlock.hidden = jobs.length === 0;
    els.videoJobCount.textContent = String(jobs.length);
    els.videoJobList.replaceChildren();
    jobs.sort((left, right) => String(right.createdAt || "").localeCompare(String(left.createdAt || ""))).forEach((job) => {
      const card = document.createElement("article");
      card.className = `video-job-card ${job.state}`;
      const progress = Math.max(0, Math.min(100, Number(job.progress) || 0));
      const resolution = job.result ? formatVideoResolution(job.result.width, job.result.height) : "";
      const meta = [videoJobStateLabel(job), resolution].filter(Boolean).join(" · ");
      card.innerHTML = `<div class="video-job-visual" aria-hidden="true"><span>▶</span></div><div class="video-job-content"><strong class="video-job-title">${escapeHtml(job.result?.title || videoJobTitle(job))}</strong><span class="video-job-meta">${escapeHtml(meta)}</span>${["resolving", "downloading", "processing"].includes(job.state) ? `<div class="video-job-progress ${job.state === "downloading" && progress > 0 ? "measured" : "indeterminate"}"><span style="width: ${progress}%"></span></div>` : ""}<div class="video-job-actions"></div></div>${job.state === "downloading" && progress > 0 ? `<span class="video-job-percent">${progress}%</span>` : ""}`;
      const actions = card.querySelector(".video-job-actions");
      if (["resolving", "downloading", "processing"].includes(job.state)) {
        const cancel = document.createElement("button");
        cancel.className = "text-button danger"; cancel.type = "button"; cancel.textContent = "Cancel";
        cancel.addEventListener("click", () => cancelVideoJob(job)); actions.append(cancel);
      } else if (job.state === "ready" && !job.added) {
        const add = document.createElement("button");
        add.className = "text-button"; add.type = "button"; add.textContent = "Add to canvas";
        add.addEventListener("click", () => { addCompletedVideo(job); renderVideoJobs(); }); actions.append(add);
      } else if (["failed", "cancelled"].includes(job.state)) {
        const retry = document.createElement("button");
        retry.className = "text-button"; retry.type = "button"; retry.textContent = "Retry";
        retry.addEventListener("click", () => retryVideoJob(job)); actions.append(retry);
      }
      if (["failed", "cancelled", "ready"].includes(job.state)) {
        const dismiss = document.createElement("button");
        dismiss.className = "text-button"; dismiss.type = "button"; dismiss.textContent = "Dismiss";
        dismiss.addEventListener("click", () => dismissVideoJob(job)); actions.append(dismiss);
      }
      if (!actions.childElementCount) actions.remove();
      els.videoJobList.append(card);
    });
  }

  async function dismissVideoJob(job) {
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(job.projectId)}/video-jobs/${encodeURIComponent(job.id)}?dismiss=1`, { method: "DELETE" });
      if (!response.ok && response.status !== 404) throw new Error("Could not dismiss this import.");
      state.videoJobs.delete(job.id);
      renderVideoJobs();
    } catch (error) {
      setStatus(error.message);
    }
  }

  async function pollVideoJob(job) {
    while (true) {
      await new Promise((resolve) => window.setTimeout(resolve, 750));
      const response = await fetch(`/api/projects/${encodeURIComponent(job.projectId)}/video-jobs/${encodeURIComponent(job.id)}`, { cache: "no-store" });
      const latest = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(latest.error || "Video download status could not be read");
      Object.assign(job, latest);
      updatePendingPreview(job.id, videoJobStateLabel(job), job.state === "downloading" ? job.progress : undefined);
      renderVideoJobs();
      if (job.state === "ready") {
        addCompletedVideo(job);
        renderVideoJobs();
        const isImage = job.result?.kind === "image" || String(job.result?.mimeType || "").startsWith("image/");
        setStatus(isImage ? `Image downloaded · ${job.result?.name || ""}` : `Video downloaded · ${formatVideoResolution(job.result.width, job.result.height)}`);
        return;
      }
      if (["failed", "cancelled"].includes(job.state)) {
        removePendingPreview(job.id);
        setStatus(videoJobStateLabel(job));
        if (job.state === "failed") {
          if (job.missingService) {
            window.AICanvasStudio?.promptInstallService?.(job.missingService, job.error);
          } else if (job.error) {
            window.AICanvasStudio?.toast?.("Link import failed", { tone: "error", body: job.error });
          }
        }
        return;
      }
    }
  }

  async function restoreVideoJobs(projectId) {
    const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/video-jobs`, { cache: "no-store" });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) return;
    (result.jobs || []).forEach((job) => {
      // A completed download is not automatically a canvas asset. The saved
      // project snapshot is the source of truth: otherwise every reload
      // resurrects videos the user intentionally removed from the canvas.
      job.added = state.assets.some((asset) => asset.sourceFile && asset.sourceFile === job.result?.sourceFile);
      state.videoJobs.set(job.id, job);
      if (["queued", "resolving", "downloading", "processing"].includes(job.state)) {
        createPendingPreview(job.id, videoJobTitle(job), { width: 440, height: 256, badge: "VIDEO DOWNLOAD", label: videoJobStateLabel(job), progress: job.progress });
        pollVideoJob(job).catch((error) => { job.state = "failed"; job.error = error.message || "Video download status could not be read"; renderVideoJobs(); });
      }
    });
    renderVideoJobs();
  }

  async function cancelVideoJob(job) {
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(job.projectId)}/video-jobs/${encodeURIComponent(job.id)}`, { method: "DELETE" });
      const latest = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(latest.error || "Video download could not be cancelled");
      Object.assign(job, latest); renderVideoJobs(); setStatus("Video download cancelled");
      removePendingPreview(job.id);
    } catch (error) { setStatus(error.message || "Video download could not be cancelled"); }
  }

  async function retryVideoJob(job) {
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(job.projectId)}/video-jobs/${encodeURIComponent(job.id)}/retry`, { method: "POST" });
      const retry = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(retry.error || "Video download could not be retried");
      state.videoJobs.set(retry.id, retry); renderVideoJobs();
      createPendingPreview(retry.id, videoJobTitle(retry), { width: 440, height: 256, badge: "VIDEO DOWNLOAD", label: "Retrying download…" });
      pollVideoJob(retry).catch((error) => { retry.state = "failed"; retry.error = error.message || "Video download status could not be read"; renderVideoJobs(); });
    } catch (error) { setStatus(error.message || "Video download could not be retried"); }
  }

  async function importVideoUrl(url) {
    if (!state.currentProject) {
      setStatus("Open or create a project before importing a video link");
      return;
    }
    setStatus("Downloading video link into the current project…");
    const directFile = /\.(mp4|webm|mov|m4v|mkv)(?:[?#]|$)/i.test(url);
    const key = directFile ? uid("video-download") : null;
    const pending = key ? createPendingPreview(key, "Video from link", { width: 440, height: 256, badge: "VIDEO DOWNLOAD", label: "Downloading video…" }) : null;
    try {
      const projectId = encodeURIComponent(state.currentProject.id);
      if (!directFile) return await importVideoPage(projectId, url);
      const response = await fetch(`/api/projects/${projectId}/videos/import-url`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Video link import failed");
      addVideo(result.src, result.name, { mimeType: result.mimeType, sourceFile: result.sourceFile,
        x: pending?.x, y: pending?.y, pendingKey: key,
        onReady: () => removePendingPreview(key), onError: () => removePendingPreview(key) });
    } catch (error) {
      console.error(error);
      if (key) removePendingPreview(key);
      setStatus(error.message || "Video link import failed");
    }
  }

  async function importVideoPage(projectId, url) {
    return startVideoPageJob(projectId, url);
  }

  async function startVideoPageJob(projectId, url) {
    setStatus("Resolving public video page");
    const preparingKey = uid("video-preparing");
    const preparing = createPendingPreview(preparingKey, "Video from link", { width: 440, height: 256, badge: "VIDEO DOWNLOAD", label: "Resolving link…" });
    try {
      const created = await fetch(`/api/projects/${projectId}/video-jobs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url, highestQuality: state.exportPreferences.highestQualityMedia }),
      });
      const job = await created.json().catch(() => ({}));
      if (!created.ok) throw new Error(job.error || "Video job could not be created");
      state.pendingPreviews.delete(preparingKey);
      state.pendingPreviews.set(job.id, preparing);
      state.videoJobs.set(job.id, job);
      renderVideoJobs();
      pollVideoJob(job).catch((error) => {
        job.state = "failed";
        job.error = error.message || "Video download status could not be read";
        removePendingPreview(job.id);
        renderVideoJobs();
        setStatus(job.error);
      });
    } catch (error) { removePendingPreview(preparingKey); throw error; }
  }

  els.workspace.addEventListener("dragover", (event) => {
    event.preventDefault();
  });

  els.workspace.addEventListener("drop", (event) => {
    event.preventDefault();
    [...event.dataTransfer.files].forEach(loadImageFile);
  });

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || window.AICanvasImageEditor?.isOpen?.()) return;
    if (activeAnnotationCancel) {
      event.preventDefault();
      event.stopPropagation();
      activeAnnotationCancel();
      return;
    }
    if (state.interaction?.type === "region") {
      event.preventDefault();
      event.stopPropagation();
      applySnapshot(state.interaction.before);
      state.interaction = null;
      setTool("select");
      setStatus("Annotation cancelled");
      return;
    }
    if (state.tool === "region" && libraryPicker.hidden && !document.querySelector(".sheet:not([hidden]), #popover:not([hidden])")) {
      event.preventDefault();
      event.stopPropagation();
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      setTool("select");
      setStatus("Annotation mode cancelled");
    }
  }, true);

  document.addEventListener("keydown", (event) => {
    if (window.AICanvasImageEditor?.isOpen?.()) return;
    const target = event.target;
    const isTyping = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;
    if (event.code === "Space" && !isTyping) {
      state.isSpaceDown = true;
      event.preventDefault();
    }
    if (event.key === "Escape" && !libraryPicker.hidden) { closeAssetLibrary(); return; }
    if (isTyping) return;
    const modifier = event.ctrlKey || event.metaKey;
    if (!modifier && event.shiftKey && event.key.toLowerCase() === "a") {
      event.preventDefault();
      setActiveScopeFromSelection();
      return;
    }
    if (modifier && event.key.toLowerCase() === "g") {
      event.preventDefault();
      createGroupFromSelection();
      return;
    }
    if (modifier && event.key.toLowerCase() === "z") {
      event.preventDefault();
      event.shiftKey ? redo() : undo();
      return;
    }
    if (modifier && event.key.toLowerCase() === "y") {
      event.preventDefault();
      redo();
      return;
    }
    if (modifier && event.key.toLowerCase() === "d") {
      event.preventDefault();
      duplicateSelected();
      return;
    }
    if (modifier && event.key.toLowerCase() === "s") {
      event.preventDefault();
      saveCurrentProject();
      return;
    }
    if (modifier && event.key === "]") {
      event.preventDefault();
      changeLayer(1);
      return;
    }
    if (modifier && event.key === "[") {
      event.preventDefault();
      changeLayer(-1);
      return;
    }
    if (nudgeSelected(event.key, event.shiftKey)) {
      event.preventDefault();
      return;
    }
    if (event.key.toLowerCase() === "r") setTool("region");
    if (event.key.toLowerCase() === "v") setTool("select");
    if (event.key.toLowerCase() === "h") setTool("hand");
    if (event.key === "Enter") {
      if (state.selected?.type === "annotation") {
        const result = findAnnotation(state.selected.annotationId);
        if (result) openAnnotationInput(result.asset, result.annotation, { editing: true, before: captureSnapshot() });
      } else if (state.selected?.type === "asset") {
        const asset = findAsset(state.selected.assetId);
        if (asset?.type === "video") openVideoInstructionInput(asset, { before: captureSnapshot() });
      }
    }
    if (event.key === "Escape") {
      if (state.interaction?.before) {
        applySnapshot(state.interaction.before);
        state.interaction = null;
        els.workspace.classList.remove("is-panning");
        setStatus("Transform cancelled");
      } else if (state.selectedAnnotationIds.length && !state.selectedAssetIds.length) {
        const first = findAnnotation(state.selectedAnnotationIds[0]);
        if (first) selectItem({ type: "asset", assetId: first.asset.id });
      }
      setTool("select");
    }
    if (event.key === "0") fitAll();
    if ((event.key === "Delete" || event.key === "Backspace") && libraryPicker.hidden) deleteSelected();
  });

  document.addEventListener("keyup", (event) => {
    if (event.code === "Space") state.isSpaceDown = false;
  });

  document.querySelectorAll(".tool[data-tool]").forEach((button) => {
    button.addEventListener("click", () => setTool(button.dataset.tool));
  });
  document.querySelectorAll(".panel-tab").forEach((button) => {
    button.addEventListener("click", () => setActivePanelTab(button.dataset.tab, true));
  });

  els.emptyImportButton.addEventListener("click", () => els.fileInput.click());
  document.querySelector('[data-action="close-template-picker"]').addEventListener("click", closeAssetLibrary);
  document.querySelector("#canvasTemplatePicker").addEventListener("click", (event) => {
    if (event.target.id === "canvasTemplatePicker") closeAssetLibrary();
  });
  libraryPicker.querySelector("#assetLibrarySearch").addEventListener("input", filterAssetLibrary);
  libraryPicker.querySelector("#cleanupAssetsButton").addEventListener("click", cleanupUnusedAssets);
  libraryPicker.querySelector('[data-action="choose-device-files"]').addEventListener("click", () => els.fileInput.click());
  libraryPicker.querySelector('[data-action="choose-device-folder"]').addEventListener("click", () => document.querySelector("#libraryFolderInput").click());
  document.querySelector("#libraryFolderInput").addEventListener("change", (event) => {
    showDeviceFolder(event.target.files || []);
    event.target.value = "";
  });
  els.fileInput.addEventListener("change", () => {
    [...els.fileInput.files].forEach(loadImageFile);
    els.fileInput.value = "";
    if (!libraryPicker.hidden) closeAssetLibrary();
  });
  els.toolbarFitButton.addEventListener("click", fitAll);
  const openSettings = () => window.dispatchEvent(new CustomEvent("aicanvas:open-settings", { detail: { section: "overview" } }));

  els.toolbarSettingsButton.addEventListener("click", openSettings);
  els.clearButton.addEventListener("click", deleteSelected);
  els.undoButton.addEventListener("click", undo);
  els.redoButton.addEventListener("click", redo);
  els.setActiveScopeButton.addEventListener("click", setActiveScopeFromSelection);
  els.clearActiveScopeButton.addEventListener("click", clearActiveScope);
  els.clearActiveScopeCanvasButton.addEventListener("click", clearActiveScope);
  els.createGroupButton.addEventListener("click", createGroupFromSelection);
  els.mockDraftButton.addEventListener("click", compilePrompt);
  els.exportButton.addEventListener("click", exportPackage);
  els.copyPromptButton.addEventListener("click", async () => {
    await copyTextToClipboard(els.promptOutput.value);
    setStatus("Prompt copied");
  });
  let promptEditBefore = null;
  els.promptOutput.addEventListener("focus", () => { promptEditBefore = captureSnapshot(); });
  els.promptOutput.addEventListener("input", () => {
    if (!state.aiDraft) return;
    state.aiDraft.finalPrompt = els.promptOutput.value;
    state.aiDraft.edited = state.aiDraft.finalPrompt !== state.aiDraft.originalPrompt;
    state.lastDraftError = "";
    renderPromptState();
    scheduleSave();
  });
  els.promptOutput.addEventListener("change", () => {
    pushHistory(promptEditBefore, { preserveDraft: true });
    promptEditBefore = null;
  });
  els.restorePromptButton.addEventListener("click", () => {
    if (!state.aiDraft) return;
    const before = captureSnapshot();
    state.aiDraft.finalPrompt = state.aiDraft.originalPrompt;
    state.aiDraft.edited = false;
    state.lastDraftError = "";
    renderPromptState();
    pushHistory(before, { preserveDraft: true });
    setStatus("Original generated prompt restored");
  });
  els.regeneratePromptButton.addEventListener("click", analyzeAndDraft);
  els.retryDraftButton.addEventListener("click", analyzeAndDraft);
  els.collapsePanelButton.addEventListener("click", () => togglePanel(true));
  els.expandPanelButton.addEventListener("click", () => togglePanel(false));
  els.collapseToolbarButton.addEventListener("click", () => toggleToolbar(!els.shell.classList.contains("toolbar-collapsed")));
  els.objectiveInput.addEventListener("input", () => {
    invalidateAIDraft("Objective changed. Regenerate before exporting.");
    scheduleSave();
  });
  els.formatInput.addEventListener("input", () => {
    invalidateAIDraft("Drafting instructions changed. Regenerate before exporting.");
    scheduleSave();
  });
  els.saveInstructionTemplateButton.addEventListener("click", () => {
    const content = els.formatInput.value.trim();
    if (!content) { setStatus("Write prompt drafting instructions before saving a template"); return; }
    els.instructionTemplateNameForm.hidden = false;
    els.instructionTemplateNameInput.value = "";
    els.instructionTemplateNameError.hidden = true;
    els.instructionTemplateNameInput.focus();
  });
  els.instructionTemplateNameForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const name = els.instructionTemplateNameInput.value.trim();
    const content = els.formatInput.value.trim();
    if (!name || !content) return;
    const existing = loadInstructionTemplates().some((item) => item.name.toLowerCase() === name.toLowerCase());
    if (existing) {
      els.instructionTemplateNameError.textContent = "A template with this name already exists. Choose another name.";
      els.instructionTemplateNameError.hidden = false;
      els.instructionTemplateNameInput.focus();
      return;
    }
    if (saveInstructionTemplate(name, content)) {
      els.instructionTemplateNameForm.hidden = true;
      setStatus(`${name} template saved`);
    }
  });
  els.cancelInstructionTemplateNameButton.addEventListener("click", () => { els.instructionTemplateNameForm.hidden = true; });
  els.instructionTemplateNameInput.addEventListener("input", () => { els.instructionTemplateNameError.hidden = true; });
  els.instructionTemplateNameInput.addEventListener("keydown", (event) => {
    if (event.key === "Escape") { els.instructionTemplateNameForm.hidden = true; els.saveInstructionTemplateButton.focus(); }
  });
  els.importInstructionTemplateButton.addEventListener("click", () => els.instructionTemplateFileInput.click());
  els.instructionTemplateFileInput.addEventListener("change", async () => {
    await importInstructionTemplateFiles(els.instructionTemplateFileInput.files || []);
    els.instructionTemplateFileInput.value = "";
  });
  [els.formatInput, els.instructionTemplateShelf].forEach((target) => {
    target.addEventListener("dragover", (event) => { event.preventDefault(); target.classList.add("drag-over"); });
    target.addEventListener("dragleave", () => target.classList.remove("drag-over"));
    target.addEventListener("drop", async (event) => {
      event.preventDefault();
      target.classList.remove("drag-over");
      if (event.dataTransfer.files?.length) {
        await importInstructionTemplateFiles(event.dataTransfer.files);
        if (target === els.formatInput) {
          const latest = loadInstructionTemplates()[0];
          if (latest) applyInstructionTemplate(latest.content);
        }
        return;
      }
      const content = event.dataTransfer.getData("text/plain");
      if (content && target === els.formatInput) applyInstructionTemplate(content);
    });
  });
  els.modelInput.addEventListener("change", () => {
    state.providerModel = els.modelInput.value;
    state.providerModels[els.providerInput.value] = els.modelInput.value;
    try { localStorage.setItem("aiCanvasWriterModels", JSON.stringify({ ...savedWriterModels(), [els.providerInput.value]: els.modelInput.value })); } catch { /* private mode */ }
    invalidateAIDraft("Vision model changed. Regenerate to use the selected model.");
    scheduleSave();
  });
  els.customModelInput.addEventListener("change", () => {
    const modelId = els.customModelInput.value.trim();
    if (!modelId) return;
    let option = [...els.modelInput.options].find((item) => item.value === modelId);
    if (!option) { option = new Option(`${modelId} · Custom`, modelId); els.modelInput.append(option); }
    els.modelInput.value = modelId;
    state.providerModel = modelId;
    state.providerModels[els.providerInput.value] = modelId;
    try { localStorage.setItem("aiCanvasWriterModels", JSON.stringify({ ...savedWriterModels(), [els.providerInput.value]: modelId })); } catch { /* private mode */ }
    invalidateAIDraft("Vision model changed. Regenerate to use the selected model.");
    scheduleSave();
  });
  els.providerInput.addEventListener("change", () => {
    state.providerId = els.providerInput.value;
    els.apiKeyInput.value = "";
    renderProviderSettings();
    invalidateAIDraft("AI provider changed. Regenerate to use the selected provider.");
    scheduleSave();
    scheduleWorkspacePreferences();
  });
  els.apiKeyInput.addEventListener("input", () => {
    if (!els.apiKeyInput.value.trim()) {
      renderProviderSettings();
      return;
    }
    const key = els.apiKeyInput.value.trim();
    const detected = key.startsWith("AIza") ? "gemini" : key.startsWith("gsk_") ? "groq"
      : key.startsWith("sk-or-") ? "openrouter" : key.startsWith("sk-ant-") ? "anthropic"
        : key.startsWith("sk-") ? "openai" : null;
    if (detected && detected !== els.providerInput.value) {
      els.providerInput.value = detected;
      renderProviderSettings();
      scheduleWorkspacePreferences();
    }
    setProviderConnection("neutral", "Ready to connect", `${selectedProvider()?.name || "Provider"} detected. Choose Connect to save this key on your device.`);
  });
  els.saveProviderButton.addEventListener("click", saveProviderCredential);
  els.removeProviderButton.addEventListener("click", removeProviderCredential);
  els.copyPromptOnExportInput.addEventListener("change", saveExportPreferences);
  els.openFolderOnExportInput.addEventListener("change", saveExportPreferences);
  els.highestQualityMediaInput.addEventListener("change", saveExportPreferences);
  els.createProjectButton.addEventListener("click", createProject);
  els.topCreateProjectButton.addEventListener("click", () => createProject({ quick: true }));
  els.openProjectsButton.addEventListener("click", async () => {
    setActivePanelTab("projects");
    if (els.shell.classList.contains("panel-collapsed")) togglePanel(false);
    await refreshProjects();
  });
  els.saveProjectButton.addEventListener("click", saveCurrentProject);
  document.getElementById("openCurrentProjectFolderButton")?.addEventListener("click", () => {
    if (state.currentProject?.id) openProjectFolder(state.currentProject.id);
  });
  els.refreshProjectsButton.addEventListener("click", refreshProjects);
  els.newProjectNameInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      createProject();
    }
  });
  els.imageDetailInput.addEventListener("change", () => {
    state.imageDetail = els.imageDetailInput.value;
    try { localStorage.setItem("aiCanvasImageDetail", state.imageDetail); } catch { /* private mode */ }
    invalidateAIDraft("Image detail setting changed. Regenerate to apply it.");
    scheduleSave();
  });

  window.AICanvas = {
    state, els, addImage, addVideo, findAsset, getSelectedAssets, getSelectedAnnotations, getCompiledReferences,
    getAllCompiledReferences, cropAnnotation, cropAnnotationFullRes, extractAnnotationCrops, trimAssetToAnnotation, replaceImageAsset, openAnnotationInput, analyzeAndDraft, setStatus, selectItem, fitAll, undo, redo,
    deleteSelected, duplicateSelected, setTool, exportPackage, createProject, setActivePanelTab, togglePanel,
    openCanvasTemplatePicker, captureSnapshot, pushHistory, scheduleSave, renderAll, renderAsset, focusCanvasAsset,
    openMapRadialMenu, openVideoFrameViewer,
    openImageEditor: (asset) => window.AICanvasImageEditor?.open(asset),
    openBlankImageEditor: (opts) => window.AICanvasImageEditor?.openBlank(opts),
    importImageUrl, importVideoUrl, freeMapPreviewPosition, findFreeCanvasSpot,
    createPendingPreview, updatePendingPreview, removePendingPreview, renderPromptState, copyTextToClipboard,
    refreshProjects, loadProject, openProjectFolder, checkProviderHealth, stageFrame, reloadCurrentProject, listCanvasTemplates, saveCanvasTemplate,
    selectIds, clearActiveScope, fitToAssets, renderTransform, arrangeFocus, buildVideoContactSheet, createGroupFromSelection, removeGroup, importFileAsset,
    forceSaveProject: () => saveCurrentProject({ quiet: true, refresh: false, force: true }), renderProviderSettings, screenToWorld, setActiveScopeFromSelection,
    setExportSourceProvider(fn) { exportSourceProvider = typeof fn === "function" ? fn : null; },
    setDraft(finalPrompt, meta = {}) {
      const before = captureSnapshot();
      state.aiDraft = finalPrompt ? { source: meta.source || "vision-model", provider: meta.provider || els.providerInput.value,
        model: meta.model || els.modelInput.value, summary: meta.summary || "", finalPrompt, originalPrompt: finalPrompt,
        edited: false, stale: false, fingerprint: draftFingerprint(), generatedAt: new Date().toISOString() } : null;
      state.lastDraftError = "";
      renderPromptState();
      pushHistory(before, { preserveDraft: true });
      scheduleSave();
    },
    draftPayloadBase() {
      return { provider: els.providerInput.value, model: els.modelInput.value, imageDetail: els.imageDetailInput.value,
        objective: els.objectiveInput.value.trim(), draftingInstructions: els.formatInput.value.trim() };
    },
  };
  window.dispatchEvent(new CustomEvent("aicanvas:ready"));

  renderTransform();
  renderProviderOptions();
  renderProviderSettings();
  renderExportPreferences();
  renderInstructionTemplates();
  updateEmptyState();
  renderReferenceList();
  renderProjectTabs();
  updateHistoryButtons();

  const benchmarkCount = clamp(
    Number.parseInt(new URLSearchParams(window.location.search).get("benchmark") || "0", 10) || 0,
    0,
    150,
  );
  if (benchmarkCount > 0) {
    window.__AI_CANVAS_BENCHMARK__ = {
      expected: benchmarkCount,
      startedAt: performance.now(),
      readyAt: null,
      durationMs: null,
    };
    setStatus(`Loading ${benchmarkCount}-image benchmark…`);
    for (let index = 0; index < benchmarkCount; index += 1) {
      addImage("./test-reference.svg", `Benchmark reference ${index + 1}`, { benchmark: true });
    }
  } else {
    initializeWorkspace();
  }
})();
