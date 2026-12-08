(() => {
  const MAX_WORK_SIDE = 2400;
  const MAX_HISTORY = 30;
  const SWATCHES = ["#ffffff", "#111115", "#ffd84d", "#ff5a5f", "#38bdf8", "#34d399", "#a78bfa", "#fb923c"];

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

  const state = {
    open: false,
    mode: "asset", // "asset" | "blank"
    asset: null,
    canvas: null,
    docWidth: 1024,
    docHeight: 1024,
    initialWidth: 1024,
    initialHeight: 1024,
    displayScale: 1,
    fitScale: 1,
    userZoom: 1,
    bgColor: "#141418",
    bgSrc: null,
    tool: "brush",
    color: "#ff5a5f",
    fillEnabled: false,
    strokeWidth: 6,
    opacity: 1,
    fontSize: 36,
    fontBold: true,
    textCallout: true,
    history: [],
    historyIndex: -1,
    restoringHistory: false,
    historyTimer: null,
    shapeOrigin: null,
    activeShape: null,
    eraserActive: false,
    eraserRemoved: false,
    crop: {
      active: false,
      aspect: "free",
      box: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 },
      drag: null,
    },
  };

  let uiWired = false;
  let resizeObserver = null;

  function els() {
    return {
      modal: $("#imageEditorModal"),
      badge: $("#imgEdBadge"),
      title: $("#imgEdTitle"),
      dims: $("#imgEdDims"),
      stage: $("#imgEdStage"),
      wrap: $("#imgEdCanvasWrap"),
      canvasEl: $("#imgEdCanvas"),
      cropOverlay: $("#imgEdCropOverlay"),
      cropBox: $("#imgEdCropBox"),
      cropDims: $("#imgEdCropDims"),
      undoBtn: $("#imgEdUndo"),
      redoBtn: $("#imgEdRedo"),
      zoomOutBtn: $("#imgEdZoomOut"),
      zoomInBtn: $("#imgEdZoomIn"),
      zoomLabel: $("#imgEdZoomLabel"),
      zoomFitBtn: $("#imgEdZoomFit"),
      clearBtn: $("#imgEdClear"),
      closeBtn: $("#imgEdClose"),
      colorInput: $("#imgEdColorPicker"),
      swatchesHost: $("#imgEdSwatches"),
      fillToggle: $("#imgEdFillToggle"),
      sizeRange: $("#imgEdSizeRange"),
      sizeVal: $("#imgEdSizeVal"),
      opacityRange: $("#imgEdOpacityRange"),
      opacityVal: $("#imgEdOpacityVal"),
      textSection: $("#imgEdTextSection"),
      fontSizeInput: $("#imgEdFontSize"),
      fontSizeVal: $("#imgEdFontSizeVal"),
      boldBtn: $("#imgEdBoldBtn"),
      calloutBtn: $("#imgEdCalloutBtn"),
      cropSection: $("#imgEdCropSection"),
      cropAspect: $("#imgEdCropAspect"),
      cropApplyBtn: $("#imgEdCropApply"),
      cropCancelBtn: $("#imgEdCropCancel"),
      blankWrap: $("#imgEdBlankWrap"),
      canvasBtn: $("#imgEdCanvasBtn"),
      canvasPop: $("#imgEdCanvasPop"),
      blankPreset: $("#imgEdBlankPreset"),
      blankCustomWrap: $("#imgEdBlankCustomWrap"),
      blankWidth: $("#imgEdBlankWidth"),
      blankHeight: $("#imgEdBlankHeight"),
      blankResizeApply: $("#imgEdBlankResizeApply"),
      blankBgColor: $("#imgEdBlankBgColor"),
      transformBtn: $("#imgEdTransformBtn"),
      transformPop: $("#imgEdTransformPop"),
      status: $("#imgEdStatus"),
      downloadBtn: $("#imgEdDownload"),
      replaceBtn: $("#imgEdReplace"),
      saveNewBtn: $("#imgEdSaveNew"),
    };
  }

  function setStatus(text, tone = "") {
    const el = els().status;
    if (!el) return;
    el.textContent = text || "";
    if (tone) el.dataset.state = tone;
    else delete el.dataset.state;
  }

  function hexToRgba(hex, alpha) {
    const clean = String(hex || "#ffffff").replace("#", "");
    const full = clean.length === 3
      ? clean.split("").map((ch) => ch + ch).join("")
      : clean.padEnd(6, "0").slice(0, 6);
    const num = Number.parseInt(full, 16);
    if (!Number.isFinite(num)) return `rgba(255,255,255,${alpha})`;
    const r = (num >> 16) & 255;
    const g = (num >> 8) & 255;
    const b = num & 255;
    return `rgba(${r},${g},${b},${clamp(Number(alpha) || 1, 0.05, 1)})`;
  }

  function parseAspect(value) {
    if (!value || value === "free") return null;
    const parts = String(value).split(":").map(Number);
    if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
    return parts[0] / parts[1];
  }

  function updateDimsLabel() {
    const { dims } = els();
    if (dims) dims.textContent = `${state.docWidth} × ${state.docHeight} px`;
  }

  function updateHistoryButtons() {
    const { undoBtn, redoBtn } = els();
    if (undoBtn) undoBtn.disabled = state.historyIndex <= 0;
    if (redoBtn) redoBtn.disabled = state.historyIndex < 0 || state.historyIndex >= state.history.length - 1;
  }

  function updateZoomUI() {
    const { zoomLabel } = els();
    if (zoomLabel) zoomLabel.textContent = `${Math.round(state.displayScale * 100)}%`;
  }

  function fitViewport() {
    const { stage, wrap } = els();
    if (!stage || !state.canvas || !state.open) return;
    const rect = stage.getBoundingClientRect();
    if (rect.width < 40 || rect.height < 40) return;
    const availW = Math.max(120, rect.width - 56);
    const availH = Math.max(120, rect.height - 56);
    state.fitScale = Math.min(availW / state.docWidth, availH / state.docHeight, 1);
    state.displayScale = clamp(state.fitScale * state.userZoom, 0.08, 4);
    const cssW = Math.max(40, Math.round(state.docWidth * state.displayScale));
    const cssH = Math.max(40, Math.round(state.docHeight * state.displayScale));
    state.canvas.setDimensions({ width: cssW, height: cssH });
    state.canvas.setZoom(state.displayScale);
    if (wrap) {
      wrap.style.width = `${cssW}px`;
      wrap.style.height = `${cssH}px`;
      wrap.classList.toggle("checkerboard", !state.bgSrc && state.bgColor === "transparent");
    }
    state.canvas.requestRenderAll();
    updateZoomUI();
    renderCropOverlay();
  }

  function loadImageFromSrc(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("Could not load image into editor."));
      img.src = src;
    });
  }

  function applyBackgroundImage(src) {
    return new Promise((resolve, reject) => {
      if (!src || !state.canvas) {
        if (state.canvas) state.canvas.setBackgroundImage(null, () => {
          state.canvas.renderAll();
          resolve();
        });
        else resolve();
        return;
      }
      window.fabric.Image.fromURL(
        src,
        (fabImg) => {
          if (!fabImg || !state.canvas) { reject(new Error("Background image failed to decode.")); return; }
          fabImg.set({
            originX: "left",
            originY: "top",
            left: 0,
            top: 0,
            scaleX: state.docWidth / Math.max(1, fabImg.width || state.docWidth),
            scaleY: state.docHeight / Math.max(1, fabImg.height || state.docHeight),
            selectable: false,
            evented: false,
          });
          state.canvas.setBackgroundImage(fabImg, () => {
            state.canvas.renderAll();
            resolve();
          });
        },
        { crossOrigin: "anonymous" },
      );
    });
  }

  function captureSnapshot() {
    if (!state.canvas) return null;
    return {
      docWidth: state.docWidth,
      docHeight: state.docHeight,
      bgColor: state.bgColor,
      bgSrc: state.bgSrc,
      json: state.canvas.toJSON(["data"]),
    };
  }

  function pushHistoryNow() {
    if (!state.canvas || state.restoringHistory) return;
    const snap = captureSnapshot();
    if (!snap) return;
    const current = state.history[state.historyIndex];
    const serialized = JSON.stringify(snap);
    if (current && JSON.stringify(current) === serialized) return;
    state.history = state.history.slice(0, state.historyIndex + 1);
    state.history.push(snap);
    if (state.history.length > MAX_HISTORY) state.history.shift();
    state.historyIndex = state.history.length - 1;
    updateHistoryButtons();
  }

  function scheduleHistoryPush() {
    if (state.restoringHistory) return;
    window.clearTimeout(state.historyTimer);
    state.historyTimer = window.setTimeout(() => pushHistoryNow(), 80);
  }

  async function restoreSnapshot(snap) {
    if (!snap || !state.canvas) return;
    state.restoringHistory = true;
    try {
      state.docWidth = snap.docWidth;
      state.docHeight = snap.docHeight;
      state.bgColor = snap.bgColor;
      state.bgSrc = snap.bgSrc;
      state.canvas.clear();
      state.canvas.backgroundColor = !snap.bgSrc && snap.bgColor !== "transparent" ? snap.bgColor : null;
      await applyBackgroundImage(snap.bgSrc);
      await new Promise((resolve) => {
        state.canvas.loadFromJSON(snap.json, () => {
          state.canvas.renderAll();
          resolve();
        });
      });
      fitViewport();
      updateDimsLabel();
      updateBlankControlsUI();
      updateInspectorFromSelection();
    } finally {
      state.restoringHistory = false;
      updateHistoryButtons();
    }
  }

  async function undo() {
    if (state.historyIndex <= 0) return;
    state.historyIndex -= 1;
    await restoreSnapshot(state.history[state.historyIndex]);
    setStatus("Undid action");
  }

  async function redo() {
    if (state.historyIndex >= state.history.length - 1) return;
    state.historyIndex += 1;
    await restoreSnapshot(state.history[state.historyIndex]);
    setStatus("Redid action");
  }

  function updateToolButtonsUI() {
    $$("[data-img-tool]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.imgTool === state.tool);
    });
    const { textSection, cropSection, stage } = els();
    const activeObj = state.canvas?.getActiveObject();
    const showText = state.tool === "text" || activeObj?.type === "i-text";
    if (textSection) textSection.hidden = !showText;
    if (cropSection) cropSection.hidden = !state.crop.active;
    if (stage) stage.dataset.tool = state.tool;
  }

  function syncBrush() {
    if (!state.canvas) return;
    const brush = state.canvas.freeDrawingBrush || new window.fabric.PencilBrush(state.canvas);
    state.canvas.freeDrawingBrush = brush;
    if (state.tool === "marker") {
      brush.color = hexToRgba(state.color, Math.min(0.45, state.opacity * 0.42));
      brush.width = Math.max(12, state.strokeWidth * 3);
    } else {
      brush.color = hexToRgba(state.color, state.opacity);
      brush.width = state.strokeWidth;
    }
    brush.decimate = 2;
  }

  function setTool(toolName) {
    if (!state.canvas) return;
    const prevTool = state.tool;
    state.tool = toolName;

    if (toolName === "crop") {
      activateCrop();
    } else if (prevTool === "crop" && state.crop.active) {
      cancelCrop(false);
    }

    const drawing = toolName === "brush" || toolName === "marker";
    state.canvas.isDrawingMode = drawing;
    state.canvas.selection = toolName === "select";
    state.canvas.skipTargetFind = toolName !== "select" && toolName !== "eraser";
    state.canvas.defaultCursor = toolName === "select"
      ? "default"
      : toolName === "text"
        ? "text"
        : toolName === "eraser"
          ? "cell"
          : "crosshair";

    if (toolName !== "select") {
      const active = state.canvas.getActiveObject();
      if (active?.isEditing) active.exitEditing();
      state.canvas.discardActiveObject();
      state.canvas.requestRenderAll();
    }

    syncBrush();
    updateToolButtonsUI();
  }

  function createArrowGroup(x1, y1, x2, y2, color, strokeWidth, opacity) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const angle = Math.atan2(dy, dx);
    const angleDeg = (angle * 180) / Math.PI;
    const headLen = clamp(strokeWidth * 3.1, 14, 42);
    const lineEndX = x2 - Math.cos(angle) * (headLen * 0.55);
    const lineEndY = y2 - Math.sin(angle) * (headLen * 0.55);

    const line = new window.fabric.Line([x1, y1, lineEndX, lineEndY], {
      stroke: color,
      strokeWidth,
      strokeLineCap: "round",
      originX: "center",
      originY: "center",
    });
    const head = new window.fabric.Triangle({
      left: x2,
      top: y2,
      width: headLen,
      height: headLen,
      fill: color,
      originX: "center",
      originY: "center",
      angle: angleDeg + 90,
    });
    const group = new window.fabric.Group([line, head], {
      opacity,
      data: { kind: "arrow", baseColor: color, baseStrokeWidth: strokeWidth },
    });
    return group;
  }

  function applyStyleToSelection(prop) {
    if (!state.canvas) return;
    const active = state.canvas.getActiveObjects();
    if (!active.length) return;
    let changed = false;
    active.forEach((obj) => {
      if (prop === "opacity") {
        obj.set("opacity", state.opacity);
        changed = true;
      } else if (obj.type === "i-text") {
        if (prop === "color") {
          if (state.textCallout) {
            obj.set({
              fill: state.color.toLowerCase() === "#ffffff" ? "#111115" : "#ffffff",
              backgroundColor: state.color,
            });
          } else {
            obj.set({ fill: state.color, backgroundColor: "" });
          }
          changed = true;
        } else if (prop === "fontSize") {
          obj.set("fontSize", state.fontSize);
          changed = true;
        } else if (prop === "bold") {
          obj.set("fontWeight", state.fontBold ? "700" : "400");
          changed = true;
        } else if (prop === "callout") {
          if (state.textCallout) {
            const bg = obj.backgroundColor || obj.fill || state.color;
            obj.set({
              backgroundColor: bg,
              fill: bg.toLowerCase() === "#ffffff" ? "#111115" : "#ffffff",
              padding: 10,
            });
          } else {
            const color = obj.backgroundColor || obj.fill || state.color;
            obj.set({ fill: color, backgroundColor: "", padding: 0 });
          }
          changed = true;
        }
      } else if (obj.data?.kind === "arrow" && obj.type === "group") {
        const items = obj.getObjects();
        if (prop === "color") {
          items.forEach((child) => {
            if (child.type === "line") child.set("stroke", state.color);
            else child.set("fill", state.color);
          });
          obj.data.baseColor = state.color;
          changed = true;
        } else if (prop === "strokeWidth") {
          items.forEach((child) => {
            if (child.type === "line") child.set("strokeWidth", state.strokeWidth);
          });
          obj.data.baseStrokeWidth = state.strokeWidth;
          changed = true;
        }
      } else {
        if (prop === "color") {
          if (obj.stroke) obj.set("stroke", state.color);
          if (state.fillEnabled || obj.type === "triangle") obj.set("fill", hexToRgba(state.color, obj.type === "path" ? 0 : 0.28));
          changed = true;
        } else if (prop === "strokeWidth") {
          if (obj.stroke !== undefined) obj.set("strokeWidth", state.strokeWidth);
          changed = true;
        } else if (prop === "fill" && obj.type !== "path" && obj.type !== "line") {
          obj.set("fill", state.fillEnabled ? hexToRgba(state.color, 0.28) : "transparent");
          changed = true;
        }
      }
      obj.setCoords();
    });
    if (changed) {
      state.canvas.requestRenderAll();
      scheduleHistoryPush();
    }
  }

  function updateStyleControlsUI() {
    const {
      colorInput, swatchesHost, fillToggle, sizeRange, sizeVal,
      opacityRange, opacityVal, fontSizeInput, fontSizeVal, boldBtn, calloutBtn,
    } = els();
    if (colorInput) colorInput.value = state.color;
    if (swatchesHost) {
      $$(".img-ed-swatch", swatchesHost).forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.color.toLowerCase() === state.color.toLowerCase());
      });
    }
    if (fillToggle) {
      fillToggle.setAttribute("aria-pressed", String(state.fillEnabled));
      fillToggle.classList.toggle("active", state.fillEnabled);
      fillToggle.textContent = state.fillEnabled ? "Fill: On" : "Fill: Off";
    }
    if (sizeRange) sizeRange.value = String(state.strokeWidth);
    if (sizeVal) sizeVal.textContent = `${state.strokeWidth}px`;
    if (opacityRange) opacityRange.value = String(Math.round(state.opacity * 100));
    if (opacityVal) opacityVal.textContent = `${Math.round(state.opacity * 100)}%`;
    if (fontSizeInput) fontSizeInput.value = String(state.fontSize);
    if (fontSizeVal) fontSizeVal.textContent = `${state.fontSize}px`;
    if (boldBtn) boldBtn.classList.toggle("active", state.fontBold);
    if (calloutBtn) calloutBtn.classList.toggle("active", state.textCallout);
    syncBrush();
  }

  function updateInspectorFromSelection() {
    updateToolButtonsUI();
    const active = state.canvas?.getActiveObject();
    if (!active) return;
    if (active.type === "i-text") {
      if (Number.isFinite(active.fontSize)) state.fontSize = clamp(Math.round(active.fontSize), 12, 120);
      state.fontBold = active.fontWeight === "bold" || Number(active.fontWeight) >= 600;
      state.textCallout = Boolean(active.backgroundColor);
      if (active.backgroundColor) state.color = active.backgroundColor;
      else if (typeof active.fill === "string" && active.fill.startsWith("#")) state.color = active.fill;
      updateStyleControlsUI();
    }
  }

  function updateBlankControlsUI() {
    const { blankWrap, blankWidth, blankHeight, blankBgColor } = els();
    if (!blankWrap) return;
    blankWrap.hidden = state.mode !== "blank";
    if (blankWidth) blankWidth.value = String(state.docWidth);
    if (blankHeight) blankHeight.value = String(state.docHeight);
    if (blankBgColor && state.bgColor !== "transparent") blankBgColor.value = state.bgColor;
    $$("[data-blank-bg]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.blankBg.toLowerCase() === String(state.bgColor).toLowerCase());
    });
  }

  function renderCropOverlay() {
    const { cropOverlay, cropBox, cropDims, wrap } = els();
    if (!cropOverlay || !cropBox || !wrap) return;
    cropOverlay.hidden = !state.crop.active;
    if (!state.crop.active) return;
    const w = wrap.offsetWidth || 1;
    const h = wrap.offsetHeight || 1;
    cropOverlay.style.width = `${w}px`;
    cropOverlay.style.height = `${h}px`;
    const box = state.crop.box;
    cropBox.style.left = `${box.x * 100}%`;
    cropBox.style.top = `${box.y * 100}%`;
    cropBox.style.width = `${box.w * 100}%`;
    cropBox.style.height = `${box.h * 100}%`;
    if (cropDims) {
      const pxW = Math.max(1, Math.round(box.w * state.docWidth));
      const pxH = Math.max(1, Math.round(box.h * state.docHeight));
      cropDims.textContent = `${pxW} × ${pxH} px`;
    }
  }

  function constrainCropAspect(box, aspectValue, anchorCorner = "se") {
    const ratio = parseAspect(aspectValue);
    if (!ratio) return box;
    const docRatio = state.docWidth / Math.max(1, state.docHeight);
    // normalizedRatio = (box.w / box.h) = ratio / docRatio
    const normRatio = ratio / docRatio;
    let { x, y, w, h } = box;
    const right = x + w;
    const bottom = y + h;
    h = w / normRatio;
    if (y + h > 1) {
      h = 1 - y;
      w = h * normRatio;
    }
    if (x + w > 1) {
      w = 1 - x;
      h = w / normRatio;
    }
    if (anchorCorner.includes("w")) x = clamp(right - w, 0, 1 - w);
    if (anchorCorner.includes("n")) y = clamp(bottom - h, 0, 1 - h);
    return { x, y, w: clamp(w, 0.04, 1 - x), h: clamp(h, 0.04, 1 - y) };
  }

  function activateCrop() {
    state.crop.active = true;
    state.crop.box = constrainCropAspect({ x: 0.08, y: 0.08, w: 0.84, h: 0.84 }, state.crop.aspect);
    updateToolButtonsUI();
    renderCropOverlay();
    setStatus("Drag handles to adjust crop area, then Apply crop");
  }

  function cancelCrop(switchBackToSelect = true) {
    state.crop.active = false;
    state.crop.drag = null;
    renderCropOverlay();
    if (switchBackToSelect && state.tool === "crop") setTool("select");
    else updateToolButtonsUI();
  }

  function exportDataUrl({ cropRect = null } = {}) {
    if (!state.canvas) return "";
    const active = state.canvas.getActiveObject();
    if (active?.isEditing) active.exitEditing();
    state.canvas.discardActiveObject();
    state.canvas.renderAll();

    const multiplier = 1 / Math.max(0.01, state.displayScale);
    if (!cropRect) {
      return state.canvas.toDataURL({
        format: "png",
        multiplier,
      });
    }
    return state.canvas.toDataURL({
      format: "png",
      multiplier,
      left: cropRect.left * state.displayScale,
      top: cropRect.top * state.displayScale,
      width: cropRect.width * state.displayScale,
      height: cropRect.height * state.displayScale,
    });
  }

  async function bakeFullCanvas(transformFn) {
    const fullSrc = exportDataUrl();
    const img = await loadImageFromSrc(fullSrc);
    const result = transformFn(img);
    state.docWidth = result.width;
    state.docHeight = result.height;
    state.bgSrc = result.dataUrl;
    state.bgColor = "#141418";
    state.canvas.clear();
    state.canvas.backgroundColor = null;
    await applyBackgroundImage(result.dataUrl);
    fitViewport();
    updateDimsLabel();
    pushHistoryNow();
  }

  async function applyCrop() {
    if (!state.crop.active || !state.canvas) return;
    const { x, y, w, h } = state.crop.box;
    const sx = clamp(Math.round(x * state.docWidth), 0, state.docWidth - 2);
    const sy = clamp(Math.round(y * state.docHeight), 0, state.docHeight - 2);
    const sw = clamp(Math.round(w * state.docWidth), 16, state.docWidth - sx);
    const sh = clamp(Math.round(h * state.docHeight), 16, state.docHeight - sy);
    setStatus("Applying crop…", "busy");
    try {
      await bakeFullCanvas((img) => {
        const off = document.createElement("canvas");
        off.width = sw;
        off.height = sh;
        const ctx = off.getContext("2d");
        ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
        return { width: sw, height: sh, dataUrl: off.toDataURL("image/png") };
      });
      state.crop.active = false;
      setTool("select");
      setStatus(`Cropped to ${sw} × ${sh} px`, "success");
    } catch (error) {
      setStatus(error.message || "Crop failed", "error");
    }
  }

  async function transformCanvas(kind) {
    if (!state.canvas) return;
    try {
      await bakeFullCanvas((img) => {
        const rotate = kind === "rot-cw" || kind === "rot-ccw";
        const outW = rotate ? img.naturalHeight || state.docHeight : img.naturalWidth || state.docWidth;
        const outH = rotate ? img.naturalWidth || state.docWidth : img.naturalHeight || state.docHeight;
        const off = document.createElement("canvas");
        off.width = outW;
        off.height = outH;
        const ctx = off.getContext("2d");
        ctx.translate(outW / 2, outH / 2);
        if (kind === "rot-cw") ctx.rotate(Math.PI / 2);
        else if (kind === "rot-ccw") ctx.rotate(-Math.PI / 2);
        else if (kind === "flip-h") ctx.scale(-1, 1);
        else if (kind === "flip-v") ctx.scale(1, -1);
        ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
        return { width: outW, height: outH, dataUrl: off.toDataURL("image/png") };
      });
      setStatus("Transform applied", "success");
    } catch (error) {
      setStatus(error.message || "Transform failed", "error");
    }
  }

  function handleEraserAt(pointer) {
    if (!state.canvas || !pointer) return;
    const radius = Math.max(8, state.strokeWidth * 1.4);
    const hitRect = new window.fabric.Rect({
      left: pointer.x - radius,
      top: pointer.y - radius,
      width: radius * 2,
      height: radius * 2,
      originX: "left",
      originY: "top",
    });
    hitRect.setCoords();
    const toRemove = state.canvas.getObjects().filter((obj) => (
      obj.intersectsWithObject(hitRect) || obj.containsPoint(pointer)
    ));
    if (toRemove.length) {
      toRemove.forEach((obj) => state.canvas.remove(obj));
      state.canvas.requestRenderAll();
      state.eraserRemoved = true;
    }
  }

  function initFabricCanvas() {
    if (state.canvas || !window.fabric) return;
    const { canvasEl } = els();
    const canvas = new window.fabric.Canvas(canvasEl, {
      preserveObjectStacking: true,
      stopContextMenu: true,
      fireRightClick: false,
      selectionColor: "rgba(167, 139, 250, 0.14)",
      selectionBorderColor: "#a78bfa",
      selectionLineWidth: 1.5,
    });
    window.fabric.Object.prototype.transparentCorners = false;
    window.fabric.Object.prototype.cornerColor = "#ffffff";
    window.fabric.Object.prototype.cornerStrokeColor = "#a78bfa";
    window.fabric.Object.prototype.borderColor = "#a78bfa";
    window.fabric.Object.prototype.cornerSize = 9;
    window.fabric.Object.prototype.cornerStyle = "circle";

    canvas.on("path:created", () => scheduleHistoryPush());
    canvas.on("object:modified", () => scheduleHistoryPush());
    canvas.on("selection:created", () => updateInspectorFromSelection());
    canvas.on("selection:updated", () => updateInspectorFromSelection());
    canvas.on("selection:cleared", () => updateToolButtonsUI());

    canvas.on("mouse:down", (opt) => {
      const pointer = canvas.getPointer(opt.e);
      if (state.tool === "eraser") {
        state.eraserActive = true;
        state.eraserRemoved = false;
        handleEraserAt(pointer);
        return;
      }
      if (state.tool === "text") {
        const bg = state.textCallout ? state.color : "";
        const fill = state.textCallout
          ? (state.color.toLowerCase() === "#ffffff" ? "#111115" : "#ffffff")
          : state.color;
        const text = new window.fabric.IText("Text", {
          left: pointer.x,
          top: pointer.y,
          fontFamily: "'Plus Jakarta Sans', 'Inter', sans-serif",
          fontSize: state.fontSize,
          fontWeight: state.fontBold ? "700" : "500",
          fill,
          backgroundColor: bg,
          padding: state.textCallout ? 10 : 0,
          opacity: state.opacity,
          originX: "left",
          originY: "top",
        });
        canvas.add(text);
        canvas.setActiveObject(text);
        setTool("select");
        text.enterEditing();
        text.selectAll();
        canvas.requestRenderAll();
        scheduleHistoryPush();
        return;
      }
      if (!["arrow", "line", "rect", "ellipse"].includes(state.tool)) return;
      state.shapeOrigin = { x: pointer.x, y: pointer.y };
      const stroke = state.color;
      const strokeWidth = state.strokeWidth;
      const fill = state.fillEnabled ? hexToRgba(state.color, 0.28) : "transparent";

      if (state.tool === "rect") {
        state.activeShape = new window.fabric.Rect({
          left: pointer.x,
          top: pointer.y,
          width: 2,
          height: 2,
          fill,
          stroke,
          strokeWidth,
          rx: 4,
          ry: 4,
          opacity: state.opacity,
          selectable: false,
        });
      } else if (state.tool === "ellipse") {
        state.activeShape = new window.fabric.Ellipse({
          left: pointer.x,
          top: pointer.y,
          rx: 1,
          ry: 1,
          fill,
          stroke,
          strokeWidth,
          opacity: state.opacity,
          originX: "left",
          originY: "top",
          selectable: false,
        });
      } else if (state.tool === "line") {
        state.activeShape = new window.fabric.Line([pointer.x, pointer.y, pointer.x, pointer.y], {
          stroke,
          strokeWidth,
          strokeLineCap: "round",
          opacity: state.opacity,
          selectable: false,
        });
      } else if (state.tool === "arrow") {
        state.activeShape = createArrowGroup(
          pointer.x,
          pointer.y,
          pointer.x + 2,
          pointer.y + 2,
          stroke,
          strokeWidth,
          state.opacity,
        );
        state.activeShape.set({ selectable: false });
      }
      if (state.activeShape) {
        canvas.add(state.activeShape);
        canvas.requestRenderAll();
      }
    });

    canvas.on("mouse:move", (opt) => {
      const pointer = canvas.getPointer(opt.e);
      if (state.tool === "eraser" && state.eraserActive) {
        handleEraserAt(pointer);
        return;
      }
      if (!state.shapeOrigin || !state.activeShape) return;
      const { x: ox, y: oy } = state.shapeOrigin;
      if (state.tool === "rect") {
        state.activeShape.set({
          left: Math.min(ox, pointer.x),
          top: Math.min(oy, pointer.y),
          width: Math.max(2, Math.abs(pointer.x - ox)),
          height: Math.max(2, Math.abs(pointer.y - oy)),
        });
      } else if (state.tool === "ellipse") {
        state.activeShape.set({
          left: Math.min(ox, pointer.x),
          top: Math.min(oy, pointer.y),
          rx: Math.max(1, Math.abs(pointer.x - ox) / 2),
          ry: Math.max(1, Math.abs(pointer.y - oy) / 2),
        });
      } else if (state.tool === "line") {
        state.activeShape.set({ x2: pointer.x, y2: pointer.y });
      } else if (state.tool === "arrow") {
        canvas.remove(state.activeShape);
        state.activeShape = createArrowGroup(
          ox,
          oy,
          pointer.x,
          pointer.y,
          state.color,
          state.strokeWidth,
          state.opacity,
        );
        state.activeShape.set({ selectable: false });
        canvas.add(state.activeShape);
      }
      state.activeShape.setCoords();
      canvas.requestRenderAll();
    });

    canvas.on("mouse:up", () => {
      if (state.tool === "eraser" && state.eraserActive) {
        state.eraserActive = false;
        if (state.eraserRemoved) pushHistoryNow();
        state.eraserRemoved = false;
        return;
      }
      if (!state.shapeOrigin || !state.activeShape) return;
      const shape = state.activeShape;
      const ox = state.shapeOrigin.x;
      const oy = state.shapeOrigin.y;
      state.shapeOrigin = null;
      state.activeShape = null;

      const tooSmall = (shape.width || 0) < 4 && (shape.height || 0) < 4 && Math.hypot((shape.x2 ?? ox) - ox, (shape.y2 ?? oy) - oy) < 4;
      if (tooSmall) {
        canvas.remove(shape);
        canvas.requestRenderAll();
        return;
      }
      shape.set({ selectable: true });
      shape.setCoords();
      canvas.requestRenderAll();
      pushHistoryNow();
    });

    state.canvas = canvas;
  }

  function wireCropInteractions() {
    const { cropOverlay } = els();
    if (!cropOverlay) return;
    cropOverlay.addEventListener("pointerdown", (event) => {
      if (!state.crop.active) return;
      const handle = event.target.closest?.("[data-img-crop-handle]");
      const isBox = event.target.closest?.("#imgEdCropBox");
      if (!handle && !isBox) return;
      event.preventDefault();
      event.stopPropagation();
      const rect = cropOverlay.getBoundingClientRect();
      state.crop.drag = {
        mode: handle ? handle.dataset.imgCropHandle : "move",
        startX: event.clientX,
        startY: event.clientY,
        rect,
        startBox: { ...state.crop.box },
      };
      cropOverlay.setPointerCapture(event.pointerId);
    });

    cropOverlay.addEventListener("pointermove", (event) => {
      const drag = state.crop.drag;
      if (!drag) return;
      const dx = (event.clientX - drag.startX) / Math.max(1, drag.rect.width);
      const dy = (event.clientY - drag.startY) / Math.max(1, drag.rect.height);
      const b = drag.startBox;
      let next = { ...b };
      if (drag.mode === "move") {
        next.x = clamp(b.x + dx, 0, 1 - b.w);
        next.y = clamp(b.y + dy, 0, 1 - b.h);
      } else {
        let left = b.x;
        let top = b.y;
        let right = b.x + b.w;
        let bottom = b.y + b.h;
        if (drag.mode.includes("w")) left = clamp(b.x + dx, 0, right - 0.04);
        if (drag.mode.includes("e")) right = clamp(b.x + b.w + dx, left + 0.04, 1);
        if (drag.mode.includes("n")) top = clamp(b.y + dy, 0, bottom - 0.04);
        if (drag.mode.includes("s")) bottom = clamp(b.y + b.h + dy, top + 0.04, 1);
        next = constrainCropAspect(
          { x: left, y: top, w: right - left, h: bottom - top },
          state.crop.aspect,
          drag.mode,
        );
      }
      state.crop.box = next;
      renderCropOverlay();
    });

    const endCropDrag = (event) => {
      if (!state.crop.drag) return;
      state.crop.drag = null;
      try { cropOverlay.releasePointerCapture(event.pointerId); } catch { /* ignore */ }
    };
    cropOverlay.addEventListener("pointerup", endCropDrag);
    cropOverlay.addEventListener("pointercancel", endCropDrag);
  }

  function wireUI() {
    if (uiWired) return;
    uiWired = true;
    const dom = els();
    if (!dom.modal) return;

    if (dom.swatchesHost) {
      dom.swatchesHost.innerHTML = SWATCHES.map((hex) => (
        `<button type="button" class="img-ed-swatch" data-color="${hex}" style="background:${hex}" title="${hex}" aria-label="Color ${hex}"></button>`
      )).join("");
      dom.swatchesHost.addEventListener("click", (event) => {
        const swatch = event.target.closest?.("[data-color]");
        if (!swatch) return;
        state.color = swatch.dataset.color;
        updateStyleControlsUI();
        applyStyleToSelection("color");
      });
    }

    dom.colorInput?.addEventListener("input", () => {
      state.color = dom.colorInput.value;
      updateStyleControlsUI();
      applyStyleToSelection("color");
    });

    dom.fillToggle?.addEventListener("click", () => {
      state.fillEnabled = !state.fillEnabled;
      updateStyleControlsUI();
      applyStyleToSelection("fill");
    });

    dom.sizeRange?.addEventListener("input", () => {
      state.strokeWidth = clamp(Number(dom.sizeRange.value) || 4, 1, 48);
      updateStyleControlsUI();
      applyStyleToSelection("strokeWidth");
    });

    dom.opacityRange?.addEventListener("input", () => {
      state.opacity = clamp((Number(dom.opacityRange.value) || 100) / 100, 0.1, 1);
      updateStyleControlsUI();
      applyStyleToSelection("opacity");
    });

    dom.fontSizeInput?.addEventListener("input", () => {
      state.fontSize = clamp(Number(dom.fontSizeInput.value) || 32, 12, 96);
      updateStyleControlsUI();
      applyStyleToSelection("fontSize");
    });

    dom.boldBtn?.addEventListener("click", () => {
      state.fontBold = !state.fontBold;
      updateStyleControlsUI();
      applyStyleToSelection("bold");
    });

    dom.calloutBtn?.addEventListener("click", () => {
      state.textCallout = !state.textCallout;
      updateStyleControlsUI();
      applyStyleToSelection("callout");
    });

    $$("[data-img-tool]").forEach((btn) => {
      btn.addEventListener("click", () => setTool(btn.dataset.imgTool));
    });

    $$("[data-img-transform]").forEach((btn) => {
      btn.addEventListener("click", () => transformCanvas(btn.dataset.imgTransform));
    });

    dom.cropAspect?.addEventListener("change", () => {
      state.crop.aspect = dom.cropAspect.value;
      if (state.crop.active) {
        state.crop.box = constrainCropAspect(state.crop.box, state.crop.aspect);
        renderCropOverlay();
      }
    });
    dom.cropApplyBtn?.addEventListener("click", applyCrop);
    dom.cropCancelBtn?.addEventListener("click", () => cancelCrop(true));

    dom.blankPreset?.addEventListener("change", async () => {
      const value = dom.blankPreset.value;
      if (dom.blankCustomWrap) dom.blankCustomWrap.hidden = value !== "custom";
      if (value !== "custom" && value.includes("x")) {
        const [w, h] = value.split("x").map(Number);
        if (w > 0 && h > 0) await resizeBlankCanvas(w, h);
      }
    });

    dom.blankResizeApply?.addEventListener("click", async () => {
      const w = clamp(Number(dom.blankWidth?.value) || 1024, 128, 3840);
      const h = clamp(Number(dom.blankHeight?.value) || 1024, 128, 3840);
      await resizeBlankCanvas(w, h);
    });

    $$("[data-blank-bg]").forEach((btn) => {
      btn.addEventListener("click", () => applyBlankBackground(btn.dataset.blankBg));
    });
    dom.blankBgColor?.addEventListener("input", () => applyBlankBackground(dom.blankBgColor.value));

    dom.undoBtn?.addEventListener("click", undo);
    dom.redoBtn?.addEventListener("click", redo);
    dom.zoomOutBtn?.addEventListener("click", () => { state.userZoom = clamp(state.userZoom * 0.85, 0.2, 4); fitViewport(); });
    dom.zoomInBtn?.addEventListener("click", () => { state.userZoom = clamp(state.userZoom * 1.18, 0.2, 4); fitViewport(); });
    dom.zoomFitBtn?.addEventListener("click", () => { state.userZoom = 1; fitViewport(); });

    dom.clearBtn?.addEventListener("click", () => {
      if (!state.canvas) return;
      const objects = state.canvas.getObjects();
      if (!objects.length) return;
      objects.forEach((obj) => state.canvas.remove(obj));
      state.canvas.discardActiveObject();
      state.canvas.requestRenderAll();
      pushHistoryNow();
      setStatus("Cleared drawings");
    });

    dom.closeBtn?.addEventListener("click", close);
    dom.canvasBtn?.addEventListener("click", (event) => {
      event.stopPropagation();
      if (dom.transformPop) dom.transformPop.hidden = true;
      if (dom.canvasPop) dom.canvasPop.hidden = !dom.canvasPop.hidden;
    });
    dom.transformBtn?.addEventListener("click", (event) => {
      event.stopPropagation();
      if (dom.canvasPop) dom.canvasPop.hidden = true;
      if (dom.transformPop) dom.transformPop.hidden = !dom.transformPop.hidden;
    });
    dom.modal.addEventListener("click", (event) => {
      if (dom.canvasPop && !dom.canvasPop.hidden && !event.target.closest("#imgEdBlankWrap")) dom.canvasPop.hidden = true;
      if (dom.transformPop && !dom.transformPop.hidden && !event.target.closest("#imgEdTransformPop") && !event.target.closest("#imgEdTransformBtn")) dom.transformPop.hidden = true;
      if (event.target === dom.modal || event.target === dom.stage) return;
    });

    dom.downloadBtn?.addEventListener("click", () => {
      const dataUrl = exportDataUrl();
      if (!dataUrl) return;
      const link = document.createElement("a");
      const base = (dom.title?.textContent || "image").replace(/\.[^.]+$/, "");
      link.href = dataUrl;
      link.download = `${base}.png`;
      link.click();
      setStatus("Downloaded PNG", "success");
    });

    dom.replaceBtn?.addEventListener("click", async () => {
      const A = window.AICanvas;
      if (!A || !state.asset) return;
      const dataUrl = exportDataUrl();
      if (!dataUrl) return;
      const dimChanged = state.docWidth !== state.initialWidth || state.docHeight !== state.initialHeight;
      await A.replaceImageAsset(state.asset, dataUrl, {
        width: state.docWidth,
        height: state.docHeight,
        clearAnnotations: dimChanged,
        statusText: `Updated ${state.asset.name}`,
      });
      close();
    });

    dom.saveNewBtn?.addEventListener("click", async () => {
      const A = window.AICanvas;
      if (!A) return;
      const dataUrl = exportDataUrl();
      if (!dataUrl) return;
      const baseName = state.mode === "blank"
        ? `Sketch ${state.docWidth}x${state.docHeight}.png`
        : `${(state.asset?.name || "Image").replace(/\.[^.]+$/, "")} (edited).png`;
      await A.addImage(dataUrl, baseName, {
        anchor: state.asset || null,
        preferredSide: "right",
        strictLoad: true,
      });
      close();
      A.setStatus?.(state.mode === "blank" ? "Sketch added to canvas" : "Edited image saved as copy");
    });

    wireCropInteractions();

    window.addEventListener("keydown", (event) => {
      if (!state.open) return;
      const target = event.target;
      const typing = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement;
      const activeObj = state.canvas?.getActiveObject();
      const editingText = Boolean(activeObj?.isEditing);
      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();

      if (mod && key === "z") {
        if (typing || editingText) return;
        event.preventDefault();
        event.stopPropagation();
        event.shiftKey ? redo() : undo();
        return;
      }
      if (mod && key === "y") {
        if (typing || editingText) return;
        event.preventDefault();
        event.stopPropagation();
        redo();
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (editingText) {
          activeObj.exitEditing();
          state.canvas.requestRenderAll();
        } else if (state.crop.active) {
          cancelCrop(true);
        } else if (state.tool !== "select") {
          setTool("select");
        } else {
          close();
        }
        return;
      }
      if (typing || editingText) {
        event.stopPropagation();
        return;
      }
      event.stopPropagation();
      if ((event.key === "Delete" || event.key === "Backspace") && state.canvas) {
        const selected = state.canvas.getActiveObjects();
        if (selected.length) {
          event.preventDefault();
          selected.forEach((obj) => state.canvas.remove(obj));
          state.canvas.discardActiveObject();
          state.canvas.requestRenderAll();
          pushHistoryNow();
        }
        return;
      }
      if (mod) return;
      const toolMap = {
        v: "select",
        b: "brush",
        m: "marker",
        e: "eraser",
        a: "arrow",
        l: "line",
        r: "rect",
        o: "ellipse",
        t: "text",
        c: "crop",
      };
      if (toolMap[key]) {
        event.preventDefault();
        setTool(toolMap[key]);
      } else if (key === "=" || key === "+") {
        event.preventDefault();
        state.userZoom = clamp(state.userZoom * 1.18, 0.2, 4);
        fitViewport();
      } else if (key === "-") {
        event.preventDefault();
        state.userZoom = clamp(state.userZoom * 0.85, 0.2, 4);
        fitViewport();
      } else if (key === "0") {
        event.preventDefault();
        state.userZoom = 1;
        fitViewport();
      }
    }, true);

    if (typeof ResizeObserver !== "undefined" && dom.stage) {
      resizeObserver = new ResizeObserver(() => {
        if (state.open) fitViewport();
      });
      resizeObserver.observe(dom.stage);
    }
  }

  async function resizeBlankCanvas(width, height) {
    if (!state.canvas || state.mode !== "blank") return;
    state.docWidth = width;
    state.docHeight = height;
    fitViewport();
    updateDimsLabel();
    updateBlankControlsUI();
    pushHistoryNow();
    setStatus(`Canvas resized to ${width} × ${height} px`);
  }

  function applyBlankBackground(bg) {
    if (!state.canvas || state.mode !== "blank") return;
    state.bgColor = bg;
    state.canvas.backgroundColor = bg === "transparent" ? null : bg;
    const { wrap } = els();
    if (wrap) wrap.classList.toggle("checkerboard", bg === "transparent");
    state.canvas.renderAll();
    updateBlankControlsUI();
    pushHistoryNow();
  }

  async function open(asset) {
    if (!asset || !window.fabric) return;
    wireUI();
    const dom = els();
    if (!dom.modal) return;
    initFabricCanvas();

    state.open = true;
    state.mode = "asset";
    state.asset = asset;
    state.userZoom = 1;
    state.history = [];
    state.historyIndex = -1;
    state.crop.active = false;
    state.crop.aspect = "free";
    if (dom.cropAspect) dom.cropAspect.value = "free";

    dom.modal.hidden = false;
    if (dom.badge) dom.badge.textContent = "Image Studio";
    if (dom.title) dom.title.textContent = asset.name || "Untitled image";
    if (dom.replaceBtn) dom.replaceBtn.hidden = false;
    if (dom.saveNewBtn) dom.saveNewBtn.textContent = "Save as new";
    setStatus("Loading image…", "busy");

    try {
      const img = await loadImageFromSrc(asset.src);
      const natW = img.naturalWidth || asset.naturalWidth || 1024;
      const natH = img.naturalHeight || asset.naturalHeight || 1024;
      const ratio = Math.min(1, MAX_WORK_SIDE / Math.max(natW, natH));
      state.docWidth = Math.max(64, Math.round(natW * ratio));
      state.docHeight = Math.max(64, Math.round(natH * ratio));
      state.initialWidth = state.docWidth;
      state.initialHeight = state.docHeight;
      state.bgSrc = asset.src;
      state.bgColor = "#141418";

      state.canvas.clear();
      state.canvas.backgroundColor = null;
      await applyBackgroundImage(asset.src);
      fitViewport();
      updateDimsLabel();
      updateBlankControlsUI();
      updateStyleControlsUI();
      setTool("brush");
      pushHistoryNow();
      setStatus("Ready to edit");
    } catch (error) {
      setStatus(error.message || "Failed to load image", "error");
    }
  }

  async function openBlank({ width = 1024, height = 1024, background = "#141418", name = "Blank Canvas" } = {}) {
    if (!window.fabric) return;
    wireUI();
    const dom = els();
    if (!dom.modal) return;
    initFabricCanvas();

    state.open = true;
    state.mode = "blank";
    state.asset = null;
    state.userZoom = 1;
    state.docWidth = clamp(Number(width) || 1024, 128, 3840);
    state.docHeight = clamp(Number(height) || 1024, 128, 3840);
    state.initialWidth = state.docWidth;
    state.initialHeight = state.docHeight;
    state.bgSrc = null;
    state.bgColor = background;
    state.history = [];
    state.historyIndex = -1;
    state.crop.active = false;

    dom.modal.hidden = false;
    if (dom.badge) dom.badge.textContent = "Sketch Studio";
    if (dom.title) dom.title.textContent = name;
    if (dom.replaceBtn) dom.replaceBtn.hidden = true;
    if (dom.saveNewBtn) dom.saveNewBtn.textContent = "Add to canvas";
    if (dom.blankPreset) {
      const key = `${state.docWidth}x${state.docHeight}`;
      const match = [...dom.blankPreset.options].some((o) => o.value === key);
      dom.blankPreset.value = match ? key : "custom";
      if (dom.blankCustomWrap) dom.blankCustomWrap.hidden = match;
    }

    state.canvas.clear();
    await applyBackgroundImage(null);
    state.canvas.backgroundColor = background === "transparent" ? null : background;
    fitViewport();
    updateDimsLabel();
    updateBlankControlsUI();
    updateStyleControlsUI();
    setTool("brush");
    pushHistoryNow();
    setStatus("Blank canvas ready · start drawing");
  }

  function close() {
    const { modal } = els();
    state.open = false;
    state.crop.active = false;
    state.crop.drag = null;
    if (state.canvas) {
      const active = state.canvas.getActiveObject();
      if (active?.isEditing) active.exitEditing();
      state.canvas.discardActiveObject();
    }
    if (modal) modal.hidden = true;
  }

  window.AICanvasImageEditor = {
    open,
    openBlank,
    close,
    isOpen: () => Boolean(state.open),
  };
})();
