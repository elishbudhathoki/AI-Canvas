// AI Canvas · shared generation parameters (window.GenParams)
// One place that turns a catalog entry's `params` (VidLab schema: {key: {values:[..]} | {min,max,integer} | {max} | {}})
// into: supported controls, video modes, defaults, validation, the request `options` object, and a small
// framework-free renderer for the controls. Used by the node inspector and the prompt bar settings popover.
//
// Value shape (same keys the node graph stores in node.data):
//   { aspect:"" (Auto) | "16:9", resolution, duration:Number, audio:Boolean, seedFixed:Boolean, seed:Number,
//     negative:String, quality, count:Number, mode:"text"|"first"|"firstlast"|"refs" }
(() => {
  "use strict";
  const ASPECTS = ["1:1", "16:9", "9:16", "4:3", "3:4", "21:9"];
  const MODE_LABEL = { text: "Text", first: "First frame", firstlast: "First + last", refs: "References" };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const listOf = (p) => (Array.isArray(p?.values) ? p.values : null);
  const durationLabel = (v) => `${Number.isInteger(v) ? v : Number(v).toFixed(1)}s`;
  function parseRatio(val) {
    const m = String(val ?? "").trim().match(/^(\d+(?:\.\d+)?)\s*[:xX×]\s*(\d+(?:\.\d+)?)$/);
    if (!m) return null;
    const w = Number(m[1]), h = Number(m[2]);
    return w > 0 && h > 0 ? [w, h] : null;
  }
  function sortAspectValues(values) {
    const uniq = [...new Set(values.map((v) => String(v ?? "")))];
    const hasAuto = uniq.includes("");
    const nonAuto = uniq.filter((v) => v !== "");
    const portrait = [], landscape = [], square = [], other = [];
    nonAuto.forEach((v) => {
      const r = parseRatio(v);
      if (!r) { other.push(v); return; }
      const [w, h] = r;
      if (w < h) portrait.push({ v, ratio: w / h });
      else if (w > h) landscape.push({ v, ratio: w / h });
      else square.push(v);
    });
    portrait.sort((a, b) => b.ratio - a.ratio);
    landscape.sort((a, b) => a.ratio - b.ratio);
    return [...portrait.map((x) => x.v), ...landscape.map((x) => x.v), ...square, ...other, ...(hasAuto ? [""] : [])];
  }
  function aspectPreviewMarkup(val) {
    if (String(val ?? "") === "") {
      return '<span class="gp-ar-frame"><svg class="gp-ar-auto" viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="2.5" width="9" height="13" rx="1.6"/><rect x="6" y="7.5" width="11" height="9" rx="1.6" fill="var(--surface-1, #141414)"/></svg></span>';
    }
    const r = parseRatio(val);
    if (!r) return '<span class="gp-ar-frame"><span class="gp-ar-box" style="width:14px;height:14px"></span></span>';
    const [w, h] = r;
    const scale = 18 / Math.max(w, h);
    const pw = Math.max(7, Math.round(w * scale));
    const ph = Math.max(7, Math.round(h * scale));
    return `<span class="gp-ar-frame"><span class="gp-ar-box" style="width:${pw}px;height:${ph}px"></span></span>`;
  }

  // What a model supports. `kind` is "image" | "video". Without a usable schema (Gemini, OpenAI, ComfyUI, MCP, demo
  // catalog) only aspect (+ count for images) is offered. `auto` (no explicit model) also allows References mode.
  function caps(entry, kind = entry?.kind || "image", { auto = false } = {}) {
    const raw = entry && entry.provider !== "comfyui" && entry.params && typeof entry.params === "object" && Object.keys(entry.params).length ? entry.params : null;
    const fallbackImagesMax = Number.isFinite(entry?.maxImages) ? entry.maxImages : (kind === "3d" ? 1 : kind === "image" ? 16 : auto ? 4 : entry?.multiReference ? 16 : 1);
    const fallbackVideosMax = Number.isFinite(entry?.maxVideos) ? entry.maxVideos : (kind === "video" && (auto || entry?.acceptsVideo) ? 3 : 0);
    const c = {
      kind, entry: entry || null, hasSchema: Boolean(raw), aspect: ASPECTS, resolution: null, duration: null, audio: null, seed: false, negative: false,
      quality: null, count: kind === "image" ? 4 : 0,
      imagesMax: fallbackImagesMax, videosMax: fallbackVideosMax,
      videos: fallbackVideosMax > 0, audios: false,
      requiresImage: Boolean(entry?.requiresReference), requiresVideo: Boolean(entry?.needsVideo),
      supportsEndImage: Boolean(entry?.supportsEndImage),
      modes: kind === "video" ? ["text", ...(fallbackImagesMax > 0 ? ["first"] : []), ...(fallbackImagesMax > 1 || auto ? ["refs"] : [])] : [],
    };
    if (!raw) return c;
    c.aspect = "aspect_ratio" in raw ? (listOf(raw.aspect_ratio) || ASPECTS).filter((v) => v !== "adaptive") : null;
    c.resolution = listOf(raw.resolution);
    if (raw.duration) {
      const values = listOf(raw.duration);
      c.duration = values ? { values: values.map(Number) } : { min: Number(raw.duration.min) || 1, max: Number(raw.duration.max) || 10, step: raw.duration.integer === false ? 0.5 : 1 };
    }
    if ("generate_audio" in raw) {
      const values = listOf(raw.generate_audio);
      if (!values || (values.includes(true) && values.includes(false))) c.audio = "toggle";
      else if (values.includes(true)) c.audio = "forced";
    }
    c.seed = "seed" in raw;
    c.negative = "negative_prompt" in raw;
    c.quality = listOf(raw.quality);
    if (raw.n) c.count = clamp(Number(raw.n.max) || 4, 1, 4);
    c.imagesMax = raw.images ? Number(raw.images.max) || 16 : raw.image ? 1 : 0;
    c.videosMax = raw.videos ? Number(raw.videos.max) || 3 : raw.video ? 1 : 0;
    c.videos = c.videosMax > 0;
    c.audios = Boolean(raw.audios || raw.audio);
    c.requiresImage = Boolean(raw.image?.required || raw.images?.required || Number(raw.images?.min) > 0);
    c.requiresVideo = Boolean(raw.video?.required || raw.videos?.required || Number(raw.videos?.min) > 0);
    c.supportsEndImage = Boolean(raw.end_image);
    if (kind === "video") {
      const modes = ["text"];
      if (c.imagesMax >= 1) modes.push("first");
      if (raw.end_image && c.imagesMax >= 1) modes.push("firstlast");
      const imageMode = listOf(raw.image_mode);
      if ((imageMode && imageMode.some((v) => String(v).includes("reference"))) || c.imagesMax > 1 || c.videos || c.audios) modes.push("refs");
      c.modes = modes;
    }
    return c;
  }
  const modes = (entry, kind, opts) => caps(entry, kind, opts).modes;

  function constraintSummary(entry, kind = entry?.kind || "image", opts = {}) {
    const c = caps(entry, kind, opts);
    if (kind === "3d") return "1 image → 3D";
    if (kind === "image") {
      if (c.imagesMax === 0) return "Text only";
      if (c.imagesMax === 1) return c.requiresImage ? "Requires 1 ref" : "Up to 1 ref";
      return `Up to ${c.imagesMax} refs`;
    }
    const parts = [];
    if (c.supportsEndImage) parts.push("Start+End");
    if (c.imagesMax === 1) parts.push("1 img");
    else if (c.imagesMax > 1) parts.push(`Up to ${c.imagesMax} imgs`);
    if (c.videosMax === 1) parts.push("🎞 Video");
    else if (c.videosMax > 1) parts.push(`🎞 Up to ${c.videosMax} videos`);
    if (!parts.length) parts.push("Text only");
    return parts.join(" · ");
  }

  // Descriptor list: [{ id, key, type: "chips"|"segmented"|"slider"|"toggle"|"static"|"stepper"|"seed"|"text", label, values?, min?, max?, step?, default }]
  function controls(entry, kind, opts) {
    const c = caps(entry, kind, opts);
    const d = defaults(entry, kind, opts);
    const out = [];
    if (c.kind === "video" && c.modes.length > 1) out.push({ id: "mode", key: "mode", type: c.modes.length > 4 ? "chips" : "segmented", label: "Mode", values: c.modes, labels: MODE_LABEL, default: d.mode });
    if (c.aspect) out.push({ id: "aspect", key: "aspect_ratio", type: "aspect", label: "Aspect ratio", values: sortAspectValues(["", ...c.aspect]), default: d.aspect });
    if (c.resolution) {
      const ratioCount = c.resolution.filter((v) => parseRatio(v) !== null).length;
      if (ratioCount > 0 && ratioCount * 2 >= c.resolution.length) {
        const colonRatioCount = c.resolution.filter((v) => /^\d+(?:\.\d+)?\s*:\s*\d+(?:\.\d+)?$/.test(String(v || "").trim())).length;
        const label = colonRatioCount * 2 >= c.resolution.length ? "Aspect ratio" : "Resolution";
        out.push({ id: "resolution", key: "resolution", type: "aspect", label, values: sortAspectValues(c.resolution), default: d.resolution });
      } else {
        out.push({ id: "resolution", key: "resolution", type: c.resolution.length > 4 ? "chips" : "segmented", label: "Resolution", values: c.resolution, default: d.resolution });
      }
    }
    if (c.duration?.values) out.push({ id: "duration", key: "duration", type: "chips", label: "Duration", values: c.duration.values, default: d.duration });
    else if (c.duration) out.push({ id: "duration", key: "duration", type: "slider", label: "Duration", min: c.duration.min, max: c.duration.max, step: c.duration.step, default: d.duration });
    if (c.audio) out.push({ id: "audio", key: "generate_audio", type: c.audio === "forced" ? "static" : "toggle", label: "Sound", default: d.audio });
    if (c.kind === "image" && c.count > 0) out.push({ id: "count", key: "n", type: "stepper", label: "Count", min: 1, max: c.count, default: 1 });
    if (c.quality) out.push({ id: "quality", key: "quality", type: c.quality.length > 4 ? "chips" : "segmented", label: "Quality", values: c.quality, default: d.quality });
    if (c.seed) out.push({ id: "seed", key: "seed", type: "seed", label: "Seed", default: "" });
    if (c.negative) out.push({ id: "negative", key: "negative_prompt", type: "text", label: "Avoid", default: "" });
    return out;
  }

  function defaults(entry, kind, opts) {
    const c = caps(entry, kind, opts);
    const d = { aspect: c.kind === "video" && (c.aspect ? c.aspect.includes("16:9") : !c.hasSchema) ? "16:9" : "", resolution: c.resolution?.[0] || "", duration: 0, audio: c.audio === "forced",
      seedFixed: false, seed: "", negative: "", quality: c.quality?.[0] || "", count: 1, mode: c.modes[0] || "" };
    if (c.duration) d.duration = c.duration.values ? c.duration.values.reduce((a, b) => (Math.abs(b - 5) < Math.abs(a - 5) ? b : a)) : clamp(5, c.duration.min, c.duration.max);
    return d;
  }

  // Fix whatever the model doesn't support; missing values fall back to defaults. Returns a new full values object.
  function normalize(entry, values = {}, kind, opts) {
    const c = caps(entry, kind, opts);
    const d = defaults(entry, kind, opts);
    const v = { ...d, ...values };
    if (c.aspect) { if (v.aspect && !c.aspect.includes(v.aspect)) v.aspect = d.aspect; }
    else if (c.hasSchema) v.aspect = "";
    else v.aspect = ASPECTS.includes(v.aspect) ? v.aspect : "";
    if (c.resolution) { if (!c.resolution.includes(v.resolution)) v.resolution = c.resolution[0]; } else v.resolution = "";
    if (c.duration) {
      const n = Number(v.duration);
      if (c.duration.values) v.duration = c.duration.values.includes(n) ? n : d.duration;
      else v.duration = clamp(Number.isFinite(n) && n > 0 ? n : d.duration, c.duration.min, c.duration.max);
    }
    v.audio = c.audio === "forced" ? true : c.audio === "toggle" ? v.audio === true : false;
    if (c.quality) { if (!c.quality.includes(v.quality)) v.quality = c.quality[0]; } else v.quality = "";
    v.count = c.kind === "image" ? clamp(Number(v.count) || 1, 1, c.count || 1) : 1;
    if (!c.seed) { v.seedFixed = false; }
    if (!c.negative) v.negative = "";
    if (c.kind === "video") { if (!c.modes.includes(v.mode)) v.mode = c.modes[0] || "text"; } else v.mode = "";
    return v;
  }

  // The request `options` object (server keys: aspectRatio, resolution, duration, generateAudio, seed, negativePrompt,
  // quality, imageMode). `count` is NOT included: callers run `count` jobs (or pass n themselves).
  function toOptions(entry, values, mode, kind, opts) {
    const c = caps(entry, kind, opts);
    const v = normalize(entry, values, kind, opts);
    const o = {};
    if (v.aspect && (c.aspect ? c.aspect.includes(v.aspect) : !c.hasSchema)) o.aspectRatio = v.aspect;
    if (c.resolution?.length && v.resolution) o.resolution = v.resolution;
    if (c.duration) o.duration = v.duration;
    if (c.audio === "forced") o.generateAudio = true;
    else if (c.audio === "toggle") o.generateAudio = v.audio === true;
    if (c.seed && v.seedFixed && Number.isFinite(Number(v.seed)) && v.seed !== "") o.seed = Math.max(0, Math.floor(Number(v.seed)));
    if (c.negative && String(v.negative || "").trim()) o.negativePrompt = String(v.negative).trim();
    if (c.quality?.length && v.quality) o.quality = v.quality;
    const m = mode || v.mode;
    if (c.kind === "video") { if (m === "first" || m === "firstlast") o.imageMode = "first_frame"; else if (m === "refs") o.imageMode = "reference"; }
    return o;
  }
  const count = (entry, values, kind) => normalize(entry, values, kind).count;
  // "16:9 · 1080p · 8s · Sound"
  function summary(entry, values, kind, opts) {
    const c = caps(entry, kind, opts);
    const v = normalize(entry, values, kind, opts);
    const o = toOptions(entry, v, v.mode, kind, opts);
    const parts = [];
    if (c.kind === "video" && c.modes.length > 1) parts.push(MODE_LABEL[v.mode]);
    if (o.aspectRatio) parts.push(o.aspectRatio);
    if (o.resolution) parts.push(o.resolution);
    if (o.duration) parts.push(durationLabel(o.duration));
    if (o.generateAudio) parts.push("Sound");
    if (c.kind === "image" && v.count > 1) parts.push(`×${v.count}`);
    return parts.join(" · ");
  }

  // ------------------------------------------------------------------ renderer
  function injectStyle() {
    if (document.getElementById("gen-params-style")) return;
    const style = document.createElement("style");
    style.id = "gen-params-style";
    style.textContent = `
.gp { display: grid; gap: 14px; min-width: 0; }
.gp-field { display: grid; gap: 7px; min-width: 0; }
.gp-label { color: var(--ink-3, #6b6b6b); font-size: 10.5px; letter-spacing: .06em; text-transform: uppercase; }
.gp-chips { display: flex; flex-wrap: wrap; gap: 5px; }
.gp-chip { height: 26px; padding: 0 10px; border: 1px solid var(--line, rgba(255,255,255,.08)); border-radius: var(--radius-s, 6px); background: transparent; color: var(--ink-2, #a1a1a1); cursor: pointer;
  font: 450 12px/1 var(--font, system-ui); font-variant-numeric: tabular-nums; transition: background .14s ease-out, color .14s ease-out, border-color .14s ease-out; }
.gp-chip:hover { border-color: var(--line-strong, rgba(255,255,255,.14)); color: var(--ink, #ededed); }
.gp-chip.on { border-color: var(--fg, #fff); background: var(--fg, #fff); color: var(--on-fg, #0a0a0a); }
.gp-seg { display: flex; flex-wrap: wrap; gap: 2px; padding: 2px; border: 1px solid var(--line, rgba(255,255,255,.08)); border-radius: var(--radius-m, 10px); background: var(--surface-2, #161616); }
.gp-seg .gp-chip { flex: 1 0 auto; min-width: 0; padding: 0 8px; border: 0; }
.gp-seg .gp-chip.on { background: var(--fg, #fff); color: var(--on-fg, #0a0a0a); }
.gp-ar-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(48px, 1fr)); gap: 5px; }
.gp-ar-tile { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 5px; padding: 7px 4px 6px; border: 1px solid transparent; border-radius: 8px; background: transparent; color: var(--ink-2, #a1a1a1); cursor: pointer; font: 450 11px/1 var(--font, system-ui); font-variant-numeric: tabular-nums; transition: background .14s ease-out, color .14s ease-out, border-color .14s ease-out; }
.gp-ar-tile:hover { background: var(--surface-2, #1b1b1b); border-color: var(--line, rgba(255,255,255,.1)); color: var(--ink, #ededed); }
.gp-ar-tile.on { background: var(--fg, #fff); border-color: var(--fg, #fff); color: var(--on-fg, #0a0a0a); font-weight: 600; }
.gp-ar-frame { display: flex; align-items: center; justify-content: center; width: 20px; height: 20px; }
.gp-ar-box { display: block; box-sizing: border-box; border: 1.5px solid currentColor; border-radius: 2.5px; opacity: .78; }
.gp-ar-tile.on .gp-ar-box { opacity: 1; background: rgba(0,0,0,.08); }
.gp-ar-tile.on .gp-ar-auto { color: var(--on-fg, #0a0a0a); }
.gp-ar-tile.on .gp-ar-auto rect[fill] { fill: var(--fg, #fff); }
.gp-slider { display: flex; align-items: center; gap: 12px; }
.gp-slider input[type=range] { flex: 1; min-width: 0; height: 20px; margin: 0; accent-color: #fff; background: transparent; }
.gp-slider output { min-width: 34px; color: var(--ink, #ededed); text-align: right; font-variant-numeric: tabular-nums; }
.gp-switch { position: relative; width: 36px; height: 20px; padding: 0; border: 1px solid var(--line-strong, rgba(255,255,255,.14)); border-radius: 10px; background: var(--surface-2, #161616); cursor: pointer; transition: background .14s ease-out; }
.gp-switch i { position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 50%; background: var(--ink-2, #a1a1a1); transition: transform .14s ease-out, background .14s ease-out; }
.gp-switch.on { background: var(--fg, #fff); }
.gp-switch.on i { transform: translateX(16px); background: var(--on-fg, #0a0a0a); }
.gp-static { color: var(--ink-2, #a1a1a1); }
.gp-stepper { display: inline-flex; align-items: center; gap: 2px; width: max-content; border: 1px solid var(--line, rgba(255,255,255,.08)); border-radius: var(--radius-s, 6px); background: var(--surface-2, #161616); }
.gp-stepper button { display: grid; width: 28px; height: 28px; place-items: center; padding: 0; border: 0; background: transparent; color: var(--ink-2, #a1a1a1); cursor: pointer; font-size: 15px; }
.gp-stepper button:hover { color: var(--ink, #ededed); }
.gp-stepper b { min-width: 24px; text-align: center; font-weight: 550; font-variant-numeric: tabular-nums; }
.gp-seed { display: flex; gap: 6px; }
.gp-seed input, .gp textarea { box-sizing: border-box; border: 1px solid var(--line, rgba(255,255,255,.08)); border-radius: var(--radius-s, 6px); background: var(--surface-2, #161616); color: var(--ink, #ededed); font: 12.5px/1.4 var(--font, system-ui); outline: none; }
.gp-seed input { flex: 1; min-width: 0; height: 28px; padding: 0 8px; }
.gp textarea { width: 100%; min-height: 64px; margin-top: 7px; padding: 8px 10px; resize: vertical; }
.gp-seed input:focus, .gp textarea:focus { box-shadow: 0 0 0 1px var(--fg, #fff); }
.gp-seed input:disabled { opacity: .45; }
.gp details summary { color: var(--ink-3, #6b6b6b); cursor: pointer; font-size: 10.5px; letter-spacing: .06em; text-transform: uppercase; list-style: none; }
.gp details summary::-webkit-details-marker { display: none; }
.gp details summary::after { content: " +"; }
.gp details[open] summary::after { content: " \\2212"; }`;
    document.head.append(style);
  }

  // Renders into `container`. onChange(values, key) fires after every edit with the NORMALIZED full values.
  // Text/number inputs update in place (focus is never lost); clicks re-render the controls.
  // opts: { kind, auto, skip:[ids to hide e.g. "mode"] }. Returns { update(entry, values), destroy() }.
  function render(container, entry, values, onChange, opts = {}) {
    injectStyle();
    const state = { entry, values: normalize(entry, values, opts.kind, opts) };
    const skip = new Set(opts.skip || []);
    const lbl = (c, v) => (c.labels ? c.labels[v] : c.id === "aspect" && v === "" ? "Auto" : c.id === "duration" ? `${v}s` : String(v));
    const chips = (c, cls) => `<div class="${cls}">${c.values.map((v) => `<button type="button" class="gp-chip${String(v) === String(state.values[c.id] ?? "") ? " on" : ""}" data-gp="${c.id}" data-val="${esc(v)}">${esc(lbl(c, v))}</button>`).join("")}</div>`;
    const aspectTiles = (c) => `<div class="gp-ar-grid">${c.values.map((v) => `<button type="button" class="gp-ar-tile${String(v) === String(state.values[c.id] ?? "") ? " on" : ""}" data-gp="${c.id}" data-val="${esc(v)}">${aspectPreviewMarkup(v)}<span>${esc(lbl(c, v))}</span></button>`).join("")}</div>`;
    function draw() {
      const v = state.values;
      container.innerHTML = `<div class="gp">${controls(state.entry, opts.kind, opts).filter((c) => !skip.has(c.id)).map((c) => {
        let inner = "";
        if (c.type === "aspect") inner = aspectTiles(c);
        else if (c.type === "chips") inner = chips(c, "gp-chips");
        else if (c.type === "segmented") inner = chips(c, "gp-seg");
        else if (c.type === "slider") inner = `<div class="gp-slider"><input type="range" data-gp-input="duration" min="${c.min}" max="${c.max}" step="${c.step}" value="${v.duration}" /><output>${durationLabel(Number(v.duration))}</output></div>`;
        else if (c.type === "toggle") inner = `<button type="button" class="gp-switch${v.audio ? " on" : ""}" data-gp-act="audio" role="switch" aria-checked="${v.audio ? "true" : "false"}"><i></i></button>`;
        else if (c.type === "static") inner = `<span class="gp-static">Sound ✓</span>`;
        else if (c.type === "stepper") inner = `<div class="gp-stepper"><button type="button" data-gp-act="count" data-delta="-1" title="Fewer">−</button><b>${v.count}</b><button type="button" data-gp-act="count" data-delta="1" title="More">+</button></div>`;
        else if (c.type === "seed") inner = `<div class="gp-seed"><button type="button" class="gp-chip${v.seedFixed ? "" : " on"}" data-gp-act="seed-mode" title="Use a new random seed every run">Random</button><input type="number" min="0" data-gp-input="seed" value="${esc(v.seed ?? "")}" placeholder="Seed"${v.seedFixed ? "" : " disabled"} /></div>`;
        else if (c.type === "text") return `<details${String(v.negative || "").trim() ? " open" : ""}><summary>Avoid</summary><textarea data-gp-input="negative" rows="3" placeholder="What to leave out">${esc(v.negative || "")}</textarea></details>`;
        return `<div class="gp-field"><span class="gp-label">${esc(c.label)}</span>${inner}</div>`;
      }).join("")}</div>`;
    }
    const emit = (key) => { state.values = normalize(state.entry, state.values, opts.kind, opts); onChange?.({ ...state.values }, key); };
    const click = (event) => {
      const chip = event.target.closest("[data-gp]");
      const act = event.target.closest("[data-gp-act]");
      if (chip) {
        const id = chip.dataset.gp;
        state.values[id] = id === "duration" ? Number(chip.dataset.val) : chip.dataset.val;
        emit(id); draw();
      } else if (act) {
        const v = state.values, a = act.dataset.gpAct;
        if (a === "audio") v.audio = !v.audio;
        else if (a === "count") v.count = Number(v.count) + Number(act.dataset.delta);
        else if (a === "seed-mode") { v.seedFixed = !v.seedFixed; if (v.seedFixed && (v.seed === "" || v.seed == null)) v.seed = Math.floor(Math.random() * 1e9); }
        emit(a === "audio" ? "audio" : a === "count" ? "count" : "seedFixed"); draw();
      }
    };
    const input = (event) => {
      const el = event.target.closest("[data-gp-input]");
      if (!el) return;
      const id = el.dataset.gpInput;
      state.values[id] = el.type === "number" || el.type === "range" ? (el.value === "" ? "" : Number(el.value)) : el.value;
      if (id === "duration") { const out = container.querySelector(".gp-slider output"); if (out) out.textContent = durationLabel(Number(el.value)); }
      state.values = id === "negative" || id === "seed" ? state.values : normalize(state.entry, state.values, opts.kind, opts);
      onChange?.({ ...state.values }, id);
    };
    container.addEventListener("click", click);
    container.addEventListener("input", input);
    draw();
    return {
      update(nextEntry, nextValues) { state.entry = nextEntry; state.values = normalize(nextEntry, nextValues, opts.kind, opts); draw(); },
      destroy() { container.removeEventListener("click", click); container.removeEventListener("input", input); container.innerHTML = ""; },
    };
  }

  window.GenParams = { ASPECTS, MODE_LABEL, caps, controls, modes, defaults, normalize, toOptions, count, summary, constraintSummary, render, durationLabel };
})();
