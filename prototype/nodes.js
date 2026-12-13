// AI Canvas · Node mode (React Flow)
// One project, two lenses: every canvas image/video is a media node here (bound by assetId), results of generator
// nodes come back as media nodes linked by a dashed lineage edge, and everything runs through the same engine.
// Nodes are chromeless and media-first: the card is its content, controls live in the inspector and in a small
// pill under the selected node. The graph (nodes, wires, lineage, hidden assets, view) lives in graph.json.
(() => {
  const X = window.XYFlow;
  const GP = () => window.GenParams;
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const uid = (prefix) => `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const snap16 = (value) => Math.round(value / 16) * 16;

  // ------------------------------------------------------------------ icons (1.5px stroke, currentColor)
  const svgIcon = (d, size = 16) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const I = {
    play: svgIcon('<path d="M8 5.5v13l10-6.5z"/>', 14),
    more: svgIcon('<circle cx="5.5" cy="12" r=".6"/><circle cx="12" cy="12" r=".6"/><circle cx="18.5" cy="12" r=".6"/>'),
    plus: svgIcon('<path d="M12 5v14M5 12h14"/>'),
    close: svgIcon('<path d="M6 6l12 12M18 6L6 18"/>', 14),
    prev: svgIcon('<path d="M14.5 6l-6 6 6 6"/>', 14),
    next: svgIcon('<path d="M9.5 6l6 6-6 6"/>', 14),
    again: svgIcon('<path d="M20 12a8 8 0 1 1-2.5-5.8M20 4v5h-5"/>'),
    undo: svgIcon('<path d="M9 7l-4.5 4.5L9 16"/><path d="M4.5 11.5H14a5 5 0 0 1 0 10h-3"/>'),
    text: svgIcon('<path d="M5 6h14M12 6v13M9 19h6"/>', 15),
    image: svgIcon('<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 16l4.5-4.5 4 4 3-3L20 16"/>', 15),
    video: svgIcon('<rect x="3.5" y="5.5" width="17" height="13" rx="2"/><path d="M10.5 9.5v5l4-2.5z"/>', 15),
    writer: svgIcon('<path d="M12 4v16M4 12h16M6.5 6.5l11 11M17.5 6.5l-11 11"/>', 15),
    gen: svgIcon('<path d="M12 3.5l1.9 5.1 5.1 1.9-5.1 1.9L12 17.5l-1.9-5.1L5 10.5l5.1-1.9z"/>', 15),
    comfy: svgIcon('<rect x="3.5" y="4" width="7" height="6" rx="1.5"/><rect x="13.5" y="14" width="7" height="6" rx="1.5"/><path d="M10.5 7h3a2 2 0 0 1 2 2v5"/>', 15),
    note: svgIcon('<path d="M6 4h12v11l-5 5H6z"/><path d="M13 20v-5h5"/>', 15),
  };
  // Port types are told apart by SHAPE: text circle, image square, video diamond, audio triangle.
  const PORT_SHAPES = {
    text: '<circle cx="5" cy="5" r="3.6"/>',
    image: '<rect x="1.5" y="1.5" width="7" height="7" rx="1"/>',
    video: '<polygon points="5,0.8 9.2,5 5,9.2 0.8,5"/>',
    audio: '<polygon points="5,1.2 9.2,8.6 0.8,8.6"/>',
  };
  const portSvg = (type) => `<svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true">${PORT_SHAPES[type] || PORT_SHAPES.text}</svg>`;

  // ------------------------------------------------------------------ node types
  const TYPES = {
    genImage: { title: "Generate image", icon: I.gen, group: "Generate", blurb: "Any connected image model, ComfyUI included", width: 300,
      inputs: [{ id: "prompt", type: "text", label: "Prompt" }, { id: "image", type: "image", label: "References", multi: true }],
      outputs: [{ id: "image", type: "image", label: "Image" }], defaults: { model: "", aspect: "", count: 1 } },
    genVideo: { title: "Generate video", icon: I.video, group: "Generate", blurb: "Text or image to video, any connected video model", width: 300,
      inputs: [{ id: "prompt", type: "text", label: "Prompt" }, { id: "image", type: "image", label: "Start" }, { id: "video", type: "video", label: "Videos", multi: true }, { id: "audio", type: "audio", label: "Audio", multi: true }],
      outputs: [{ id: "video", type: "video", label: "Video" }], defaults: { model: "", aspect: "16:9", mode: "" } },
    image: { title: "Image", icon: I.image, group: "Inputs", blurb: "A picture from your canvas or computer", width: 240,
      inputs: [], outputs: [{ id: "image", type: "image", label: "Image" }], defaults: { src: "", name: "", assetId: "" } },
    video: { title: "Video", icon: I.video, group: "Inputs", blurb: "A clip from your canvas or computer", width: 240,
      inputs: [], outputs: [{ id: "video", type: "video", label: "Video" }], defaults: { src: "", name: "", assetId: "", sourceFile: "" } },
    prompt: { title: "Prompt", icon: I.text, group: "Inputs", blurb: "Your words, sent to a writer or a generator", width: 260,
      inputs: [], outputs: [{ id: "text", type: "text", label: "Text" }], defaults: { text: "" } },
    writer: { title: "Prompt writer", icon: I.writer, group: "AI", blurb: "Your LLM turns ideas and references into one strong prompt", width: 280,
      inputs: [{ id: "text", type: "text", label: "Ideas", multi: true }, { id: "image", type: "image", label: "References", multi: true }],
      outputs: [{ id: "text", type: "text", label: "Prompt" }], defaults: { instruction: "" } },
    comfy: { title: "ComfyUI workflow", icon: I.comfy, group: "AI", blurb: "Run one of your local ComfyUI workflows", width: 280,
      inputs: [{ id: "prompt", type: "text", label: "Prompt" }, { id: "image", type: "image", label: "Image" }],
      outputs: [{ id: "media", type: "image", label: "Result" }], defaults: { workflowId: "" } },
    note: { title: "Note", icon: I.note, group: "Other", blurb: "A sticky note for yourself", width: 220,
      inputs: [], outputs: [], defaults: { text: "" } },
  };
  const RUNNABLE = new Set(["writer", "genImage", "genVideo", "comfy"]);
  const GENERATORS = new Set(["genImage", "genVideo", "comfy"]);
  const INSPECTED = new Set(["writer", "genImage", "genVideo", "comfy", "image", "video"]);
  const MEDIA = new Set(["image", "video"]);
  const MODE_LABEL = { text: "Text", first: "First frame", firstlast: "First + last", refs: "References" };
  const INSPECT_TITLE = { writer: "Prompt writer", genImage: "Image", genVideo: "Video", comfy: "ComfyUI", image: "Image", video: "Video" };
  const PORT_TOP = 24, PORT_GAP = 26;

  // ------------------------------------------------------------------ state (single source of truth; React re-reads it)
  let graph = { nodes: [], edges: [], lineage: [], hidden: [], col: null, view: null };
  let projectId = null;
  let loaded = false;
  let selected = new Set();
  let inspecting = null; // opens on a click (not a drag); closes when its node is deselected
  let selectedEdge = null;
  let clipboard = null;
  let saveTimer = null;
  let running = false;
  let wiring = null;
  let chatDrag = null;
  let epoch = 0;
  let flowKey = 0;
  let needFit = false;
  let lastSig = "";
  let emptyPolls = 0;
  let catalogSignature = "";
  let RF = null;
  let A = null;
  let S = null;
  const fadeIds = new Set();
  const afterLoad = [];
  const els = {};
  const uiApi = {};
  const contentL = new Set(), flowL = new Set();
  let selAssetSig = "";
  // Canvas assets behind the selected image/video nodes: the chat panel uses them as its references.
  const selectedAssetIds = () => [...new Set([...selected].map((id) => nodeById(id)).filter((node) => node && MEDIA.has(node.type) && node.data.assetId && A?.findAsset(node.data.assetId)).map((node) => node.data.assetId))];
  const notify = () => {
    contentL.forEach((fn) => fn()); flowL.forEach((fn) => fn());
    const sig = selectedAssetIds().join(",");
    if (sig !== selAssetSig) { selAssetSig = sig; window.dispatchEvent(new CustomEvent("aicanvas:nodes-selection")); }
  };
  const notifyFlow = () => flowL.forEach((fn) => fn());
  const rfCache = new Map();

  const nodeById = (id) => graph.nodes.find((node) => node.id === id);
  const assetOf = (node) => (node?.data?.assetId && A ? A.findAsset(node.data.assetId) : null);
  const notesOf = (asset) => {
    if (!asset) return [];
    if (asset.type === "video") return String(asset.videoInstruction || "").trim() ? [String(asset.videoInstruction).trim()] : [];
    return (asset.annotations || []).map((item) => String(item.rawInstruction || "").trim()).filter(Boolean);
  };

  // ------------------------------------------------------------------ persistence (graph.json in the project folder)
  const storageKey = (id) => `aiCanvasNodes:${id}`;
  function apply(saved) {
    const ok = saved && Array.isArray(saved.nodes);
    graph = { nodes: ok ? saved.nodes : [], edges: ok ? saved.edges || [] : [], lineage: ok ? saved.lineage || [] : [], hidden: ok ? saved.hidden || [] : [], col: ok ? saved.col || null : null, view: null };
    const v = ok ? saved.view : null; // old format: {panX,panY,scale}
    if (v && Number.isFinite(v.zoom)) graph.view = { x: v.x || 0, y: v.y || 0, zoom: v.zoom };
    else if (v && Number.isFinite(v.scale)) graph.view = { x: v.panX || 0, y: v.panY || 0, zoom: v.scale };
    graph.nodes.forEach((node) => {
      if (node.status === "running") node.status = "stale";
      node.x = Number(node.x) || 0; node.y = Number(node.y) || 0;
      delete node._m;
    });
    selected = new Set(); selectedEdge = null;
    rfCache.clear(); undoStack.length = 0; redoStack.length = 0;
    flowKey += 1; needFit = !graph.view; lastSig = "";
    notify();
  }
  function load(id) {
    projectId = id; loaded = false;
    let local = null;
    try { local = JSON.parse(localStorage.getItem(storageKey(id)) || "null"); } catch { local = null; }
    const done = (data) => {
      if (projectId !== id) return;
      apply(data); loaded = true;
      syncAssets(true);
      afterLoad.splice(0).forEach((fn) => fn());
      setTimeout(maybeFit, 220);
    };
    if (id === "none") { apply(null); return; } // no project yet: stay "not loaded" so the empty state never flashes
    if (!window.ProjectData) { done(local); return; }
    window.ProjectData.load(id, "graph").then((remote) => {
      if (projectId !== id) return;
      if (remote && Array.isArray(remote.nodes)) {
        done(remote);
        try { localStorage.removeItem(storageKey(id)); } catch { /* private */ }
      } else {
        done(local);
        if (local && Array.isArray(local.nodes)) save();
      }
    });
  }
  const serialize = () => ({
    nodes: graph.nodes.map((node) => ({ ...node })), edges: graph.edges, lineage: graph.lineage, hidden: graph.hidden, col: graph.col, view: graph.view,
  });
  function writeNow() {
    clearTimeout(saveTimer); saveTimer = null;
    if (!projectId || !loaded) return;
    const data = serialize();
    if (window.ProjectData && projectId !== "none") { window.ProjectData.save(projectId, "graph", data); return; }
    try { localStorage.setItem(storageKey(projectId), JSON.stringify(data)); } catch { /* full */ }
  }
  function save() { if (!loaded) return; clearTimeout(saveTimer); saveTimer = setTimeout(writeNow, 300); }
  window.addEventListener("beforeunload", () => { if (saveTimer) writeNow(); });
  window.addEventListener("aicanvas:runs", () => { try { notify(); } catch { /* not mounted yet */ } });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden" && saveTimer) writeNow(); });

  // ------------------------------------------------------------------ undo / redo (snapshots of nodes + wires)
  const undoStack = [], redoStack = [];
  let lastUndoKey = "", lastUndoAt = 0;
  const snapshot = () => JSON.stringify({ nodes: graph.nodes, edges: graph.edges, lineage: graph.lineage, hidden: graph.hidden });
  function pushUndo(key = "") {
    const now = Date.now();
    if (key && key === lastUndoKey && now - lastUndoAt < 900) { lastUndoAt = now; return; }
    lastUndoKey = key; lastUndoAt = now;
    undoStack.push(snapshot());
    if (undoStack.length > 60) undoStack.shift();
    redoStack.length = 0;
  }
  function restore(text) {
    const s = JSON.parse(text);
    const current = new Map(graph.nodes.map((node) => [node.id, node]));
    graph.nodes = s.nodes.map((node) => {
      const c = current.get(node.id);
      return c ? { ...node, out: c.out, history: c.history, sel: c.sel, meta: c.meta, status: c.status, error: c.error } : node;
    });
    graph.edges = s.edges || []; graph.lineage = s.lineage || []; graph.hidden = s.hidden || [];
    const ids = new Set(graph.nodes.map((node) => node.id));
    selected = new Set([...selected].filter((id) => ids.has(id))); selectedEdge = null;
    epoch += 1; lastUndoKey = "";
    save(); notify();
  }
  function undo() { if (!undoStack.length) return; redoStack.push(snapshot()); restore(undoStack.pop()); }
  function redo() { if (!redoStack.length) return; undoStack.push(snapshot()); restore(redoStack.pop()); }

  // ------------------------------------------------------------------ model-aware schema (GenParams does the heavy lifting)
  function modelEntry(kind, value) {
    if (!S || !value || value === "auto") return null;
    return S.catalogFor(kind).find((entry) => entry.id === value) || null;
  }
  const kindOf = (node) => (node.type === "genImage" ? "image" : "video");
  function schemaFor(node) {
    const kind = kindOf(node);
    const chosen = modelEntry(kind, node.data.model);
    const entry = chosen || null;
    const opts = { auto: false };
    const s = GP().caps(entry, kind, opts);
    s.opts = opts; s.chosen = chosen;
    return s;
  }
  function modeOf(node) {
    if (node.data.mode) return node.data.mode;
    const to = graph.edges.filter((edge) => edge.to.node === node.id).map((edge) => edge.to.port);
    if (to.includes("video")) return "refs";
    return to.includes("image") ? "first" : "text";
  }
  function effectiveMode(node, s = schemaFor(node)) {
    const mode = modeOf(node);
    return s.modes.includes(mode) ? mode : s.modes[0] || "text";
  }
  function portsOf(node) {
    const def = TYPES[node.type];
    if (!S || (node.type !== "genVideo" && node.type !== "genImage")) return { inputs: def.inputs, outputs: def.outputs };
    const s = schemaFor(node);
    const inputs = [{ id: "prompt", type: "text", label: "Prompt" }];
    if (node.type === "genImage") {
      if (s.imagesMax > 0) inputs.push({ id: "image", type: "image", label: "References", multi: true, max: s.imagesMax });
    } else {
      const mode = effectiveMode(node, s);
      if (mode === "first" || mode === "firstlast") inputs.push({ id: "image", type: "image", label: "Start" });
      if (mode === "firstlast") inputs.push({ id: "end", type: "image", label: "End" });
      if (mode === "refs") {
        inputs.push({ id: "image", type: "image", label: "References", multi: true, max: s.imagesMax || 16 });
        if (s.videos) inputs.push({ id: "video", type: "video", label: "Videos", multi: true });
        if (s.audios) inputs.push({ id: "audio", type: "audio", label: "Audio", multi: true });
      }
    }
    return { inputs, outputs: def.outputs };
  }
  // The values a generator will actually send (every control falls back to something valid for the model).
  function effectiveOptions(node, s = schemaFor(node)) {
    return GP().toOptions(s.entry, node.data, effectiveMode(node, s), s.kind, s.opts);
  }
  const summaryOf = (node) => {
    if (node.type === "writer") return S?.writerName?.() || "";
    if (node.type === "comfy") return (S?.comfyWorkflows() || []).find((item) => item.id === node.data.workflowId)?.name || "Choose a workflow";
    if (node.type !== "genImage" && node.type !== "genVideo") return "";
    const s = schemaFor(node);
    return GP().summary(s.entry, { ...node.data, mode: effectiveMode(node, s) }, s.kind, s.opts);
  };
  function modelLabel(node) {
    if (node.type === "writer") return S?.writerName?.() || "";
    if (node.type === "comfy") return "ComfyUI";
    if (node.type !== "genImage" && node.type !== "genVideo") return "";
    const kind = kindOf(node);
    const chosen = modelEntry(kind, node.data.model);
    if (chosen) return S?.prettyModelName?.(chosen) || chosen.label;
    return node.data.model && node.data.model !== "auto" ? String(node.data.model).replace(/^[^:]+:/, "") : "Select model";
  }

  // ------------------------------------------------------------------ graph helpers
  const portDef = (node, side, portId) => portsOf(node)[side === "in" ? "inputs" : "outputs"].find((port) => port.id === portId);
  const incoming = (node, portId) => graph.edges.filter((edge) => edge.to.node === node.id && (!portId || edge.to.port === portId));
  const outgoing = (node) => graph.edges.filter((edge) => edge.from.node === node.id);
  function outputType(node, portId) {
    if (node.type === "comfy") {
      const workflow = (S?.comfyWorkflows() || []).find((item) => item.id === node.data.workflowId);
      return workflow?.kind === "video" ? "video" : "image";
    }
    return portDef(node, "out", portId)?.type;
  }
  function addNode(type, x, y, data = {}) {
    const def = TYPES[type];
    const node = { id: uid("n"), type, x: snap16(x), y: snap16(y), data: { ...structuredClone(def.defaults), ...data }, out: {}, status: "idle" };
    graph.nodes.push(node);
    save();
    return node;
  }
  function createsCycle(fromId, toId) {
    const stack = [toId], seen = new Set();
    while (stack.length) {
      const id = stack.pop();
      if (id === fromId) return true;
      if (seen.has(id)) continue;
      seen.add(id);
      graph.edges.filter((edge) => edge.from.node === id).forEach((edge) => stack.push(edge.to.node));
    }
    return false;
  }
  function markStale(node, seen = new Set()) {
    if (!node || seen.has(node.id)) return;
    seen.add(node.id);
    if (RUNNABLE.has(node.type) && node.status === "done") node.status = "stale";
    outgoing(node).forEach((edge) => markStale(nodeById(edge.to.node), seen));
  }
  function canConnect(from, to, { quiet = true } = {}) {
    const source = nodeById(from.node), target = nodeById(to.node);
    if (!source || !target || source.id === target.id) return false;
    const inDef = portDef(target, "in", to.port);
    if (!inDef || outputType(source, from.port) !== inDef.type) return false;
    if (createsCycle(source.id, target.id)) { if (!quiet) S?.toast("That would make a loop", { timeout: 1800 }); return false; }
    return true;
  }
  function connect(from, to) {
    if (!canConnect(from, to, { quiet: false })) return false;
    const target = nodeById(to.node);
    const inDef = portDef(target, "in", to.port);
    if (graph.edges.some((edge) => edge.from.node === from.node && edge.from.port === from.port && edge.to.node === to.node && edge.to.port === to.port)) return false;
    if (inDef.multi && inDef.max && incoming(target, to.port).length >= inDef.max) { S?.toast(`This model takes up to ${inDef.max} reference${inDef.max === 1 ? "" : "s"}`, { timeout: 2200 }); return false; }
    pushUndo();
    if (!inDef.multi) graph.edges = graph.edges.filter((edge) => !(edge.to.node === target.id && edge.to.port === to.port));
    graph.edges.push({ id: uid("e"), from: { node: from.node, port: from.port }, to: { node: to.node, port: to.port } });
    markStale(target);
    save(); notify();
    return true;
  }
  // Connect all compatible selected nodes (e.g. Prompt + multiple Images) to a target node in one drag.
  function connectBatchToTarget(sourceIds, targetId, primaryEdge = null) {
    const target = nodeById(targetId);
    if (!target) return 0;
    const ordered = [...new Set(sourceIds)]
      .filter((id) => id && id !== targetId && nodeById(id))
      .map((id) => nodeById(id))
      .sort((a, b) => (a.y - b.y) || (a.x - b.x));
    if (!ordered.length) return 0;
    pushUndo();
    let added = 0;
    const addOne = (fromId, fromPort, toPort) => {
      if (!canConnect({ node: fromId, port: fromPort }, { node: target.id, port: toPort }, { quiet: true })) return false;
      if (graph.edges.some((e) => e.from.node === fromId && e.from.port === fromPort && e.to.node === target.id && e.to.port === toPort)) return false;
      const def = portDef(target, "in", toPort);
      if (!def) return false;
      if (!def.multi) graph.edges = graph.edges.filter((e) => !(e.to.node === target.id && e.to.port === toPort));
      else if (def.max && incoming(target, toPort).length >= def.max) return false;
      graph.edges.push({ id: uid("e"), from: { node: fromId, port: fromPort }, to: { node: target.id, port: toPort } });
      added += 1;
      return true;
    };
    const doneSources = new Set();
    if (primaryEdge?.from?.node && primaryEdge?.from?.port && primaryEdge?.to?.port) {
      if (addOne(primaryEdge.from.node, primaryEdge.from.port, primaryEdge.to.port)) doneSources.add(primaryEdge.from.node);
    }
    for (const src of ordered) {
      if (doneSources.has(src.id)) continue;
      const outs = portsOf(src).outputs || [];
      for (const out of outs) {
        const fits = (portsOf(target).inputs || []).filter((p) => p.type === out.type && canConnect({ node: src.id, port: out.id }, { node: target.id, port: p.id }, { quiet: true }));
        const eligible = fits.filter((p) => !incoming(target, p.id).length || (p.multi && (!p.max || incoming(target, p.id).length < p.max)));
        const openFirst = [...eligible.filter((p) => !incoming(target, p.id).length), ...eligible.filter((p) => incoming(target, p.id).length > 0)];
        if (openFirst.length && addOne(src.id, out.id, openFirst[0].id)) {
          doneSources.add(src.id);
          break;
        }
      }
    }
    if (added > 0) {
      markStale(target);
      save();
      notify();
      if (added > 1) S?.toast?.(`Connected ${added} nodes to ${TYPES[target.type]?.title || "node"}`, { timeout: 1800 });
    }
    return added;
  }
  // A wire dropped anywhere on a node connects to the first port that takes it (an empty one first).
  function dropWireOnNode(w, targetId) {
    const target = nodeById(targetId);
    if (!target || target.id === w.node) return false;
    if (w.side === "out") {
      const batch = w.selected?.length > 1 ? w.selected : (selected.has(w.node) && selected.size > 1 ? [...selected] : null);
      if (batch) {
        const ordered = [w.node, ...batch.filter((id) => id !== w.node)];
        if (connectBatchToTarget(ordered, targetId) > 0) return true;
      }
    } else if (w.side === "in") {
      if (selected.has(targetId) && selected.size > 1) {
        const ordered = [targetId, ...[...selected].filter((id) => id !== targetId)];
        if (connectBatchToTarget(ordered, w.node) > 0) return true;
      }
    }
    const { inputs, outputs } = portsOf(target);
    if (w.side === "out") {
      const fits = (inputs || []).filter((port) => port.type === w.type && canConnect({ node: w.node, port: w.port }, { node: target.id, port: port.id }));
      const open = fits.filter((port) => !incoming(target, port.id).length || (port.multi && (!port.max || incoming(target, port.id).length < port.max)));
      for (const port of [...open, ...fits.filter((port) => !open.includes(port))]) if (connect({ node: w.node, port: w.port }, { node: target.id, port: port.id })) return true;
    } else {
      for (const port of outputs || []) {
        if (outputType(target, port.id) === w.type && connect({ node: target.id, port: port.id }, { node: w.node, port: w.port })) return true;
      }
    }
    S?.toast(`${TYPES[target.type]?.title || "This node"} doesn't take ${w.type === "text" ? "text" : `a ${w.type}`} here`, { timeout: 1800 });
    return false;
  }
  // Delete nodes. A media node bound to a canvas asset is only hidden from the graph (the asset stays on the canvas).
  function removeNodes(ids) {
    if (!ids.size) return;
    pushUndo();
    let hid = 0;
    graph.nodes.filter((node) => ids.has(node.id)).forEach((node) => {
      const id = node.data?.assetId;
      if (MEDIA.has(node.type) && id && A?.findAsset(id) && !graph.nodes.some((other) => !ids.has(other.id) && other.data?.assetId === id) && !graph.hidden.includes(id)) { graph.hidden.push(id); hid += 1; }
    });
    graph.edges.filter((edge) => ids.has(edge.from.node)).forEach((edge) => markStale(nodeById(edge.to.node)));
    graph.nodes = graph.nodes.filter((node) => !ids.has(node.id));
    graph.edges = graph.edges.filter((edge) => !ids.has(edge.from.node) && !ids.has(edge.to.node));
    graph.lineage = graph.lineage.filter((link) => !ids.has(link.from) && !ids.has(link.to));
    selected = new Set(); selectedEdge = null;
    save(); notify();
    if (hid) S?.toast("Still on canvas", { timeout: 5000, action: { label: "Undo", run: undo } });
  }
  // After a model or mode change: wires into ports that no longer exist (or beyond the reference limit) are removed
  // (the caller pushed an undo snapshot first).
  function reconcilePorts(node) {
    const ports = portsOf(node).inputs;
    const dropped = [];
    ports.forEach((port) => { if (port.max) dropped.push(...incoming(node, port.id).slice(port.max)); });
    dropped.push(...graph.edges.filter((edge) => edge.to.node === node.id && !ports.some((port) => port.id === edge.to.port)));
    if (!dropped.length) return;
    graph.edges = graph.edges.filter((edge) => !dropped.includes(edge));
    markStale(node);
    S?.toast(`${dropped.length} connection${dropped.length === 1 ? "" : "s"} removed`, { timeout: 7000, action: { label: "Undo", run: undo } });
  }
  function applyModel(node, value) {
    pushUndo();
    const kind = kindOf(node);
    const before = modeOf(node);
    node.data.model = value;
    const s = schemaFor(node);
    Object.assign(node.data, GP().normalize(s.entry, { ...node.data, mode: before }, kind, s.opts), { model: value });
    reconcilePorts(node); markStale(node); save(); notify();
  }
  function duplicate(source = null, offset = 32) {
    const picked = source || { nodes: structuredClone(graph.nodes.filter((node) => selected.has(node.id))), edges: structuredClone(graph.edges.filter((edge) => selected.has(edge.from.node) && selected.has(edge.to.node))) };
    if (!picked.nodes.length) return;
    pushUndo();
    const map = new Map();
    picked.nodes.forEach((node) => {
      const copy = { ...structuredClone(node), id: uid("n"), x: snap16(node.x + offset), y: snap16(node.y + offset), status: RUNNABLE.has(node.type) && node.status === "done" ? "done" : "idle" };
      map.set(node.id, copy.id);
      graph.nodes.push(copy);
    });
    picked.edges.forEach((edge) => graph.edges.push({ id: uid("e"), from: { ...edge.from, node: map.get(edge.from.node) }, to: { ...edge.to, node: map.get(edge.to.node) } }));
    selected = new Set(map.values());
    save(); notify();
  }

  // ------------------------------------------------------------------ outputs & history
  const hasOut = (node) => Boolean(node.out && Object.values(node.out).some((value) => (Array.isArray(value) ? value.length : value)));
  function historyOf(node) {
    if (!Array.isArray(node.history)) { node.history = hasOut(node) ? [{ out: node.out, meta: node.meta || "" }] : []; node.sel = node.history.length - 1; }
    return node.history;
  }
  function pushHistory(node) {
    const list = historyOf(node);
    list.push({ out: structuredClone(node.out || {}), meta: node.meta || "", at: Date.now() });
    node.history = list.slice(-30);
    node.sel = node.history.length - 1;
  }
  function stepHistory(node, delta) {
    const list = historyOf(node);
    const next = clamp((node.sel ?? list.length - 1) + delta, 0, list.length - 1);
    if (!list.length || next === node.sel) return;
    node.sel = next; node.out = structuredClone(list[next].out); node.meta = list[next].meta;
    outgoing(node).forEach((edge) => markStale(nodeById(edge.to.node)));
    fadeIds.add(node.id);
    save(); notify();
  }

  // ------------------------------------------------------------------ values flowing through wires
  function valuesOf(node, portId) {
    const out = node.out?.[portId];
    if (node.type === "prompt") return node.data.text.trim() ? [node.data.text.trim()] : [];
    if (MEDIA.has(node.type)) {
      const asset = assetOf(node);
      const src = asset?.src || node.data.src;
      return src ? [{ src, name: asset?.name || node.data.name, assetId: node.data.assetId, sourceFile: asset?.sourceFile || node.data.sourceFile, notes: notesOf(asset).join("; ") }] : [];
    }
    return Array.isArray(out) ? out : out ? [out] : [];
  }
  function inputValues(node, portId) {
    return incoming(node, portId).flatMap((edge) => {
      const source = nodeById(edge.from.node);
      return source ? valuesOf(source, edge.from.port) : [];
    });
  }

  // ------------------------------------------------------------------ canvas <-> nodes sync
  const mediaSize = (asset) => {
    const ratio = clamp((asset?.naturalWidth || asset?.width || 1) / (asset?.naturalHeight || asset?.height || 1), 0.67, 2.2);
    return { w: 240, h: Math.round(240 / ratio) };
  };
  function makeMediaNode(asset, x, y) {
    const type = asset.type === "video" ? "video" : "image";
    const node = { id: uid("n"), type, x: snap16(x), y: snap16(y), data: { src: asset.src, name: asset.name || "", assetId: asset.id, sourceFile: asset.sourceFile || "" }, out: {}, status: "idle" };
    graph.nodes.push(node);
    return node;
  }
  // New canvas media lands in a tidy column left of everything else in the graph.
  function columnSpot(asset) {
    if (!graph.col) {
      const minX = graph.nodes.length ? Math.min(...graph.nodes.map((node) => node.x)) : 304;
      graph.col = { x: snap16(minX - 304), y: 0 };
    }
    const { h } = mediaSize(asset);
    if (graph.col.y > 1400) graph.col = { x: graph.col.x - 304, y: 0 };
    const spot = { x: graph.col.x, y: graph.col.y };
    graph.col.y = snap16(graph.col.y + h + 48);
    return spot;
  }
  function resolveRecipeModel(kind, recipe) {
    if (!recipe) return "";
    const direct = modelEntry(kind, recipe.model) || modelEntry(kind, recipe.modelId);
    if (direct) return direct.id;
    const list = S?.catalogFor?.(kind) || [];
    const byName = list.find((e) => e.label === recipe.modelLabel || e.label === recipe.model || e.model === recipe.model);
    return byName ? byName.id : "";
  }
  function recipeForAsset(asset) {
    if (!asset) return null;
    let r = null;
    try { r = window.AICanvasRuns?.recipeFor?.(asset.id) || null; } catch { r = null; }
    const g = asset.generation || null;
    if (!r && !g) return null;
    return {
      kind: r?.kind || g?.kind || (asset.type === "video" ? "video" : "image"),
      prompt: r?.prompt || g?.prompt || "",
      model: r?.model || g?.modelId || g?.model || "",
      modelLabel: r?.modelLabel || g?.model || "",
      params: r?.params || g?.params || {},
      mode: r?.mode || g?.mode || "",
      referenceAssetIds: (r?.referenceAssetIds && r.referenceAssetIds.length ? r.referenceAssetIds : g?.referenceAssetIds) || [],
      runId: r?.runId || g?.runId || "",
    };
  }
  function buildGeneratedPipeline(asset, existingNode, bound) {
    const recipe = recipeForAsset(asset);
    if (!recipe) return false;
    const refs = [...new Set((recipe.referenceAssetIds || []).filter((id) => id && id !== asset.id && A.findAsset(id)))];
    if (!recipe.prompt && !refs.length && !recipe.model && !recipe.modelLabel) return false;
    const kind = recipe.kind === "video" || asset.type === "video" ? "video" : "image";
    const genType = kind === "video" ? "genVideo" : "genImage";
    const refNodes = [];
    for (const id of refs) {
      let node = bound.get(id);
      if (!node) {
        const refAsset = A.findAsset(id);
        if (!refAsset || (refAsset.type !== "image" && refAsset.type !== "video")) continue;
        if (graph.hidden.includes(id)) graph.hidden = graph.hidden.filter((h) => h !== id);
        const spot = columnSpot(refAsset);
        node = makeMediaNode(refAsset, spot.x, spot.y);
        bound.set(id, node);
      }
      refNodes.push(node);
    }
    const baseX = refNodes.length
      ? snap16(Math.max(...refNodes.map((n) => n.x + mediaSize(assetOf(n)).w)) + 96)
      : 320;
    let baseY = refNodes.length ? snap16(Math.min(...refNodes.map((n) => n.y))) : 0;
    const genX = snap16(baseX + TYPES.prompt.width + 96);
    const busyAt = (x, y, w, h) => graph.nodes.some((n) => {
      if (MEDIA.has(n.type)) return false;
      const nw = TYPES[n.type]?.width || 280;
      return x < n.x + nw + 32 && x + w + 32 > n.x && y < n.y + 260 && y + h + 32 > n.y;
    });
    while (busyAt(baseX, baseY, TYPES.prompt.width, 180) || busyAt(genX, baseY, TYPES[genType].width, 260)) {
      baseY = snap16(baseY + 320);
    }
    const promptNode = addNode("prompt", baseX, baseY, { text: recipe.prompt || "" });
    const genData = {
      model: resolveRecipeModel(kind, recipe),
      ...paramsToData(recipe.params),
      fromRunId: recipe.runId || asset.generation?.runId || asset.id,
    };
    const gen = addNode(genType, genX, baseY, genData);
    const imgRefs = refNodes.filter((n) => n.type === "image");
    const vidRefs = refNodes.filter((n) => n.type === "video");
    if (kind === "video") {
      const s = schemaFor(gen);
      let mode = recipe.mode && s.modes.includes(recipe.mode) ? recipe.mode : "";
      if (!mode) {
        if (vidRefs.length && s.modes.includes("refs")) mode = "refs";
        else if (imgRefs.length > 2 && s.modes.includes("refs")) mode = "refs";
        else if (imgRefs.length === 2) mode = s.modes.includes("firstlast") ? "firstlast" : s.modes.includes("refs") ? "refs" : s.modes.includes("first") ? "first" : "";
        else if (imgRefs.length === 1) mode = s.modes.includes("first") ? "first" : "";
      }
      if (mode) gen.data.mode = mode;
    }
    const wire = (fromNode, fromPort, toNode, toPort) => {
      if (graph.edges.some((e) => e.from.node === fromNode.id && e.from.port === fromPort && e.to.node === toNode.id && e.to.port === toPort)) return true;
      if (!canConnect({ node: fromNode.id, port: fromPort }, { node: toNode.id, port: toPort }, { quiet: true })) return false;
      const def = portDef(toNode, "in", toPort);
      if (def && !def.multi) graph.edges = graph.edges.filter((e) => !(e.to.node === toNode.id && e.to.port === toPort));
      else if (def?.multi && def.max && incoming(toNode, toPort).length >= def.max) return false;
      graph.edges.push({ id: uid("e"), from: { node: fromNode.id, port: fromPort }, to: { node: toNode.id, port: toPort } });
      return true;
    };
    wire(promptNode, "text", gen, "prompt");
    const vMode = kind === "video" ? effectiveMode(gen) : "refs";
    imgRefs.forEach((n, index) => {
      const toPort = kind === "video" && vMode === "firstlast" && index === 1 ? "end" : "image";
      wire(n, "image", gen, toPort);
    });
    vidRefs.forEach((n) => wire(n, "video", gen, "video"));
    gen.status = "done";
    gen.stale = false;
    gen.meta = recipe.modelLabel || modelLabel(gen);
    gen.out = { [kind]: { src: asset.src, name: asset.name || "", assetId: asset.id, sourceFile: asset.sourceFile || "", model: recipe.modelLabel || "" } };
    linkResult(gen, asset.id, 0);
    const outNode = graph.nodes.find((item) => MEDIA.has(item.type) && item.data.assetId === asset.id);
    if (outNode) {
      outNode.data.pipelineBuilt = true;
      bound.set(asset.id, outNode);
    }
    return true;
  }
  const assetSig = () => (A.state.assets || []).map((a) => `${a.id}|${a.type}|${(a.src || "").length}|${a.name || ""}|${(a.annotations || []).map((n) => (n.rawInstruction || "").length).join(",")}|${(a.videoInstruction || "").length}`).join(";");
  function syncAssets(force = false) {
    if (!loaded || !A || A.state.currentProject?.id !== projectId && projectId !== "none") return;
    const sig = `${assetSig()}#${graph.hidden.length}#${graph.nodes.length}`;
    if (!force && sig === lastSig) return;
    const assets = (A.state.assets || []).filter((asset) => asset.type === "image" || asset.type === "video");
    const live = new Map(assets.map((asset) => [asset.id, asset]));
    emptyPolls = assets.length ? 0 : emptyPolls + 1;
    let changed = false, structural = false;
    // assets removed from the canvas -> their nodes go (guard: an empty list right after load might just be loading)
    if (assets.length || emptyPolls >= 3) {
      const gone = new Set(graph.nodes.filter((node) => MEDIA.has(node.type) && node.data.assetId && !live.has(node.data.assetId)).map((node) => node.id));
      if (gone.size) {
        graph.nodes = graph.nodes.filter((node) => !gone.has(node.id));
        graph.edges = graph.edges.filter((edge) => !gone.has(edge.from.node) && !gone.has(edge.to.node));
        graph.lineage = graph.lineage.filter((link) => !gone.has(link.from) && !gone.has(link.to));
        selected = new Set([...selected].filter((id) => !gone.has(id)));
        changed = structural = true;
      }
      const hidden = graph.hidden.filter((id) => live.has(id));
      if (hidden.length !== graph.hidden.length) { graph.hidden = hidden; structural = true; }
    }
    const bound = new Map();
    graph.nodes.forEach((node) => { if (MEDIA.has(node.type) && node.data.assetId) bound.set(node.data.assetId, node); });
    // Pass 1: sync plain input/reference media assets first so generated pipelines can wire to them cleanly.
    assets.forEach((asset) => {
      if (asset.generation) return;
      const node = bound.get(asset.id);
      if (node) {
        if (node.data.src !== asset.src || node.data.name !== (asset.name || "")) { node.data.src = asset.src; node.data.name = asset.name || ""; node.data.sourceFile = asset.sourceFile || ""; changed = true; }
      } else if (!graph.hidden.includes(asset.id)) {
        const spot = columnSpot(asset);
        const made = makeMediaNode(asset, spot.x, spot.y);
        bound.set(asset.id, made);
        changed = structural = true;
      }
    });
    // Pass 2: sync generated assets and auto-build their connected node pipeline when first appearing in Node view.
    let builtPipeline = false;
    assets.forEach((asset) => {
      if (!asset.generation) return;
      const node = bound.get(asset.id);
      if (node) {
        if (node.data.src !== asset.src || node.data.name !== (asset.name || "")) { node.data.src = asset.src; node.data.name = asset.name || ""; node.data.sourceFile = asset.sourceFile || ""; changed = true; }
      }
      if (graph.hidden.includes(asset.id)) return;
      const runKey = asset.generation?.runId || "";
      const hasLineage = node && graph.lineage.some((link) => link.to === node.id);
      const hasRunGen = runKey && graph.nodes.some((n) => n.data?.fromRunId === runKey);
      if (!node?.data?.pipelineBuilt && !hasLineage && !hasRunGen) {
        if (buildGeneratedPipeline(asset, node, bound)) {
          changed = structural = builtPipeline = true;
          return;
        }
      }
      if (!bound.has(asset.id)) {
        const spot = columnSpot(asset);
        const made = makeMediaNode(asset, spot.x, spot.y);
        bound.set(asset.id, made);
        changed = structural = true;
      }
    });
    lastSig = `${assetSig()}#${graph.hidden.length}#${graph.nodes.length}`;
    if (structural) save();
    if (builtPipeline) { needFit = true; maybeFit(); }
    notify(); // also refreshes notes badges
  }
  function showAllMedia() {
    pushUndo();
    graph.hidden = [];
    syncAssets(true); save();
    S?.toast("Showing all canvas media", { timeout: 1600 });
  }
  // A generator's result becomes a media node to its right, linked by a visible dashed lineage edge.
  function linkResult(gen, assetId, index = 0) {
    const asset = assetId ? A.findAsset(assetId) : null;
    if (!asset) return;
    const kids = graph.lineage.filter((link) => link.from === gen.id).length;
    const { h } = mediaSize(asset);
    const x = snap16(gen.x + (TYPES[gen.type].width || 300) + 112);
    let y = snap16(gen.y + (kids || index) * (h + 32));
    while (graph.nodes.some((item) => item.id !== gen.id && item.data?.assetId !== assetId && Math.abs(item.x - x) < 40 && Math.abs(item.y - y) < 40)) {
      y = snap16(y + h + 32);
    }
    let node = graph.nodes.find((item) => MEDIA.has(item.type) && item.data.assetId === assetId);
    if (node) { node.x = x; node.y = y; } else node = makeMediaNode(asset, x, y);
    graph.hidden = graph.hidden.filter((id) => id !== assetId);
    if (!graph.lineage.some((link) => link.from === gen.id && link.to === node.id)) graph.lineage.push({ id: uid("l"), from: gen.id, to: node.id });
    lastSig = "";
    save();
    notify();
  }
  function maybeFit() { if (needFit && loaded && els.view && !els.view.hidden && graph.nodes.length) { needFit = false; fitView(); } }
  function whenLoaded(fn) { if (loaded) fn(); else afterLoad.push(fn); }
  function centerOn(node, zoom = 1) {
    if (!node || !RF) return;
    const size = node.type === "image" || node.type === "video" ? mediaSize(assetOf(node)) : { w: TYPES[node.type].width, h: 160 };
    RF.setCenter(node.x + size.w / 2, node.y + size.h / 2, { zoom, duration: 300 });
  }
  function openAsset(assetId) {
    setView("nodes");
    whenLoaded(() => {
      if (graph.hidden.includes(assetId)) { graph.hidden = graph.hidden.filter((id) => id !== assetId); }
      syncAssets(true);
      const node = graph.nodes.find((item) => MEDIA.has(item.type) && item.data.assetId === assetId);
      if (!node) return;
      selected = new Set([node.id]); inspecting = node.id; selectedEdge = null; notify();
      setTimeout(() => centerOn(node, Math.max(RF?.getZoom?.() || 1, 0.8)), 120);
    });
  }
  const paramsToData = (p = {}) => {
    const d = {};
    const pick = (...keys) => { for (const key of keys) if (p[key] !== undefined && p[key] !== null && p[key] !== "") return p[key]; return undefined; };
    const aspect = pick("aspectRatio", "aspect_ratio", "aspect"); if (aspect !== undefined) d.aspect = aspect === "adaptive" ? "" : aspect;
    const resolution = pick("resolution"); if (resolution !== undefined) d.resolution = resolution;
    const duration = pick("duration"); if (duration !== undefined) d.duration = Number(duration);
    const audio = pick("generateAudio", "generate_audio", "audio"); if (audio !== undefined) d.audio = audio === true;
    const seed = pick("seed"); if (seed !== undefined) { d.seed = Number(seed); d.seedFixed = true; }
    const negative = pick("negativePrompt", "negative_prompt", "negative"); if (negative !== undefined) d.negative = String(negative);
    const quality = pick("quality"); if (quality !== undefined) d.quality = quality;
    const n = pick("n", "count"); if (n !== undefined) d.count = Number(n);
    return d;
  }
  // Remix: rebuild the recipe of an asset as a graph (prompt -> generator <- reference media nodes) and select the generator.
  function remix(assetId) {
    setView("nodes");
    whenLoaded(() => {
      const asset = A.findAsset(assetId);
      if (!asset) return;
      let recipe = null;
      try { recipe = window.AICanvasRuns?.recipeFor?.(assetId) || null; } catch { recipe = null; }
      if (!recipe) {
        const g = asset.generation || {};
        recipe = { kind: asset.type === "video" ? "video" : "image", prompt: g.prompt || "", model: g.model || "", params: {}, mode: "", referenceAssetIds: [] };
      }
      const kind = recipe.kind === "video" ? "video" : "image";
      pushUndo();
      graph.hidden = graph.hidden.filter((id) => id !== assetId && !(recipe.referenceAssetIds || []).includes(id));
      syncAssets(true);
      const boxes = graph.nodes.filter((node) => !MEDIA.has(node.type) || !node.data.assetId || true);
      const right = boxes.length ? Math.max(...boxes.map((node) => node.x + (TYPES[node.type]?.width || 280))) : 0;
      const top = boxes.length ? Math.min(...boxes.map((node) => node.y)) : 0;
      const ox = snap16(right + 128), oy = snap16(top);
      const prompt = addNode("prompt", ox, oy, { text: recipe.prompt || "" });
      const data = { model: resolveRecipeModel(kind, recipe), ...paramsToData(recipe.params) };
      if (recipe.mode) data.mode = recipe.mode;
      const gen = addNode(kind === "video" ? "genVideo" : "genImage", ox + 384, oy, data);
      const refs = [...new Set((recipe.referenceAssetIds || []).filter((id) => A.findAsset(id)))];
      if (!refs.length) refs.push(assetId);
      if (kind === "video" && !recipe.mode) {
        const s = schemaFor(gen);
        gen.data.mode = s.modes.includes("first") ? "first" : "text";
      }
      connect({ node: prompt.id, port: "text" }, { node: gen.id, port: "prompt" });
      let y = oy;
      refs.forEach((id, index) => {
        const ref = A.findAsset(id);
        if (!ref || (ref.type !== "image" && ref.type !== "video")) return;
        let node = graph.nodes.find((item) => MEDIA.has(item.type) && item.data.assetId === id);
        if (!node) { node = makeMediaNode(ref, ox - 288, y); y += mediaSize(ref).h + 32; }
        const ports = portsOf(gen).inputs;
        const gen_mode = kind === "video" ? effectiveMode(gen) : "refs";
        let port = ports.find((p) => p.type === (ref.type === "video" ? "video" : "image") && (p.id === "image" || p.id === "video"));
        if (kind === "video" && gen_mode === "firstlast" && index === 1) port = ports.find((p) => p.id === "end");
        if (port) connect({ node: node.id, port: ref.type === "video" ? "video" : "image" }, { node: gen.id, port: port.id });
      });
      selected = new Set([gen.id]); inspecting = gen.id; selectedEdge = null;
      save(); notify();
      setTimeout(() => fitTo([{ id: prompt.id }, { id: gen.id }, ...refs.map((id) => graph.nodes.find((item) => item.data?.assetId === id)).filter(Boolean).map((node) => ({ id: node.id }))], 350), 120);
    });
  }

  // ------------------------------------------------------------------ running
  // Stop support: each runNode gets a token; stopping drops it, so a late result is ignored.
  const runTokens = new Map(); // nodeId -> token
  const nodeRunIds = new Map(); // nodeId -> Set of server run ids
  const nodeDrafts = new Map(); // nodeId -> { id, controller }
  let halted = false;
  const stoppedErr = () => window.AICanvasRuns?.stoppedError?.() || Object.assign(new Error("Stopped"), { stopped: true });
  const isStopped = (error) => error && (error.stopped || error.name === "StoppedError" || error.name === "AbortError");
  function stopNode(node) {
    if (!node) return;
    runTokens.delete(node.id);
    const draft = nodeDrafts.get(node.id);
    if (draft) {
      nodeDrafts.delete(node.id);
      draft.controller.abort();
      fetch(`/api/draft/${encodeURIComponent(draft.id)}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      }).catch(() => {});
    }
    const ids = [...(nodeRunIds.get(node.id) || [])];
    ids.forEach((id) => window.AICanvasRuns?.stop?.(id));
    if (!ids.length) S?.toast?.("Stopped", { timeout: 1500 });
    if (node.status === "running") node.status = "idle";
    node.error = "";
    notify();
  }
  function stopEverything() {
    halted = true;
    graph.nodes.forEach((node) => { if (node.status === "running" || node.status === "queued") stopNode(node); });
    window.AICanvasRuns?.stopAll?.();
    graph.nodes.forEach((node) => { if (node.status === "queued") node.status = "idle"; });
    notify();
  }
  async function runNode(node, chain = new Set()) {
    if (!node || chain.has(node.id) || halted) return;
    chain.add(node.id);
    for (const edge of incoming(node)) {
      const source = nodeById(edge.from.node);
      if (source && RUNNABLE.has(source.type) && source.status !== "done") { await runNode(source, chain); if (source.status === "idle") return; /* stopped upstream */ }
    }
    if (!RUNNABLE.has(node.type)) return;
    node.status = "running"; node.error = ""; node.startedAt = Date.now();
    const token = {};
    runTokens.set(node.id, token);
    const current = () => runTokens.get(node.id) === token;
    notify();
    try {
      if (node.type === "writer") await runWriter(node);
      else if (node.type === "genImage") await runGenerate(node, "image");
      else if (node.type === "genVideo") await runGenerate(node, "video");
      else if (node.type === "comfy") await runComfy(node);
      if (!current()) return; // stopped while it was finishing
      node.status = "done";
      pushHistory(node);
      fadeIds.add(node.id);
      outgoing(node).forEach((edge) => markStale(nodeById(edge.to.node)));
    } catch (error) {
      if (!current() || isStopped(error)) {
        if (current()) { node.status = "idle"; node.error = ""; }
        return; // a stop is quiet: back to idle, no error
      }
      node.status = "error";
      node.error = S?.humanError ? S.humanError(error.message) : error.message;
      throw error;
    } finally {
      if (current()) { runTokens.delete(node.id); node.finishedAt = Date.now(); }
      save(); notify();
    }
  }
  async function runFrom(node) {
    if (running) return;
    halted = false;
    running = true; notify();
    try { await runNode(node); } catch { /* shown on the node */ } finally { running = false; notify(); }
  }
  async function runAll() {
    if (running) return;
    const sinks = graph.nodes.filter((node) => RUNNABLE.has(node.type) && !outgoing(node).some((edge) => RUNNABLE.has(nodeById(edge.to.node)?.type)));
    if (!sinks.length) { S?.toast("Add a writer or generator node to run", { timeout: 2200 }); return; }
    halted = false;
    running = true;
    graph.nodes.forEach((node) => { if (RUNNABLE.has(node.type) && node.status !== "done") node.status = "queued"; });
    notify();
    let failed = 0;
    for (const sink of sinks) {
      try { await runNode(sink); } catch { failed += 1; }
    }
    graph.nodes.forEach((node) => { if (node.status === "queued") node.status = "idle"; });
    running = false; notify();
    if (halted) return;
    S?.toast(failed ? `${failed} branch${failed === 1 ? "" : "es"} didn't finish` : "Workflow finished", { tone: failed ? "error" : "success", timeout: 2600 });
  }
  async function runSelected() {
    const picked = graph.nodes.filter((node) => selected.has(node.id) && RUNNABLE.has(node.type));
    if (!picked.length) { S?.toast("Select a node to run", { timeout: 1600 }); return; }
    if (running) return;
    halted = false;
    running = true; notify();
    for (const node of picked) { try { await runNode(node); } catch { /* shown on the node */ } }
    running = false; notify();
  }
  function rerunAll() {
    graph.nodes.forEach((node) => { if (RUNNABLE.has(node.type)) node.status = "stale"; });
    runAll();
  }
  async function imageDataUrls(items, max = 16) {
    const out = [];
    for (const item of items.slice(0, max)) {
      try { out.push(await S.compactImage(item.src, 2048)); } catch { /* skip unreadable */ }
    }
    return out;
  }
  async function runWriter(node) {
    if (!S.writerReady()) throw new Error("Choose a prompt writer in Settings first.");
    const ideas = inputValues(node, "text");
    const images = inputValues(node, "image");
    const objective = [node.data.instruction.trim(), ...ideas].filter(Boolean).join("\n\n") || "Write the strongest prompt for these references.";
    const kept = images.slice(0, 16);
    const urls = await imageDataUrls(kept);
    const references = urls.map((url, index) => ({ filename: `Image ${index + 1}`, instruction: kept[index]?.notes || "Use as a reference for the prompt.", imageDataUrl: url }));
    const draftId = `draft-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
    const controller = new AbortController();
    nodeDrafts.set(node.id, { id: draftId, controller });
    try {
      const response = await fetch("/api/draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({ ...A.draftPayloadBase(), draftId, objective, references }),
      });
      const result = await response.json().catch(() => ({}));
      if (controller.signal.aborted || result.cancelled) throw stoppedErr();
      if (!response.ok) throw new Error(result.error || "The prompt writer didn't answer.");
      const prompt = String(result.finalPrompt || "").trim();
      if (!prompt) throw new Error("The prompt writer returned nothing.");
      node.out = { text: prompt };
      node.meta = result.model || S.writerName();
    } catch (error) {
      if (controller.signal.aborted || isStopped(error)) throw stoppedErr();
      throw error;
    } finally {
      if (nodeDrafts.get(node.id)?.id === draftId) nodeDrafts.delete(node.id);
    }
  }
  async function placeResult(media, generation) {
    try {
      const asset = await S.placeMedia(media, generation ? { generation } : {});
      return asset?.id || "";
    } catch { return ""; }
  }
  async function runGenerate(node, kind) {
    const project = A.state.currentProject;
    if (!project?.id) throw new Error("Open a project first.");
    const s = schemaFor(node);
    const mode = kind === "video" ? effectiveMode(node, s) : "refs";
    const prompt = inputValues(node, "prompt").join("\n\n").trim() || String(node.data.prompt || "").trim();
    let images = [], videos = [], endItem = null;
    if (kind === "image") images = inputValues(node, "image").slice(0, s.imagesMax || 0);
    else if (mode === "first" || mode === "firstlast") images = inputValues(node, "image").slice(0, 1);
    else if (mode === "refs") {
      images = inputValues(node, "image").slice(0, s.imagesMax || 16);
      const vidMax = s.videosMax !== undefined ? s.videosMax : (s.videos ? 3 : 0);
      videos = vidMax > 0 ? inputValues(node, "video").slice(0, vidMax) : [];
    }
    if (mode === "firstlast") endItem = inputValues(node, "end")[0] || null;
    if ((mode === "first" || mode === "firstlast") && !images.length) throw new Error("Connect a Start frame first.");
    if (mode === "firstlast" && !endItem) throw new Error("Connect an End frame, or switch to First frame.");
    if (!prompt && !images.length && !videos.length) throw new Error("Connect a Prompt (or a reference image) first.");
    const entry = modelEntry(kind, node.data.model);
    if (!entry) throw new Error("Select a model on this node before running.");
    const references = (await imageDataUrls(images)).map((url, index) => ({ name: `Image ${index + 1}`, imageDataUrl: url }));
    const endImage = endItem ? (await imageDataUrls([endItem]))[0] || "" : "";
    const videoReferences = videos.filter((item) => item.sourceFile).map((item) => ({ sourceFile: item.sourceFile, name: item.name }));
    // Region notes on a reference travel with it as its instruction.
    const noteLines = [...images.map((item, i) => item.notes && `Image ${i + 1}: ${item.notes}`), ...videos.map((item, i) => item.notes && `Video ${i + 1}: ${item.notes}`)].filter(Boolean);
    const sentPrompt = noteLines.length ? `${prompt}${prompt ? "\n\n" : ""}Reference notes:\n${noteLines.map((line) => `- ${line}`).join("\n")}` : prompt;
    const count = kind === "image" ? GP().count(s.entry, node.data, kind) : 1;
    const base = effectiveOptions(node, s);
    const results = [];
    const token = runTokens.get(node.id);
    const alive = () => runTokens.get(node.id) === token;
    const ids = nodeRunIds.get(node.id) || new Set();
    nodeRunIds.set(node.id, ids);
    const jobs = Array.from({ length: count }, async (_, index) => {
      const isComfy = entry?.provider === "comfyui";
      const options = { ...base };
      if (options.seed !== undefined) options.seed += index;
      if (!alive()) throw stoppedErr();
      const runId = `nrun-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}${index}`;
      const live = window.AICanvasRuns?.begin?.(runId, { local: isComfy });
      ids.add(runId);
      try {
        if (live) live.requested = true;
        const loras = isComfy ? ((node.data.loras || []).length ? node.data.loras : (S?.getComfyLoras?.() || [])) : [];
        const response = await fetch(isComfy ? `/api/projects/${encodeURIComponent(project.id)}/comfy/run` : `/api/projects/${encodeURIComponent(project.id)}/generate`, {
          method: "POST", headers: { "Content-Type": "application/json" }, signal: live?.controller.signal,
          body: JSON.stringify(isComfy
            ? { workflowId: entry.workflowId, prompt: sentPrompt, references, videoReferences, loras, aspectRatio: node.data.aspect || "", runId }
            : { kind, prompt: sentPrompt, references, videoReferences, model: entry.id, aspectRatio: options.aspectRatio || "", options, runId,
                ...(endImage ? { endImage } : {}) }) });
        const result = await response.json().catch(() => ({}));
        if (result.cancelled || live?.stopped || !alive()) throw stoppedErr();
        if (!response.ok) throw new Error(result.error || `Generation failed (${response.status})`);
        results.push({ media: result.media, src: result.media.src, name: result.media.name, sourceFile: result.media.sourceFile, model: result.modelLabel, runId });
      } finally {
        ids.delete(runId);
        window.AICanvasRuns?.end?.(runId);
      }
    });
    const settled = await Promise.allSettled(jobs);
    if (!alive()) throw stoppedErr();
    if (!results.length) {
      const reasons = settled.filter((item) => item.status === "rejected").map((item) => item.reason);
      throw (reasons.find((reason) => !isStopped(reason)) || reasons[0] || new Error("Nothing came back."));
    }
    // Place one at a time so each result gets its own free spot on the canvas, then link it in the graph.
    for (const [index, item] of results.entries()) {
      item.assetId = await placeResult(item.media, { prompt: sentPrompt, model: item.model, runId: item.runId, takeId: item.runId });
      delete item.media;
      linkResult(node, item.assetId, index);
    }
    node.out = { [kind]: results };
    node.meta = results[0].model || entry?.label || "Auto";
  }
  async function runComfy(node) {
    const project = A.state.currentProject;
    if (!project?.id) throw new Error("Open a project first.");
    if (!node.data.workflowId) throw new Error("Choose a ComfyUI workflow on this node.");
    const prompt = inputValues(node, "prompt").join("\n\n").trim() || String(node.data.prompt || "").trim();
    const references = (await imageDataUrls(inputValues(node, "image"))).map((url, index) => ({ name: `Image ${index + 1}`, imageDataUrl: url }));
    const token = runTokens.get(node.id);
    if (runTokens.get(node.id) !== token || halted) throw stoppedErr();
    const runId = `nrun-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
    const live = window.AICanvasRuns?.begin?.(runId, { local: true });
    const ids = nodeRunIds.get(node.id) || new Set();
    nodeRunIds.set(node.id, ids);
    ids.add(runId);
    let result;
    try {
      if (live) live.requested = true;
      const loras = (node.data.loras || []).length ? node.data.loras : (S?.getComfyLoras?.() || []);
      const response = await fetch(`/api/projects/${encodeURIComponent(project.id)}/comfy/run`, { method: "POST", headers: { "Content-Type": "application/json" }, signal: live?.controller.signal,
        body: JSON.stringify({ workflowId: node.data.workflowId, prompt, references, videoReferences: [], loras, runId }) });
      result = await response.json().catch(() => ({}));
      if (result.cancelled || live?.stopped || runTokens.get(node.id) !== token) throw stoppedErr();
      if (!response.ok) throw new Error(result.error || "ComfyUI didn't finish.");
    } finally {
      ids.delete(runId);
      window.AICanvasRuns?.end?.(runId);
    }
    const assetId = await placeResult(result.media, { prompt, model: result.modelLabel || "ComfyUI", runId, takeId: runId });
    linkResult(node, assetId);
    node.out = { media: [{ src: result.media.src, name: result.media.name, sourceFile: result.media.sourceFile, assetId, kind: result.media.kind }] };
    node.meta = result.modelLabel || "ComfyUI";
  }

  // ------------------------------------------------------------------ templates
  const TEMPLATES = [
    { id: "t2i", title: "Text to image", build: (x, y) => {
      const p = addNode("prompt", x, y + 40, { text: "A ceramic vase on a sunlit table, soft morning light, editorial product photo" });
      const g = addNode("genImage", x + 384, y, { count: 2 });
      connect({ node: p.id, port: "text" }, { node: g.id, port: "prompt" });
    } },
    { id: "refs", title: "References → writer → image", build: (x, y) => {
      const i1 = addNode("image", x, y), i2 = addNode("image", x, y + 304);
      const w = addNode("writer", x + 384, y + 80, { instruction: "Combine the product from the first image with the mood of the second." });
      const g = addNode("genImage", x + 768, y + 64);
      connect({ node: i1.id, port: "image" }, { node: w.id, port: "image" });
      connect({ node: i2.id, port: "image" }, { node: w.id, port: "image" });
      connect({ node: w.id, port: "text" }, { node: g.id, port: "prompt" });
      connect({ node: i1.id, port: "image" }, { node: g.id, port: "image" });
    } },
    { id: "i2v", title: "Image to video", build: (x, y) => {
      const p = addNode("prompt", x, y + 40, { text: "A lighthouse on a cliff at dusk, cinematic" });
      const g = addNode("genImage", x + 384, y);
      const m = addNode("prompt", x + 384, y + 336, { text: "Slow push-in, waves crashing, light beam sweeping" });
      const v = addNode("genVideo", x + 768, y + 80, { mode: "first" });
      connect({ node: p.id, port: "text" }, { node: g.id, port: "prompt" });
      connect({ node: g.id, port: "image" }, { node: v.id, port: "image" });
      connect({ node: m.id, port: "text" }, { node: v.id, port: "prompt" });
    } },
  ];
  function useTemplate(id) {
    const right = graph.nodes.length ? Math.max(...graph.nodes.map((node) => node.x + 300)) + 128 : 0;
    const top = graph.nodes.length ? Math.min(...graph.nodes.map((node) => node.y)) : 0;
    pushUndo();
    TEMPLATES.find((template) => template.id === id)?.build(snap16(right), snap16(top));
    save(); notify();
    setTimeout(fitView, 80);
  }
  // Chat "Use": hand a prompt (and the media it cites) to the graph. Reuses what this card made before, else the selected
  // Prompt / generator, else builds Prompt -> generator left to right. One undo step; repeat Use never duplicates wires.
  function usePrompt(text, { assetIds = [], kind = "image", messageId = "" } = {}) {
    text = String(text || "").trim();
    if (!text || !A) return null;
    const isVideo = kind === "video";
    const genType = isVideo ? "genVideo" : "genImage";
    pushUndo();
    const chosen = [...selected].map((id) => nodeById(id)).filter(Boolean);
    // Media nodes: unhide and make sure each asset has its node.
    const wanted = [...new Set(assetIds)].filter((id) => { const a = A.findAsset(id); return a && (a.type === "image" || a.type === "video"); });
    const missing = new Set(assetIds).size - wanted.length;
    graph.hidden = graph.hidden.filter((id) => !wanted.includes(id));
    const preBound = new Set(graph.nodes.filter((n) => MEDIA.has(n.type) && n.data.assetId).map((n) => n.data.assetId));
    syncAssets(true);
    const mediaNodes = wanted.map((id) => graph.nodes.find((n) => MEDIA.has(n.type) && n.data.assetId === id)).filter(Boolean);
    const created = new Set();
    const sizeOf = (n) => (MEDIA.has(n.type) ? mediaSize(assetOf(n)) : { w: TYPES[n.type].width || 280, h: n.type === "prompt" ? 200 : 220 });
    const free = (x, y, w, h) => {
      const hit = (py) => graph.nodes.some((o) => { const s = sizeOf(o); return x < o.x + s.w + 24 && x + w + 24 > o.x && py < o.y + s.h + 24 && py + h + 24 > o.y; });
      let py = snap16(y), guard = 0;
      while (hit(py) && guard++ < 200) py += 16;
      return py;
    };
    // Nearest free spot going right or down (flow reads left → right), so new nodes stay beside what they use.
    const freeAt = (x, y, w, h) => {
      const hit = (px, py) => graph.nodes.some((o) => { const s = sizeOf(o); return px < o.x + s.w + 24 && px + w + 24 > o.x && py < o.y + s.h + 24 && py + h + 24 > o.y; });
      x = snap16(x); y = snap16(y);
      for (let k = 0; k < 160; k++) {
        if (!hit(x + 16 * k, y)) return { x: x + 16 * k, y };
        if (!hit(x, y + 16 * k)) return { x, y: y + 16 * k };
      }
      return { x, y };
    };
    // Prompt node.
    let prompt = (messageId && graph.nodes.find((n) => n.type === "prompt" && n.data.fromMessage === messageId)) || null;
    const promptsSel = chosen.filter((n) => n.type === "prompt");
    if (!prompt && promptsSel.length === 1 && chosen.length === 1) prompt = promptsSel[0];
    // Generator.
    const selGens = chosen.filter((n) => n.type === genType);
    let gen = selGens.length === 1 ? selGens[0] : null;
    if (!gen && prompt) {
      gen = outgoing(prompt).map((e) => (e.to.port === "prompt" ? nodeById(e.to.node) : null)).find((n) => n && n.type === genType) || null;
    }
    const nodesRight = graph.nodes.length ? Math.max(...graph.nodes.map((n) => n.x + sizeOf(n).w)) : 0;
    const nodesTop = graph.nodes.length ? Math.min(...graph.nodes.map((n) => n.y)) : 0;
    if (!prompt) {
      // Sit next to what it uses: the generator, else the media nodes already on the graph, else past everything.
      const anchors = mediaNodes.filter((n) => preBound.has(n.data.assetId));
      const px = gen ? gen.x - 336 : anchors.length ? snap16(Math.max(...anchors.map((n) => n.x + sizeOf(n).w)) + 96) : snap16(nodesRight + 512);
      const py = gen ? gen.y : anchors.length ? Math.min(...anchors.map((n) => n.y)) : nodesTop;
      const spot = freeAt(px, py, TYPES.prompt.width, 200);
      prompt = addNode("prompt", spot.x, spot.y, { text, fromMessage: messageId });
      created.add(prompt.id);
    } else { prompt.data.text = text; if (messageId) prompt.data.fromMessage = messageId; markStale(prompt); }
    if (!gen) {
      const gx = prompt.x + TYPES.prompt.width + 96;
      const spot = freeAt(gx, prompt.y, TYPES[genType].width, 260);
      gen = addNode(genType, spot.x, spot.y, {});
      created.add(gen.id);
    }
    // Wires. Mode first (video), because the model decides which ports exist.
    const wire = (fromNode, fromPort, toNode, toPort, { replace = false } = {}) => {
      if (graph.edges.some((e) => e.from.node === fromNode.id && e.from.port === fromPort && e.to.node === toNode.id && e.to.port === toPort)) return true;
      if (!canConnect({ node: fromNode.id, port: fromPort }, { node: toNode.id, port: toPort })) return false;
      const def = portDef(toNode, "in", toPort);
      if (replace || !def.multi) graph.edges = graph.edges.filter((e) => !(e.to.node === toNode.id && e.to.port === toPort));
      else if (def.max && incoming(toNode, toPort).length >= def.max) return false;
      graph.edges.push({ id: uid("e"), from: { node: fromNode.id, port: fromPort }, to: { node: toNode.id, port: toPort } });
      markStale(toNode);
      return true;
    };
    const imgs = mediaNodes.filter((n) => n.type === "image");
    const vids = mediaNodes.filter((n) => n.type === "video");
    const s = schemaFor(gen, imgs.length > 0);
    let trimmed = 0, wired = 0;
    let imgTargets = [], vidTargets = [];
    if (isVideo) {
      let mode = "";
      if (vids.length && s.modes.includes("refs") && s.videos) mode = "refs";
      else if (imgs.length === 1) mode = s.modes.includes("first") ? "first" : "";
      else if (imgs.length === 2) mode = s.modes.includes("firstlast") ? "firstlast" : s.modes.includes("refs") ? "refs" : s.modes.includes("first") ? "first" : "";
      else if (imgs.length > 2) mode = s.modes.includes("refs") ? "refs" : s.modes.includes("first") ? "first" : "";
      if (mode) gen.data.mode = mode;
      const mode2 = mode ? effectiveMode(gen, s) : null;
      if (mode2 === "first") imgTargets = imgs.slice(0, 1).map((n) => [n, "image"]);
      else if (mode2 === "firstlast") imgTargets = imgs.slice(0, 2).map((n, i) => [n, i ? "end" : "image"]);
      else if (mode2 === "refs") { imgTargets = imgs.slice(0, s.imagesMax || 16).map((n) => [n, "image"]); if (s.videos) vidTargets = vids.map((n) => [n, "video"]); }
      trimmed = imgs.length + vids.length - imgTargets.length - vidTargets.length;
    } else {
      const max = s.imagesMax > 0 ? s.imagesMax : 0;
      imgTargets = imgs.slice(0, max).map((n) => [n, "image"]);
      trimmed = imgs.length - imgTargets.length; // videos are not references for image models; the caller already filters
    }
    if (wire(prompt, "text", gen, "prompt", { replace: true })) wired += 1;
    // Media nodes that did not exist yet come in a column left of the prompt; reused nodes never move.
    let colY = prompt.y;
    for (const n of mediaNodes.filter((m) => !preBound.has(m.data.assetId))) {
      const size = sizeOf(n), x = snap16(prompt.x - 360);
      n.x = x; n.y = free(x, colY, size.w, size.h); colY = n.y + size.h + 24;
    }
    for (const [n, port] of [...imgTargets, ...vidTargets]) if (wire(n, port === "video" ? "video" : "image", gen, port)) wired += 1;
    selected = new Set([gen.id]); inspecting = gen.id; selectedEdge = null;
    save(); notify();
    const frame = [prompt, gen, ...imgTargets.map(([n]) => n), ...vidTargets.map(([n]) => n)].map((n) => ({ id: n.id }));
    setTimeout(() => fitTo(frame, 350), 120);
    return { promptNodeId: prompt.id, generatorId: gen.id, wired, trimmed: Math.max(0, trimmed), missing };
  }
  // Fit inside the part of the editor that isn't covered by the side panel.
  function fitPad(base = 48) {
    const flow = els.view?.getBoundingClientRect();
    const panel = document.getElementById("panel");
    const pr = panel && !panel.hidden && panel.offsetWidth ? panel.getBoundingClientRect() : null;
    const covered = flow && pr && pr.left < flow.right && pr.right > flow.left ? Math.max(0, flow.right - pr.left) : 0;
    return { top: `${base + 56}px`, bottom: `${base}px`, left: `${base}px`, right: `${base + covered}px` };
  }
  function fitTo(nodes, duration = 300) {
    try { RF?.fitView?.({ padding: fitPad(), duration, maxZoom: 1, ...(nodes ? { nodes } : {}) }); }
    catch { RF?.fitView?.({ padding: 0.2, duration, maxZoom: 1, ...(nodes ? { nodes } : {}) }); }
  }
  function fitView() { fitTo(null, 250); }

  // ================================================================== React UI
  const R = X?.React;
  const h = R?.createElement;
  const { useState, useEffect, useRef, useLayoutEffect } = R || {};
  const memo = R ? R.memo : (component) => component;
  function useContent() {
    const [, set] = useState(0);
    useEffect(() => { const fn = () => set((v) => v + 1); contentL.add(fn); return () => contentL.delete(fn); }, []);
  }
  const rel = (clientX, clientY) => { const r = els.view.getBoundingClientRect(); return { x: clientX - r.left, y: clientY - r.top }; };
  const locate = (assetId) => {
    const asset = assetId && A.findAsset(assetId);
    if (asset) { setView("canvas"); setTimeout(() => A.focusCanvasAsset(asset), 60); }
  };
  const icon = (html) => h("span", { className: "ico", dangerouslySetInnerHTML: { __html: html } });
  const stop = (event) => event.stopPropagation();

  // ---- media
  function Vid({ src }) {
    return h("video", { src: `${src}#t=0.1`, muted: true, loop: true, playsInline: true, preload: "metadata", draggable: false,
      onMouseEnter: (e) => e.currentTarget.play().catch(() => {}), onMouseLeave: (e) => e.currentTarget.pause() });
  }
  function MediaGrid({ items, kind }) {
    if (!items.length) return null;
    return h("div", { className: `node-media${items.length > 1 ? " grid" : ""}` }, items.map((item, index) => ((item.kind || kind) === "video"
      ? h(Vid, { key: index, src: item.src })
      : h("img", { key: index, src: item.src, alt: "", loading: "lazy", decoding: "async", draggable: false, onDoubleClick: () => locate(item.assetId) }))));
  }
  const ratioCss = (value, fallback) => (/^\d+:\d+$/.test(value || "") ? value.replace(":", " / ") : fallback);
  function Placeholder({ node, text }) {
    const s = node.type === "genImage" || node.type === "genVideo" ? schemaFor(node) : null;
    const aspect = s ? effectiveOptions(node, s).aspectRatio : "";
    return h("div", { className: "node-ph", style: { aspectRatio: ratioCss(aspect, node.type === "genVideo" ? "16 / 9" : "1 / 1") } }, h("span", null, text));
  }
  const outKeyOf = (node) => (node.type === "genImage" ? "image" : node.type === "genVideo" ? "video" : "media");

  // ---- handles (ports), shape-coded
  function Port({ node, port, side, index, center }) {
    const type = side === "out" ? outputType(node, port.id) || port.type : port.type;
    const linked = graph.edges.some((edge) => (side === "in" ? edge.to.node === node.id && edge.to.port === port.id : edge.from.node === node.id && edge.from.port === port.id));
    let drop = false;
    if (wiring && wiring.node !== node.id) drop = side === "in" ? wiring.side === "out" && wiring.type === type : wiring.side === "in" && wiring.type === type;
    return h(X.Handle, { type: side === "in" ? "target" : "source", position: side === "in" ? X.Position.Left : X.Position.Right, id: port.id,
      className: `gh gh-${type}${linked ? " linked" : ""}${drop ? " can-drop" : ""}${wiring && !drop && wiring.node !== node.id ? " dim" : ""}`,
      style: center ? undefined : { top: PORT_TOP + index * PORT_GAP }, title: `${port.label}${port.multi ? " (several)" : ""}` },
      h("i", { className: "gh-shape", dangerouslySetInnerHTML: { __html: portSvg(type) } }),
      h("span", { className: "gh-label" }, `${port.label}${port.multi ? " +" : ""}`));
  }

  // ---- node bodies
  function AutoText({ node, placeholder, label }) {
    const ref = useRef(null);
    useLayoutEffect(() => { const el = ref.current; if (el) { el.style.height = "auto"; el.style.height = `${Math.min(160, el.scrollHeight)}px`; } });
    return h("textarea", { ref, className: "nodrag nowheel", rows: 3, value: node.data.text || "", placeholder, "aria-label": label,
      onPointerDown: stop, onMouseDown: stop,
      onKeyDown: (e) => { e.stopPropagation(); if (e.key === "Escape") e.currentTarget.blur(); },
      onChange: (e) => { pushUndo(`text:${node.id}`); node.data.text = e.target.value; markStale(node); save(); notify(); } });
  }
  function MediaBody({ node }) {
    const d = node.data;
    const asset = assetOf(node);
    const src = asset?.src || d.src;
    if (!src) return h("div", { className: "node-ph pick nodrag", onClick: (e) => uiApi.picker?.(node, e.currentTarget) }, h("span", null, node.type === "image" ? "Choose an image" : "Choose a video"));
    const size = mediaSize(asset);
    const notes = notesOf(asset);
    return h("div", { className: "node-media solo-media", style: { aspectRatio: `${size.w} / ${size.h}` } },
      node.type === "video" ? h(Vid, { src: asset?.scrubProxySrc || src }) : h("img", { src, alt: "", loading: "lazy", decoding: "async", draggable: false }),
      asset?.modelSrc ? h("span", { className: "node-badge tl" }, "3D") : null,
      notes.length ? h("span", { className: "node-badge bl", title: notes.join("\n") }, `${notes.length} note${notes.length === 1 ? "" : "s"}`) : null);
  }
  function Body({ node }) {
    const d = node.data;
    switch (node.type) {
      case "prompt": return h(AutoText, { node, placeholder: "Describe the image or video…", label: "Prompt" });
      case "note": return h(AutoText, { node, placeholder: "Write a note…", label: "Note" });
      case "image": case "video": return h(MediaBody, { node });
      case "writer": return node.out?.text ? h("p", { className: "node-text" }, node.out.text) : h("div", { className: "node-ph text" }, h("span", null, "Prompt"));
      case "genImage": case "genVideo": {
        const items = node.out?.[outKeyOf(node)] || [];
        return items.length ? h(MediaGrid, { items, kind: kindOf(node) }) : h(Placeholder, { node, text: summaryOf(node) || "Not run yet" });
      }
      case "comfy": {
        const items = node.out?.media || [];
        if (items.length) return h(MediaGrid, { items, kind: "image" });
        return (S?.comfyWorkflows() || []).length ? h(Placeholder, { node, text: summaryOf(node) })
          : h("div", { className: "node-ph pick nodrag", onClick: () => S?.openSettings("comfy") }, h("span", null, "No workflows yet"));
      }
      default: return null;
    }
  }
  function shortError(message) {
    const text = String(message || "");
    if (/quota|rate.?limit|billing|exceeded|insufficient|balance/i.test(text)) return { text: "This model's quota or balance ran out.", action: "Switch model" };
    if (/api key|unauthori[sz]|needs? a .*key|add a key|connect .* in settings|not connected|sign in|signed in/i.test(text)) return { text: "This model isn't connected.", action: "Connect" };
    if (/prompt first|write a prompt|connect or write a prompt|no prompt/i.test(text)) return { text: "Write a prompt first.", action: "Write" };
    const first = text.split(/(?<=[.!?])\s/)[0];
    return { text: first.length > 110 ? `${first.slice(0, 107)}…` : first, action: "Retry" };
  }
  function switchModel(node) {
    const kind = kindOf(node);
    const current = S.catalogFor(kind).find((entry) => entry.id === node.data.model) || S.autoEntry(kind, false);
    const options = S.catalogFor(kind).filter((entry) => S.isAvailable(entry) && entry.provider !== current?.provider);
    const next = options.find((entry) => entry.provider === "comfyui") || options[0];
    if (!next) { S?.openSettings("connections"); return; }
    applyModel(node, next.id);
    S?.toast(`Switched to ${next.label}`, { timeout: 1800 });
  }
  function ErrorLine({ node }) {
    const e = shortError(node.error);
    const act = (ev) => {
      stop(ev);
      if (e.action === "Switch model") switchModel(node);
      else if (e.action === "Connect") S?.openSettings("connections");
      else if (e.action === "Write") els.view.querySelector(`[data-id="${node.id}"] .node-prompt textarea`)?.focus();
      else runFrom(node);
    };
    return h("div", { className: "node-errline nodrag", title: node.error }, h("span", null, e.text), h("button", { type: "button", onClick: act }, e.action));
  }
  const histBar = (node) => {
    const list = historyOf(node);
    if (list.length < 2) return null;
    const at = clamp(node.sel ?? list.length - 1, 0, list.length - 1);
    return h("span", { className: "hist nodrag" },
      h("button", { type: "button", title: "Earlier run", disabled: at === 0, onClick: (e) => { stop(e); stepHistory(node, -1); } }, icon(I.prev)),
      h("span", null, `${at + 1} / ${list.length}`),
      h("button", { type: "button", title: "Later run", disabled: at === list.length - 1, onClick: (e) => { stop(e); stepHistory(node, 1); } }, icon(I.next)));
  };
  function Pill({ node }) {
    const s = summaryOf(node);
    const runnable = RUNNABLE.has(node.type);
    return h("div", { className: "node-pill nodrag nopan" },
      runnable ? h("button", { type: "button", className: "pill-run", title: "Run this node (Ctrl+Enter)", onClick: (e) => { stop(e); node.status === "running" ? stopNode(node) : runFrom(node); } },
        node.status === "running" ? h("span", { className: "stop-sq", "aria-hidden": "true" }) : icon(I.play), h("span", null, node.status === "running" ? "Stop" : node.status === "done" ? "Run again" : "Run")) : null,
      MEDIA.has(node.type) && node.data.assetId ? h("button", { type: "button", className: "pill-btn", onClick: (e) => { stop(e); locate(node.data.assetId); } }, "On canvas") : null,
      MEDIA.has(node.type) && !node.data.assetId ? h("button", { type: "button", className: "pill-btn", onClick: (e) => { stop(e); uiApi.picker?.(node, e.currentTarget); } }, "Choose") : null,
      s && runnable ? h("span", { className: "pill-meta", title: s }, s) : null,
      histBar(node),
      h("button", { type: "button", className: "pill-btn icon", title: "More", onClick: (e) => { stop(e); uiApi.nodeMenu?.(node, e.currentTarget); } }, icon(I.more)));
  }
  function PromptBox({ node }) {
    const wired = graph.edges.find((edge) => edge.to.node === node.id && edge.to.port === "prompt");
    const [expanded, setExpanded] = useState(false);
    const ref = useRef(null);
    useLayoutEffect(() => {
      const el = ref.current;
      if (el) { el.style.height = "auto"; el.style.height = `${Math.min(96, el.scrollHeight)}px`; }
    });
    if (wired) {
      const from = nodeById(wired.from.node);
      const fromTitle = from?.data.title || TYPES[from?.type]?.title || "node";
      const upstreamText = inputValues(node, "prompt").join("\n\n").trim();
      const emptyHint = from?.type === "writer" ? `Run ${fromTitle} to populate this prompt…` : `Edit text inside ${fromTitle}…`;
      const isLong = upstreamText.length > 120 || upstreamText.split("\n").length > 3;
      const focusUpstream = (e) => {
        stop(e);
        if (!from) return;
        selected = new Set([from.id]); inspecting = from.id; notify();
        centerOn(from, Math.max(RF?.getZoom?.() || 1, 0.9));
      };
      return h("div", { className: "node-prompt is-wired" },
        h("div", { className: "node-prompt-head" },
          h("button", { type: "button", className: "node-prompt-badge node-prompt-jump nodrag", title: `Select & jump to ${fromTitle}`, onPointerDown: stop, onClick: focusUpstream }, `From ${fromTitle} · locked`),
          isLong ? h("button", { type: "button", className: "node-prompt-toggle nodrag", onPointerDown: stop, onClick: (e) => { stop(e); setExpanded((v) => !v); } }, expanded ? "Less" : "Expand") : null),
        upstreamText
          ? h("div", { className: `node-prompt-preview${expanded ? " expanded nowheel nodrag" : ""}`, title: expanded ? "" : upstreamText, onPointerDown: expanded ? stop : undefined }, upstreamText)
          : h("div", { className: "node-prompt-preview empty" }, emptyHint));
    }
    const key = node.type === "writer" ? "instruction" : "prompt";
    return h("div", { className: "node-prompt" }, h("textarea", { ref, className: "nodrag nowheel", rows: 2, value: node.data[key] || "",
      placeholder: node.type === "writer" ? "What should the prompt do?" : node.type === "genVideo" ? "Describe the shot…" : "Describe the image…",
      "aria-label": "Prompt",
      onPointerDown: stop, onMouseDown: stop,
      onKeyDown: (e) => { e.stopPropagation(); if (e.key === "Escape") e.currentTarget.blur(); if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); runFrom(node); } },
      onChange: (e) => { pushUndo(`${key}:${node.id}`); node.data[key] = e.target.value; markStale(node); save(); notify(); } }));
  }
  function RefStrip({ node }) {
    const items = node.type === "comfy" || node.type === "writer" || node.type === "genImage" || node.type === "genVideo"
      ? graph.edges.filter((edge) => edge.to.node === node.id && ["image", "end", "video"].includes(edge.to.port))
        .map((edge) => ({ port: edge.to.port, values: (() => { const src = nodeById(edge.from.node); return src ? valuesOf(src, edge.from.port) : []; })() }))
        .flatMap((group) => group.values.map((value) => ({ ...value, port: group.port })))
      : [];
    if (!items.length) return null;
    const label = (port, index) => (node.type === "genVideo" ? (port === "end" ? "End" : port === "video" ? "Video" : effectiveMode(node, schemaFor(node)) === "refs" ? `Ref ${index + 1}` : "Start") : `${index + 1}`);
    return h("div", { className: "node-refs" }, items.slice(0, 8).map((item, index) => h("span", { key: index, className: "node-ref", title: item.name || "" },
      (item.kind || item.port) === "video" ? h(Vid, { src: item.src }) : h("img", { src: item.src, alt: "", loading: "lazy", decoding: "async", draggable: false }),
      h("b", null, label(item.port, index)))), items.length > 8 ? h("span", { className: "node-ref more" }, `+${items.length - 8}`) : null);
  }
  function NodeLoraPicker({ node }) {
    const available = S?.comfyLoras?.() || [];
    const active = Array.isArray(node.data.loras) ? node.data.loras : [];
    if (!available.length && !active.length) return null;
    return h("div", { className: "node-lora-box" },
      active.length ? h("div", { className: "node-lora-chips" }, active.map((l, idx) =>
        h("span", { key: `${l.name}-${idx}`, className: "node-lora-chip" },
          `${String(l.name).split("/").pop().replace(/\.safetensors$/i, "")} · ${(l.strength ?? 0.8)}`,
          h("button", { type: "button", title: "Remove LoRA", onClick: (e) => { stop(e); pushUndo(); node.data.loras = active.filter((_, i) => i !== idx); markStale(node); save(); notify(); } }, "×")))) : null,
      available.length ? h("select", { value: "", onChange: (e) => {
        const name = e.target.value;
        e.target.value = "";
        if (!name || active.some((x) => x.name === name)) return;
        pushUndo();
        node.data.loras = [...active, { name, strength: 0.8 }];
        markStale(node); save(); notify();
      } }, h("option", { value: "" }, "+ Add LoRA…"), available.map((name) => h("option", { key: name, value: name }, name))) : null);
  }
  function Controls({ node, solo }) {
    if (node.type === "genImage" || node.type === "genVideo") {
      const s = schemaFor(node);
      const isComfy = s?.entry?.provider === "comfyui";
      return solo
        ? h("div", { className: "node-controls nodrag nowheel" }, h(ModelSelect, { node }), h(ParamBox, { node }), isComfy ? h(NodeLoraPicker, { node }) : null)
        : h("div", { className: "node-summary" }, summaryOf(node) || modelLabel(node));
    }
    if (node.type === "comfy") {
      const workflows = S?.comfyWorkflows() || [];
      return workflows.length
        ? h("div", { className: "node-controls nodrag nowheel" },
          h("select", { value: node.data.workflowId || "", onChange: (e) => { pushUndo(); node.data.workflowId = e.target.value; markStale(node); save(); notify(); } },
            h("option", { value: "" }, "Choose a workflow…"), workflows.map((w) => h("option", { key: w.id, value: w.id }, w.name))),
          h(NodeLoraPicker, { node }))
        : null;
    }
    return null;
  }
  function Foot({ node }) {
    const busy = node.status === "running";
    return h("div", { className: "node-foot nodrag" },
      node.type === "genImage" || node.type === "genVideo" ? h(CostHint, { node }) : h("span"),
      histBar(node),
      h("button", { type: "button", className: "node-more", title: "More", onPointerDown: stop, onMouseDown: stop, onClick: (e) => { stop(e); uiApi.nodeMenu?.(node, e.currentTarget); } }, icon(I.more)),
      h("button", { type: "button", className: `node-run${busy ? " is-stop" : ""}`, title: busy ? "Stop this node" : "Run (Ctrl+Enter)", onPointerDown: stop, onMouseDown: stop, onClick: (e) => { stop(e); busy ? stopNode(node) : runFrom(node); } },
        busy ? h("span", { className: "stop-sq", "aria-hidden": "true" }) : icon(node.status === "done" ? I.again : I.play), busy ? "Stop" : node.status === "done" ? "Again" : "Run"));
  }
  const NodeView = memo(function NodeView({ id, selected: isSel }) {
    useContent();
    const node = nodeById(id);
    if (!node) return null;
    const def = TYPES[node.type];
    const ports = portsOf(node);
    const media = MEDIA.has(node.type);
    const solo = selected.size === 1 && selected.has(id);
    const asset = media ? assetOf(node) : null;
    const title = node.data.title || (media && (asset?.name || node.data.name)) || def.title;
    const fade = fadeIds.has(id); if (fade) fadeIds.delete(id);
    const rows = Math.max(ports.inputs.length, ports.outputs.length);
    const runnable = RUNNABLE.has(node.type);
    const accepts = wiring && wiring.node !== node.id && (wiring.side === "out"
      ? (ports.inputs || []).some((port) => port.type === wiring.type)
      : (ports.outputs || []).some((port) => outputType(node, port.id) === wiring.type));
    return h("div", { className: `node node-${node.type} status-${node.status || "idle"}${isSel ? " selected" : ""}${solo ? " solo" : ""}${fade ? " fade" : ""}${accepts ? " accepts" : ""}`, style: { width: node.w || def.width || 280 } },
      isSel && X.NodeResizer ? h(X.NodeResizer, { minWidth: media ? 140 : 220, maxWidth: 820, keepAspectRatio: media, isVisible: true, lineClassName: "nr-line", handleClassName: "nr-handle" }) : null,
      h("div", { className: "node-title" }, h("span", null, title), h("em", null, modelLabel(node))),
      h("div", { className: "node-card", style: { minHeight: rows && !media ? rows * PORT_GAP + 14 : undefined } },
        node.status === "running" ? h("i", { className: "node-dot run", title: "Running" }) : null,
        node.type === "writer" ? null : h(Body, { node }),
        runnable ? h(RefStrip, { node }) : null,
        runnable && node.type !== "comfy" ? h(PromptBox, { node }) : node.type === "comfy" ? h(PromptBox, { node }) : null,
        node.type === "writer" && node.out?.text ? h("p", { className: "node-text out" }, node.out.text) : null,
        runnable ? h(Controls, { node, solo }) : null,
        node.status === "error" && node.error ? h(ErrorLine, { node }) : null,
        runnable ? h(Foot, { node }) : null),
      ports.inputs.map((port, index) => h(Port, { key: `i-${port.id}`, node, port, side: "in", index, center: media })),
      ports.outputs.map((port, index) => h(Port, { key: `o-${port.id}`, node, port, side: "out", index, center: media })),
      GENERATORS.has(node.type) ? h(X.Handle, { type: "source", position: X.Position.Right, id: "lineage", isConnectable: false, className: "gh-hidden" }) : null,
      media ? h(X.Handle, { type: "target", position: X.Position.Left, id: "lineage", isConnectable: false, className: "gh-hidden" }) : null,
      solo && media ? h(Pill, { node }) : null);
  });
  const nodeTypes = Object.fromEntries(Object.keys(TYPES).map((type) => [type, NodeView]));

  // ---- inspector
  const field = (label, inner) => h("div", { className: "insp-field" }, h("span", { className: "micro" }, label), inner);
  function ModelSelect({ node }) {
    const kind = kindOf(node), current = node.data.model && node.data.model !== "auto" ? node.data.model : "";
    const entries = S ? S.catalogFor(kind).filter((entry) => S.isAvailable(entry)) : [];
    const groups = new Map();
    entries.forEach((entry) => {
      const group = entry.provider === "comfyui" ? "ComfyUI (local)" : entry.group || S.connectionName(entry.provider);
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group).push(entry);
    });
    return h("select", { className: "nodrag nowheel", value: current, onChange: (e) => applyModel(node, e.target.value) },
      current && !entries.some((entry) => entry.id === current) ? h("option", { value: current }, `${current.replace(/^[^:]+:/, "")} (not available right now)`) : null,
      h("option", { value: "" }, "Select model…"),
      [...groups.entries()].map(([group, list]) => h("optgroup", { key: group, label: group }, list.map((entry) => {
        const price = window.AICanvasRuns?.pickerPrice?.(entry) || "";
        const title = S?.prettyModelName?.(entry) || entry.label;
        return h("option", { key: entry.id, value: entry.id }, price ? `${title} · ${price}` : title);
      }))));
  }
  // GenParams renders the model-aware controls into this div (no framework); remounted when node/model/undo changes.
  // Live price next to Run (shared AICanvasRuns.quote -> /api/estimate); empty when unknown.
  function CostHint({ node }) {
    const [q, setQ] = useState(null);
    const s = schemaFor(node);
    const mode = effectiveMode(node, s);
    const into = graph.edges.filter((edge) => edge.to.node === node.id);
    const refs = into.filter((edge) => edge.to.port === "image").length;
    const end = into.some((edge) => edge.to.port === "end");
    const sig = JSON.stringify([s.entry?.id, node.data, mode, refs, end]);
    useEffect(() => {
      let live = true;
      const timer = setTimeout(() => {
        window.AICanvasRuns?.quote?.(s.entry, node.data, mode, { kind: s.kind, auto: s.opts.auto, referenceCount: refs, hasEndImage: end, count: node.data.count })
          .then((r) => live && setQ(r)).catch(() => {});
      }, 300);
      return () => { live = false; clearTimeout(timer); };
    }, [sig]);
    return q?.label ? h("span", { className: `insp-cost${q.enough === false ? " warn" : ""}`, title: q.enough === false ? "Not enough VidLab balance" : "Estimated cost of one run" }, q.label) : null;
  }
  function ParamBox({ node }) {
    const ref = useRef(null);
    const s = schemaFor(node);
    const entryId = s.entry?.id || "";
    useEffect(() => {
      const box = ref.current;
      if (!box || !GP()) return undefined;
      const sch = schemaFor(node);
      const handle = GP().render(box, sch.entry, { ...node.data, mode: effectiveMode(node, sch) }, (values, key) => {
        pushUndo(`param:${node.id}:${key}`);
        const modeBefore = node.data.mode;
        const { mode, ...rest } = values;
        Object.assign(node.data, rest);
        if (sch.kind === "video") node.data.mode = mode;
        if (key === "mode" && mode !== modeBefore) reconcilePorts(node);
        markStale(node); save(); notify();
      }, { kind: sch.kind, ...sch.opts });
      return () => handle.destroy();
    }, [node.id, node.data.model, entryId, epoch]);
    return h("div", { className: "nodrag nowheel", ref });
  }
  function OutputRegion({ node }) {
    const items = [];
    if (node.type === "writer") {
      const text = node.out?.text || "";
      if (text) items.push(h("div", { key: "h", className: "insp-out-head" }, histBar(node) || h("span"), h("span", null,
        h("button", { type: "button", className: "link", onClick: () => { navigator.clipboard?.writeText(text); S?.toast("Prompt copied", { timeout: 1200 }); } }, "Copy"),
        h("button", { type: "button", className: "link", onClick: () => {
          A.els.objectiveInput.value = text; A.els.objectiveInput.dispatchEvent(new Event("input", { bubbles: true })); S?.toast("Prompt is in the prompt bar", { timeout: 1600 });
        } }, "Use in prompt bar"))), h("p", { key: "t", className: "insp-text" }, text));
    } else if (!MEDIA.has(node.type)) {
      const list = node.out?.[outKeyOf(node)] || [];
      if (list.length) items.push(h("div", { key: "h", className: "insp-out-head" }, histBar(node) || h("span"), h("span", { className: "meta" }, node.meta || "")),
        h("div", { key: "m", className: "insp-media" }, h(MediaGrid, { items: list, kind: node.type === "genVideo" ? "video" : "image" })));
    }
    if (node.status === "error" && node.error) items.push(h("p", { key: "e", className: "insp-error" }, node.error));
    return h("div", { className: "insp-out" }, items);
  }
  function Inspector() {
    useContent();
    const node = inspecting && selected.has(inspecting) && selected.size === 1 && !selectedEdge ? nodeById(inspecting) : null;
    const open = Boolean(node && INSPECTED.has(node.type));
    let body = null;
    if (open) {
      const d = node.data;
      const asset = MEDIA.has(node.type) ? assetOf(node) : null;
      const parts = [];
      if (node.type === "writer") parts.push(field("Instruction", h("textarea", { className: "nodrag nowheel", rows: 5, placeholder: "What should the prompt do?", value: d.instruction || "",
        onChange: (e) => { pushUndo(`ins:${node.id}`); d.instruction = e.target.value; markStale(node); save(); notify(); } })));
      else if (node.type === "genImage" || node.type === "genVideo") parts.push(field("Model", h(ModelSelect, { node })), h(ParamBox, { node }));
      else if (node.type === "comfy") {
        const workflows = S?.comfyWorkflows() || [];
        parts.push(workflows.length ? field("Workflow", h("select", { className: "nodrag", value: d.workflowId || "", onChange: (e) => { pushUndo(); d.workflowId = e.target.value; markStale(node); save(); notify(); } },
          h("option", { value: "" }, "Choose…"), workflows.map((w) => h("option", { key: w.id, value: w.id }, w.name))))
          : h("button", { type: "button", className: "link", onClick: () => S?.openSettings("comfy") }, "Set up ComfyUI"));
      } else if (MEDIA.has(node.type)) {
        const src = asset?.src || d.src;
        if (src) parts.push(h("div", { key: "p", className: "insp-out" }, h(MediaGrid, { items: [{ src: asset?.scrubProxySrc || src, kind: node.type }], kind: node.type })));
        const notes = notesOf(asset);
        if (notes.length) parts.push(field(`${notes.length} region note${notes.length === 1 ? "" : "s"}`, h("ul", { className: "insp-notes" }, notes.map((n, i) => h("li", { key: i }, n)))));
        parts.push(h("div", { key: "a", className: "insp-actions" },
          d.assetId ? h("button", { type: "button", className: "link", onClick: () => locate(d.assetId) }, "Show on canvas") : null,
          h("button", { type: "button", className: "link", onClick: (e) => uiApi.picker?.(node, e.currentTarget) }, src ? "Change" : `Choose ${node.type}`)));
      }
      body = [
        h("header", { key: "h", className: "insp-head" },
          h("input", { className: "insp-title", value: d.title ?? (asset?.name || TYPES[node.type].title), "aria-label": "Node name", onChange: (e) => { pushUndo(`title:${node.id}`); d.title = e.target.value; save(); notify(); } }),
          h("span", { className: "micro" }, INSPECT_TITLE[node.type] || ""),
          h("button", { type: "button", className: "icon-btn", title: "Close (Esc)", onClick: () => { selected = new Set(); notify(); } }, icon(I.close))),
        h("div", { key: "s", className: "insp-scroll" }, ...parts, h(OutputRegion, { node })),
        RUNNABLE.has(node.type) ? h("footer", { key: "f", className: "insp-foot" },
          node.type === "genImage" || node.type === "genVideo" ? h(CostHint, { node }) : null,
          h("button", { type: "button", className: "btn-primary", onClick: () => (node.status === "running" ? stopNode(node) : runFrom(node)) },
            node.status === "running" ? [h("span", { key: "i", className: "stop-sq", "aria-hidden": "true" }), "Stop"] : [icon(node.status === "done" ? I.again : I.play), node.status === "done" ? "Run again" : "Run"])) : null,
      ];
    }
    return h("aside", { className: `node-inspector${open ? " open" : ""}`, "aria-label": "Node settings", onKeyDown: (e) => { if (e.key === "Escape") { e.currentTarget.querySelector(":focus")?.blur(); selected = new Set(); notify(); } } },
      open ? h(R.Fragment, { key: node.id }, body) : null);
  }

  // ---- menus
  function AddMenu({ menu, close }) {
    const [q, setQ] = useState("");
    const [active, setActive] = useState(0);
    const wire = menu.fromWire;
    let options = Object.entries(TYPES).filter(([type, def]) => {
      if (!wire) return true;
      if (wire.side === "out") return def.inputs.some((port) => port.type === wire.type);
      return def.outputs.some((port) => port.type === wire.type) || (type === "comfy" && (wire.type === "image" || wire.type === "video"));
    });
    if (wire?.side === "out" && wire.type === "image") options.sort(([a], [b]) => (b === "genVideo") - (a === "genVideo"));
    const query = q.trim().toLowerCase();
    const shown = query ? options.filter(([, def]) => `${def.title} ${def.blurb}`.toLowerCase().includes(query)) : options;
    const choose = (type) => {
      const def = TYPES[type];
      const seed = {};
      if (type === "genVideo" && wire?.side === "out") seed.mode = wire.type === "image" ? "first" : "refs";
      pushUndo();
      const node = addNode(type, menu.world.x, menu.world.y - 30, seed);
      if (wire) {
        if (wire.side === "out") {
          if (wire.selected?.length > 1) {
            const ordered = [wire.node, ...wire.selected.filter((id) => id !== wire.node)];
            connectBatchToTarget(ordered, node.id);
          } else {
            const port = portsOf(node).inputs.find((item) => item.type === wire.type);
            if (port) connect({ node: wire.node, port: wire.port }, { node: node.id, port: port.id });
          }
        } else {
          const out = portsOf(node).outputs[0];
          if (out) connect({ node: node.id, port: out.id }, { node: wire.node, port: wire.port });
        }
      }
      selected = new Set([node.id]); inspecting = node.id; selectedEdge = null;
      close(); notify();
      if (MEDIA.has(type)) setTimeout(() => uiApi.picker?.(node, null), 60);
      void def;
    };
    const groups = ["Generate", "Inputs", "AI", "Other"];
    return h("div", { className: "node-menu", style: { left: clamp(menu.x, 8, els.view.clientWidth - 280), top: clamp(menu.y, 8, els.view.clientHeight - 390) }, onPointerDown: stop, onMouseDown: stop },
      h("input", { type: "search", autoFocus: true, placeholder: wire ? "Connect to…" : "Add a node…", "aria-label": "Search nodes", value: q,
        onChange: (e) => { setQ(e.target.value); setActive(0); },
        onKeyDown: (e) => {
          e.stopPropagation();
          if (e.key === "ArrowDown") { setActive((active + 1) % Math.max(1, shown.length)); e.preventDefault(); }
          else if (e.key === "ArrowUp") { setActive((active - 1 + shown.length) % Math.max(1, shown.length)); e.preventDefault(); }
          else if (e.key === "Enter") { if (shown[active]) choose(shown[active][0]); e.preventDefault(); }
          else if (e.key === "Escape") close();
        } }),
      h("div", { className: "node-menu-list" }, query
        ? shown.map(([type, def], i) => h("button", { key: type, type: "button", className: i === active ? "active" : "", onClick: () => choose(type) }, h("span", { className: "menu-icon", dangerouslySetInnerHTML: { __html: def.icon } }), h("strong", null, def.title)))
        : groups.map((group) => {
          const list = shown.filter(([, def]) => def.group === group);
          return list.length ? [h("div", { key: `g-${group}`, className: "node-menu-group" }, group), ...list.map(([type, def]) => h("button", { key: type, type: "button", title: def.blurb,
            className: shown[active]?.[0] === type ? "active" : "", onClick: () => choose(type) }, h("span", { className: "menu-icon", dangerouslySetInnerHTML: { __html: def.icon } }), h("strong", null, def.title)))] : null;
        })));
  }
  function ListMenu({ menu, close }) {
    return h("div", { className: "node-menu mini", style: { left: clamp(menu.x, 8, els.view.clientWidth - 200), top: clamp(menu.y, 8, els.view.clientHeight - 140) }, onPointerDown: stop, onMouseDown: stop },
      menu.items.map((item) => h("button", { key: item.label, type: "button", className: item.danger ? "danger" : "", onClick: () => { close(); item.run(); } }, item.label)));
  }
  function Picker({ menu, close }) {
    const node = menu.node;
    const kind = node.type;
    const assets = (A.state.assets || []).filter((asset) => asset.type === kind && !asset.modelSrc);
    const set = (asset) => {
      pushUndo();
      Object.assign(node.data, { src: asset.src, name: asset.name || "", assetId: asset.id, sourceFile: asset.sourceFile || "" });
      graph.hidden = graph.hidden.filter((id) => id !== asset.id);
      markStale(node); save(); notify();
    };
    return h("div", { className: "node-menu picker", style: { left: clamp(menu.x, 8, els.view.clientWidth - 360), top: clamp(menu.y, 8, els.view.clientHeight - 360) }, onPointerDown: stop, onMouseDown: stop },
      h("div", { className: "node-menu-head" }, h("strong", null, kind === "image" ? "Images" : "Videos"),
        h("label", { className: "link" }, "Upload…", h("input", { type: "file", accept: `${kind}/*`, hidden: true, onChange: async (e) => {
          const file = e.target.files?.[0]; close();
          if (file) await importInto(node, file);
        } }))),
      h("div", { className: "node-picker-grid" }, assets.length ? assets.map((asset) => h("button", { key: asset.id, type: "button", title: asset.name, onClick: () => { set(asset); close(); } },
        kind === "video" ? h("video", { src: `${asset.scrubProxySrc || asset.src}#t=0.5`, muted: true, preload: "metadata" }) : h("img", { src: asset.src, alt: "", loading: "lazy", decoding: "async" })))
        : h("p", { className: "node-menu-empty" }, "Nothing here yet")));
  }
  async function importInto(node, file) {
    try {
      const asset = await A.importFileAsset(file);
      if (asset) { pushUndo(); Object.assign(node.data, { src: asset.src, name: asset.name || "", assetId: asset.id, sourceFile: asset.sourceFile || "" }); markStale(node); save(); notify(); }
    } catch (error) { S?.toast("Couldn't add that file", { tone: "error", body: error.message }); }
  }

  // ---- the editor
  function Toolbar() {
    useContent();
    const runnable = graph.nodes.some((node) => RUNNABLE.has(node.type));
    const media = graph.nodes.filter((node) => MEDIA.has(node.type)).length;
    return h("div", { className: "node-toolbar" },
      h("button", { type: "button", className: "node-tool", title: "Add a node (Tab, or double-click the background)", onClick: (e) => { const r = rel(e.currentTarget.getBoundingClientRect().left, e.currentTarget.getBoundingClientRect().bottom + 8); uiApi.add?.(r.x, r.y); } }, icon(I.plus), "Add"),
      h("span", { className: "node-sep" }),
      (() => { const n = graph.nodes.filter((node) => selected.has(node.id) && RUNNABLE.has(node.type)).length;
        const busyAny = running || graph.nodes.some((node) => node.status === "running") || (window.AICanvasRuns?.active?.() || 0) > 0;
        return h("button", { type: "button", className: "node-tool primary", disabled: !busyAny && !n, title: busyAny ? "Stop everything that is running" : n ? "Run the selected nodes (Ctrl+Enter)" : "Select nodes to run", onClick: busyAny ? stopEverything : runSelected },
          busyAny ? [h("span", { key: "i", className: "stop-sq", "aria-hidden": "true" }), "Stop"] : [icon(I.play), n ? `Run · ${n}` : "Run"]); })(),
      h("span", { className: "node-sep" }),
      h("button", { type: "button", className: "node-tool icon", title: "Undo (Ctrl+Z)", disabled: !undoStack.length, onClick: undo }, icon(I.undo)),
      h("button", { type: "button", className: "node-tool icon", title: "More", onClick: (e) => {
        const b = e.currentTarget.getBoundingClientRect(); const r = rel(b.left, b.bottom + 8);
        uiApi.list?.(r.x, r.y, [
          ...(runnable ? [{ label: "Run all", run: runAll }, { label: "Run all again", run: rerunAll }] : []),
          { label: "Show all canvas media", run: showAllMedia }, { label: "Fit to view", run: fitView },
          { label: "Select all", run: () => { selected = new Set(graph.nodes.map((n) => n.id)); notify(); } },
        ]);
      } }, icon(I.more)),
      h("span", { className: "node-count", title: "Nodes" }, media || graph.nodes.length ? `${graph.nodes.length}` : ""));
  }
  function Editor() {
    const [, setTick] = useState(0);
    const [menu, setMenu] = useState(null);
    useEffect(() => {
      const fn = () => setTick((v) => v + 1);
      flowL.add(fn);
      return () => flowL.delete(fn);
    }, []);
    useContent();
    RF = X.useReactFlow();
    const closeMenu = () => setMenu(null);
    uiApi.close = closeMenu;
    uiApi.add = (x, y, fromWire = null) => setMenu({ kind: "add", x, y, world: RF.screenToFlowPosition({ x: x + els.view.getBoundingClientRect().left, y: y + els.view.getBoundingClientRect().top }), fromWire });
    uiApi.list = (x, y, items) => setMenu({ kind: "list", x, y, items });
    uiApi.nodeMenu = (node, anchor) => { const b = anchor.getBoundingClientRect(); const r = rel(b.left, b.bottom + 6);
      uiApi.list(r.x, r.y, [{ label: "Duplicate", run: () => { selected = new Set([node.id]); inspecting = node.id; duplicate(); } },
        ...(MEDIA.has(node.type) && node.data.assetId ? [{ label: "Show on canvas", run: () => locate(node.data.assetId) }] : []),
        { label: MEDIA.has(node.type) && node.data.assetId ? "Hide from graph" : "Delete", danger: true, run: () => removeNodes(new Set([node.id])) }]); };
    uiApi.picker = (node, anchor) => {
      const b = (anchor || els.view.querySelector(`[data-id="${node.id}"]`) || els.view).getBoundingClientRect(); const r = rel(b.left, b.bottom + 8);
      setMenu({ kind: "picker", x: r.x, y: r.y, node });
    };

    const nodes = graph.nodes.map((node) => {
      const sel = selected.has(node.id);
      let c = rfCache.get(node.id);
      if (!c || c.position.x !== node.x || c.position.y !== node.y || c.selected !== sel || c.type !== node.type || c.w !== node.w) {
        c = { ...(c || {}), id: node.id, type: node.type, position: { x: node.x, y: node.y }, selected: sel, w: node.w, data: c?.data || { id: node.id } };
        rfCache.set(node.id, c);
      }
      return c;
    });
    const edges = [
      ...graph.edges.map((edge) => {
        const src = nodeById(edge.from.node);
        const active = selectedEdge === edge.id || selected.has(edge.from.node) || selected.has(edge.to.node);
        return { id: edge.id, source: edge.from.node, sourceHandle: edge.from.port, target: edge.to.node, targetHandle: edge.to.port, selected: selectedEdge === edge.id,
          animated: src?.status === "running", className: active ? "active" : "", reconnectable: true };
      }),
      ...graph.lineage.map((link) => {
        const active = selected.has(link.from) || selected.has(link.to);
        return { id: link.id, source: link.from, sourceHandle: "lineage", target: link.to, targetHandle: "lineage", className: active ? "lineage active" : "lineage", selectable: false, focusable: false, deletable: false, reconnectable: false };
      }),
    ];

    const onNodesChange = (changes) => {
      let sel = false, moved = false, ended = false;
      changes.forEach((change) => {
        if (change.type === "position") {
          const node = nodeById(change.id);
          if (node && change.position) { node.x = change.position.x; node.y = change.position.y; moved = true; }
          if (change.dragging === false) ended = true;
        } else if (change.type === "dimensions") {
          const c = rfCache.get(change.id);
          if (c && change.dimensions) c.measured = { ...change.dimensions };
          if (change.resizing !== undefined && change.dimensions) {
            const node = nodeById(change.id);
            if (node) { if (change.resizing && !node._resizing) { pushUndo(`size:${node.id}`); node._resizing = true; }
              node.w = Math.round(change.dimensions.width); moved = true;
              if (change.resizing === false) { delete node._resizing; ended = true; } }
          }
        } else if (change.type === "select") {
          if (change.selected) { selected.add(change.id); selectedEdge = null; } else selected.delete(change.id);
          sel = true;
        }
      });
      if (sel) notify(); else if (moved) notifyFlow();
      if (ended) save();
    };
    const onEdgesChange = (changes) => {
      let touched = false;
      changes.forEach((change) => {
        if (change.type !== "select") return;
        if (change.selected) { selectedEdge = change.id; selected = new Set(); touched = true; }
        else if (selectedEdge === change.id) { selectedEdge = null; touched = true; }
      });
      if (touched) notify();
    };
    const pointOf = (event) => (event.changedTouches?.[0] || event);
    const wireOf = (state) => {
      const node = nodeById(state.nodeId);
      if (!node || state.handleId === "lineage") return null;
      const side = state.handleType === "source" ? "out" : "in";
      const type = side === "out" ? outputType(node, state.handleId) : portDef(node, "in", state.handleId)?.type;
      return type ? { node: node.id, port: state.handleId, side, type } : null;
    };
    const dropFlow = async (event) => {
      const files = [...(event.dataTransfer?.files || [])];
      if (!files.length) return;
      event.preventDefault();
      let { x, y } = RF.screenToFlowPosition({ x: event.clientX, y: event.clientY });
      const targetEl = event.target.closest?.(".react-flow__node");
      const target = targetEl && nodeById(targetEl.dataset.id);
      if (target && MEDIA.has(target.type) && !target.data.assetId) { await importInto(target, files[0]); return; }
      for (const file of files.slice(0, 8)) {
        try {
          const asset = await A.importFileAsset(file);
          if (!asset) continue;
          pushUndo();
          graph.hidden = graph.hidden.filter((id) => id !== asset.id);
          const existing = graph.nodes.find((n) => MEDIA.has(n.type) && n.data.assetId === asset.id);
          if (existing) { existing.x = snap16(x); existing.y = snap16(y); } else makeMediaNode(asset, x, y);
          y += mediaSize(asset).h + 32;
          lastSig = ""; save(); notify();
        } catch (error) { S?.toast("Couldn't add that file", { tone: "error", body: error.message }); }
      }
    };
    return h("div", { className: `node-flow${wiring ? " wiring" : ""}`,
      onDragOver: (e) => { if ([...e.dataTransfer.types].includes("Files")) e.preventDefault(); }, onDrop: dropFlow,
      onDoubleClick: (e) => { if (e.target.classList?.contains("react-flow__pane")) { const r = rel(e.clientX, e.clientY); uiApi.add(r.x, r.y); } },
      onPointerDownCapture: (e) => { if (menu && !e.target.closest?.(".node-menu")) closeMenu(); } },
      h(X.ReactFlow, {
        key: flowKey, nodes, edges, nodeTypes, onNodesChange, onEdgesChange,
        defaultViewport: graph.view || { x: 120, y: 80, zoom: 1 }, minZoom: 0.15, maxZoom: 2,
        snapToGrid: true, snapGrid: [16, 16], deleteKeyCode: null, selectionKeyCode: null, multiSelectionKeyCode: ["Shift", "Meta", "Control"],
        selectionOnDrag: true, selectionMode: X.SelectionMode?.Partial || "partial", panOnDrag: [1, 2], panActivationKeyCode: "Space",
        zoomOnDoubleClick: false, selectNodesOnDrag: true, edgesReconnectable: true, connectionRadius: 28,
        isValidConnection: (c) => c.sourceHandle !== "lineage" && c.targetHandle !== "lineage" && canConnect({ node: c.source, port: c.sourceHandle }, { node: c.target, port: c.targetHandle }),
        onConnect: (c) => {
          const batch = wiring?.selected?.length > 1 ? wiring.selected : (selected.has(c.source) && selected.size > 1 ? [...selected] : null);
          if (batch) {
            const ordered = [c.source, ...batch.filter((id) => id !== c.source)];
            connectBatchToTarget(ordered, c.target, { from: { node: c.source, port: c.sourceHandle }, to: { node: c.target, port: c.targetHandle } });
            return;
          }
          connect({ node: c.source, port: c.sourceHandle }, { node: c.target, port: c.targetHandle });
        },
        onConnectStart: (_, state) => {
          const w = wireOf(state);
          if (w) w.selected = selected.has(w.node) && selected.size > 1 ? [...selected] : [];
          wiring = w;
          notify();
        },
        onConnectEnd: (event, state) => {
          const w = wiring; wiring = null; notify();
          if (!w || state?.isValid) return;
          const p0 = pointOf(event);
          const hitEl = document.elementFromPoint(p0.clientX, p0.clientY)?.closest?.(".react-flow__node") || event.target?.closest?.(".react-flow__node");
          if (hitEl) { dropWireOnNode(w, hitEl.dataset.id); return; }
          if (state?.toNode) return;
          const p = pointOf(event); const r = rel(p.clientX, p.clientY);
          uiApi.add(r.x, r.y, w);
        },
        onReconnect: (oldEdge, c) => {
          const old = graph.edges.find((edge) => edge.id === oldEdge.id);
          if (!old) return;
          if (!canConnect({ node: c.source, port: c.sourceHandle }, { node: c.target, port: c.targetHandle })) return;
          pushUndo();
          graph.edges = graph.edges.filter((edge) => edge.id !== old.id);
          markStale(nodeById(old.to.node));
          connect({ node: c.source, port: c.sourceHandle }, { node: c.target, port: c.targetHandle });
        },
        onReconnectEnd: (_, edge, __, state) => {
          if (state && !state.isValid && !state.toNode && graph.edges.some((item) => item.id === edge.id)) {
            pushUndo(); graph.edges = graph.edges.filter((item) => item.id !== edge.id); markStale(nodeById(edge.target)); save(); notify();
          }
        },
        onNodeClick: (_, rfNode) => { inspecting = rfNode.id; notify(); },
        onNodeDragStart: (_, __, dragged) => {
          pushUndo("drag");
          const ctl = window.AICanvasRefDrag;
          const ids = (dragged || []).map((n) => nodeById(n.id)).filter((n) => n && MEDIA.has(n.type) && n.data.assetId && A.findAsset(n.data.assetId));
          chatDrag = ctl && ids.length ? { ctl, ids, home: new Map(ids.map((n) => [n.id, { x: n.x, y: n.y }])), begun: false } : null;
        },
        onNodeDrag: (event) => {
          if (!chatDrag) return;
          const p = pointOf(event);
          if (!chatDrag.begun) { chatDrag.begun = true; chatDrag.ctl.begin({ assetIds: chatDrag.ids.map((n) => n.data.assetId), count: chatDrag.ids.length }); }
          chatDrag.ctl.move(p.clientX, p.clientY);
        },
        onNodeDragStop: () => {
          const drag = chatDrag; chatDrag = null;
          if (drag?.begun) {
            const target = drag.ctl.end();
            if (target) { // dropped on the chat: the node goes back where it started, the asset becomes a reference
              drag.home.forEach((pos, id) => { const n = nodeById(id); if (n) { n.x = pos.x; n.y = pos.y; } });
              notify();
              window.dispatchEvent(new CustomEvent("aicanvas:add-ref", { detail: { assetIds: drag.ids.map((n) => n.data.assetId), target: target.id } }));
            }
          }
          save();
        },
        onPaneClick: () => { selected = new Set(); selectedEdge = null; notify(); },
        onMoveEnd: (_, viewport) => { graph.view = { x: viewport.x, y: viewport.y, zoom: viewport.zoom }; save(); },
        proOptions: { hideAttribution: false },
      },
        h(X.Background, { variant: X.BackgroundVariant?.Dots || "dots", gap: 24, size: 1.2 }),
        h(X.Controls, { showInteractive: false, position: "bottom-left" }),
        h(X.MiniMap, { pannable: true, zoomable: true, nodeColor: () => "#6b6b6b", nodeStrokeWidth: 0, maskColor: "rgba(10,10,10,.7)", position: "bottom-right", style: { width: 168, height: 112 } })),
      h(Toolbar),
      graph.nodes.length || !loaded ? null : h("div", { className: "node-empty" },
        h("h2", null, "Build a workflow"),
        h("div", { className: "node-templates" }, TEMPLATES.map((template) => h("button", { key: template.id, type: "button", onClick: () => useTemplate(template.id) }, template.title))),
        h("button", { type: "button", className: "link", onClick: () => { pushUndo(); addNode("prompt", 0, 40); save(); notify(); setTimeout(fitView, 80); } }, "Blank graph")),
      h("div", { className: "node-legend" }, ["text", "image", "video", "audio"].map((type) => h("span", { key: type }, h("i", { dangerouslySetInnerHTML: { __html: portSvg(type) } }), type[0].toUpperCase() + type.slice(1)))),

      menu?.kind === "add" ? h(AddMenu, { menu, close: closeMenu }) : null,
      menu?.kind === "list" ? h(ListMenu, { menu, close: closeMenu }) : null,
      menu?.kind === "picker" ? h(Picker, { menu, close: closeMenu }) : null);
  }

  // ------------------------------------------------------------------ view switch, keyboard, build
  function setView(mode) {
    const nodes = mode === "nodes";
    document.body.classList.toggle("view-nodes", nodes);
    els.view.hidden = !nodes;
    $$("[data-view-switch]").forEach((button) => button.classList.toggle("active", button.dataset.viewSwitch === mode));
    try { localStorage.setItem("aiCanvasView", mode); } catch { /* private */ }
    window.dispatchEvent(new CustomEvent("aicanvas:view", { detail: { mode } }));
    if (!nodes) return;
    if ((A.state.currentProject?.id || "none") !== projectId) load(A.state.currentProject?.id || "none");
    else { syncAssets(true); notify(); }
    setTimeout(maybeFit, 200);
  }
  function onKey(event) {
    if (!els.view || els.view.hidden) return;
    const target = event.target;
    const inView = els.view.contains(target) || target === document.body || target === document.documentElement;
    const typing = target.closest?.("input, textarea, select, [contenteditable]");
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    const take = () => { event.preventDefault(); event.stopImmediatePropagation(); };
    if (mod && event.key === "Enter" && inView) {
      take();
      runSelected();
      return;
    }
    if (!inView) return;
    if (event.key === "Escape") { if (typing) { target.blur?.(); } uiApi.close?.(); selected = new Set(); selectedEdge = null; notify(); return; }
    if (typing) return;
    if ((event.key === "Delete" || event.key === "Backspace") && (selected.size || selectedEdge)) {
      take();
      if (selectedEdge) {
        const edge = graph.edges.find((item) => item.id === selectedEdge);
        pushUndo();
        graph.edges = graph.edges.filter((item) => item.id !== selectedEdge);
        selectedEdge = null;
        if (edge) markStale(nodeById(edge.to.node));
        save(); notify();
      } else removeNodes(new Set(selected));
    } else if (mod && key === "z" && !event.shiftKey) { take(); undo(); }
    else if (mod && (key === "y" || (key === "z" && event.shiftKey))) { take(); redo(); }
    else if (mod && key === "a") { take(); selected = new Set(graph.nodes.map((node) => node.id)); notify(); }
    else if (mod && key === "c" && selected.size) {
      take();
      const nodes = graph.nodes.filter((node) => selected.has(node.id));
      clipboard = { nodes: structuredClone(nodes), edges: structuredClone(graph.edges.filter((edge) => selected.has(edge.from.node) && selected.has(edge.to.node))), n: 0 };
      S?.toast(`Copied ${nodes.length} node${nodes.length === 1 ? "" : "s"}`, { timeout: 1200 });
    } else if (mod && key === "v" && clipboard) { take(); clipboard.n += 1; duplicate({ nodes: structuredClone(clipboard.nodes), edges: structuredClone(clipboard.edges) }, 32 * clipboard.n); }
    else if (mod && key === "d" && selected.size) { take(); duplicate(); }
    else if (!mod && !event.altKey && key === "f") { take(); fitView(); }
    else if (!mod && event.key === "Tab") { take(); const r = els.view.getBoundingClientRect(); uiApi.add?.(r.width / 2 - 140, r.height / 2 - 160); }
  }

  function build() {
    const view = document.createElement("section");
    view.id = "nodeView";
    view.className = "node-view";
    view.hidden = true;
    view.setAttribute("aria-label", "Node workflow editor");
    $(".app-shell").append(view);
    els.view = view;
    // the Canvas | Nodes switch in the top bar
    const tabs = $(".project-tabs-shell");
    const switcher = document.createElement("div");
    switcher.className = "view-switch";
    switcher.setAttribute("role", "tablist");
    switcher.innerHTML = `<button type="button" data-view-switch="canvas" class="active" role="tab" title="Canvas (free-form board)"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/></svg>Canvas</button>
      <button type="button" data-view-switch="nodes" role="tab" title="Nodes (workflow graph)"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="4" width="7" height="6" rx="1.5"/><rect x="14.5" y="14" width="7" height="6" rx="1.5"/><path d="M9.5 7h3a2 2 0 0 1 2 2v6a2 2 0 0 0 2 2"/></svg>Nodes</button>`;
    tabs?.after(switcher);
    $$("[data-view-switch]", switcher).forEach((button) => button.addEventListener("click", () => setView(button.dataset.viewSwitch)));
    if (!X || !window.GenParams) {
      view.innerHTML = `<div class="node-fatal">The node editor couldn't load (${X ? "gen-params.js" : "vendor/xyflow.bundle.js"} is missing). Reload the page.</div>`;
      return false;
    }
    X.createRoot(view).render(h(X.ReactFlowProvider, null, h(Editor)));
    window.addEventListener("keydown", onKey, true);
    return true;
  }

  function boot() {
    A = window.AICanvas;
    S = window.AICanvasStudio;
    if (!A || !S || els.view) return;
    let ok = false;
    try { ok = build(); } catch (error) { console.error("Node editor failed to start", error); if (els.view) els.view.innerHTML = `<div class="node-fatal">The node editor couldn't start: ${String(error.message || error)}</div>`; }
    if (ok) {
      load(A.state.currentProject?.id || "none");
      setInterval(() => {
        const id = A.state.currentProject?.id || "none";
        if (id !== projectId) { if (saveTimer) writeNow(); load(id); return; }
        const signature = `${S.catalogFor("image").length}/${S.catalogFor("video").length}/${S.comfyWorkflows().length}`;
        if (signature !== catalogSignature) { catalogSignature = signature; if (!els.view.hidden) notify(); }
        if (!els.view.hidden) syncAssets();
      }, 800);
    }
    let initial = "canvas";
    try { initial = localStorage.getItem("aiCanvasView") || "canvas"; } catch { /* private */ }
    setView(ok && initial === "nodes" ? "nodes" : "canvas");
    window.AICanvasNodes = {
      setView, runAll, fitView, openAsset, remix, showAllMedia, undo, redo,
      addNode: (type, x, y, data) => { pushUndo(); const node = addNode(type, x, y, data); notify(); return node; },
      graph: () => graph,
      selectedAssetIds, usePrompt,
      connect: (a, b) => connect(a, b),
    };
  }
  if (window.AICanvasStudio) boot(); else window.addEventListener("aicanvas:studio-ready", boot, { once: true });
})();
