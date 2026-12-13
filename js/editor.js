// Label editor: canvas stage with selection, drag, resize, label-length handle,
// rubber-band multi-select, snapping, alignment, undo, and a property panel.

import { h, mi, $, HEAD, mm2dot, dot2mm, dot2pt, pt2dot, round1, clamp, debounce, toast, clone } from "./util.js";
import { renderLabel, boxOf, labelLength, prepare, invalidateMasks, bitmapToImageData, loadImage, thumbnail } from "./render.js";
import { fontGroups, weightsOf, importLocalFonts, addLocalFonts, ICON_STYLES, loadIconFont } from "./fonts.js";
import { newText, newEmoji, newIcon, newImage, autoName } from "./model.js";
import { align, distribute } from "./layout.js";
import { pickIcon, pickEmoji } from "./pickers.js";
import { putLabel, settings, saveSettings } from "./store.js";
import { printerChip, printDialog } from "./printer.js";

const PAD = 28; // css px around the tape on the stage
const HANDLE = 7; // handle half-size in css px

export function openEditor(root, label, { onBack, isNew }) {
  let sel = new Set();
  let zoom = 3;
  let saved = !isNew;
  const undo = [], redo = [];
  let lastSnap = JSON.stringify(label);
  let clipboard = null;
  let drag = null;
  let guides = [];

  // ---- persistence & history -------------------------------------------------
  const persist = debounce(async () => {
    label.updatedAt = Date.now();
    if (!label.nameEdited) label.name = autoName(label);
    nameInput.value = label.name;
    try {
      label.thumb = thumbnail(label);
      await putLabel(clone(label));
      saved = true;
    } catch (e) {
      console.error(e);
    }
  }, 600);

  function commit() {
    const s = JSON.stringify(label);
    if (s === lastSnap) return;
    undo.push(lastSnap);
    if (undo.length > 100) undo.shift();
    redo.length = 0;
    lastSnap = s;
    persist();
    paintHistoryButtons();
  }
  const commitSoon = debounce(commit, 400);

  function restore(snap) {
    const o = JSON.parse(snap);
    Object.keys(label).forEach((k) => delete label[k]);
    Object.assign(label, o);
    lastSnap = snap;
    sel = new Set([...sel].filter((id) => label.elements.some((e) => e.id === id)));
    refreshAll();
    persist();
  }
  const doUndo = () => {
    if (!undo.length) return;
    redo.push(JSON.stringify(label));
    restore(undo.pop());
    paintHistoryButtons();
  };
  const doRedo = () => {
    if (!redo.length) return;
    undo.push(JSON.stringify(label));
    restore(redo.pop());
    paintHistoryButtons();
  };

  // ---- DOM -------------------------------------------------------------------
  const nameInput = h("input", {
    class: "name-input", value: label.name || "", placeholder: "ラベル名（自動）",
    oninput: (e) => { label.name = e.target.value; label.nameEdited = !!e.target.value; commitSoon(); },
  });
  const undoBtn = h("button", { class: "icon-btn", title: "元に戻す (Ctrl+Z)", onclick: doUndo }, mi("undo"));
  const redoBtn = h("button", { class: "icon-btn", title: "やり直し (Ctrl+Shift+Z)", onclick: doRedo }, mi("redo"));
  const paintHistoryButtons = () => {
    undoBtn.disabled = !undo.length;
    redoBtn.disabled = !redo.length;
  };

  const canvas = h("canvas", { class: "stage-canvas", tabindex: 0 });
  const stage = h("div", { class: "stage" }, canvas);
  const sizeInfo = h("span", { class: "muted" });
  const zoomInput = h("input", {
    type: "range", min: 1, max: 6, step: 0.5, value: zoom,
    oninput: (e) => { zoom = Number(e.target.value); draw(); },
  });
  const alignBar = h("div", { class: "align-bar" });
  const panel = h("aside", { class: "panel" });

  const addBar = h("div", { class: "add-bar" },
    h("button", { class: "tool", onclick: addText }, mi("title"), h("span", {}, "文字")),
    h("button", { class: "tool", onclick: addEmoji }, mi("mood"), h("span", {}, "絵文字")),
    h("button", { class: "tool", onclick: addIcon }, mi("interests"), h("span", {}, "アイコン")),
    h("button", { class: "tool", onclick: () => fileInput.click() }, mi("image"), h("span", {}, "画像")),
  );
  const fileInput = h("input", { type: "file", accept: "image/*", hidden: true, onchange: (e) => { addImageFiles(e.target.files); e.target.value = ""; } });

  root.replaceChildren(
    h("header", { class: "topbar" },
      h("button", { class: "icon-btn", title: "ホームへ", onclick: () => onBack() }, mi("arrow_back")),
      nameInput, undoBtn, redoBtn,
      h("div", { class: "spacer" }),
      printerChip(),
      h("button", { class: "btn primary", onclick: () => doPrint() }, mi("print"), "印刷"),
    ),
    h("main", { class: "editor" },
      h("section", { class: "work" },
        addBar,
        stage,
        h("div", { class: "stage-footer" }, sizeInfo, h("div", { class: "spacer" }),
          h("button", { class: "btn small", title: "ラベル全体を表示", onclick: () => { fitZoom(); draw(); } }, mi("fit_screen"), "全体"),
          mi("zoom_out"), zoomInput, mi("zoom_in")),
        alignBar,
        h("p", { class: "hint muted" },
          "ドラッグで移動・四隅で拡大縮小・右端の取っ手でラベルの長さ変更。Shift+クリックや空白からのドラッグで複数選択。画像はドロップや貼り付けでも追加できます。"),
      ),
      panel,
    ),
    fileInput,
  );

  // ---- geometry helpers ------------------------------------------------------
  const els = () => label.elements;
  const selected = () => els().filter((e) => sel.has(e.id));
  const toDot = (ev) => {
    const r = canvas.getBoundingClientRect();
    return { x: (ev.clientX - r.left - PAD) / zoom, y: (ev.clientY - r.top - PAD) / zoom };
  };
  const hitBox = (b, p, slop = 0) => p.x >= b.x - slop && p.x <= b.x + b.w + slop && p.y >= b.y - slop && p.y <= b.y + b.h + slop;

  function selBounds() {
    const bs = selected().map(boxOf);
    if (!bs.length) return null;
    const x0 = Math.min(...bs.map((b) => b.x)), y0 = Math.min(...bs.map((b) => b.y));
    const x1 = Math.max(...bs.map((b) => b.x + b.w)), y1 = Math.max(...bs.map((b) => b.y + b.h));
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  function handleAt(p) {
    const s = selected();
    if (s.length !== 1) return null;
    const b = boxOf(s[0]);
    const r = HANDLE / zoom + 1;
    const corners = { nw: [b.x, b.y], ne: [b.x + b.w, b.y], sw: [b.x, b.y + b.h], se: [b.x + b.w, b.y + b.h] };
    for (const [k, [x, y]] of Object.entries(corners)) if (Math.abs(p.x - x) <= r && Math.abs(p.y - y) <= r) return k;
    return null;
  }

  const onLengthHandle = (p) => {
    const L = labelLength(label);
    return Math.abs(p.x - L) <= 10 / zoom && p.y >= -PAD / zoom && p.y <= HEAD + PAD / zoom;
  };

  // ---- drawing ---------------------------------------------------------------
  const bmCanvas = document.createElement("canvas");
  function draw() {
    const L = labelLength(label);
    const bm = renderLabel(label, 1);
    bmCanvas.width = bm.w;
    bmCanvas.height = bm.h;
    bmCanvas.getContext("2d").putImageData(bitmapToImageData(bm), 0, 0);

    const dpr = window.devicePixelRatio || 1;
    const cssW = Math.max(stage.clientWidth - 2, L * zoom + PAD * 2 + 80);
    const cssH = HEAD * zoom + PAD * 2 + 22;
    canvas.style.width = cssW + "px";
    canvas.style.height = cssH + "px";
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    const g = canvas.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, cssW, cssH);
    const css = getComputedStyle(document.documentElement);
    const accent = css.getPropertyValue("--accent").trim() || "#2563eb";
    const muted = css.getPropertyValue("--muted").trim() || "#888";

    // tape
    g.save();
    g.shadowColor = "rgba(0,0,0,.25)";
    g.shadowBlur = 8;
    g.fillStyle = "#fff";
    g.fillRect(PAD, PAD, L * zoom, HEAD * zoom);
    g.restore();
    g.imageSmoothingEnabled = false;
    g.drawImage(bmCanvas, PAD, PAD, bm.w * zoom, bm.h * zoom);

    // ruler (mm)
    g.fillStyle = muted;
    g.strokeStyle = muted;
    g.font = "10px system-ui";
    g.lineWidth = 1;
    const y0 = PAD + HEAD * zoom + 4;
    for (let mm = 0; mm2dot(mm) <= L + 0.5; mm++) {
      const x = PAD + mm2dot(mm) * zoom + 0.5;
      const len = mm % 10 === 0 ? 8 : mm % 5 === 0 ? 5 : 3;
      if (zoom * mm2dot(1) < 4 && mm % 5) continue;
      g.beginPath();
      g.moveTo(x, y0);
      g.lineTo(x, y0 + len);
      g.stroke();
      if (mm % 10 === 0) g.fillText(String(mm), x + 2, y0 + 16);
    }

    // element outlines
    g.lineWidth = 1;
    for (const el of els()) {
      const b = boxOf(el);
      if (sel.has(el.id)) continue;
      g.strokeStyle = "rgba(120,120,120,.35)";
      g.setLineDash([3, 3]);
      g.strokeRect(PAD + b.x * zoom + 0.5, PAD + b.y * zoom + 0.5, b.w * zoom, b.h * zoom);
    }
    g.setLineDash([]);
    g.strokeStyle = accent;
    g.lineWidth = 1.5;
    for (const el of selected()) {
      const b = boxOf(el);
      g.strokeRect(PAD + b.x * zoom, PAD + b.y * zoom, b.w * zoom, b.h * zoom);
    }
    const sb = selBounds();
    if (sb && sel.size > 1) {
      g.setLineDash([6, 4]);
      g.strokeRect(PAD + sb.x * zoom - 3, PAD + sb.y * zoom - 3, sb.w * zoom + 6, sb.h * zoom + 6);
      g.setLineDash([]);
    }
    if (sel.size === 1) {
      const b = boxOf(selected()[0]);
      for (const [x, y] of [[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]]) {
        g.fillStyle = "#fff";
        g.fillRect(PAD + x * zoom - HANDLE + 2, PAD + y * zoom - HANDLE + 2, HANDLE * 2 - 4, HANDLE * 2 - 4);
        g.strokeRect(PAD + x * zoom - HANDLE + 2, PAD + y * zoom - HANDLE + 2, HANDLE * 2 - 4, HANDLE * 2 - 4);
      }
    }

    // length handle
    const lx = PAD + L * zoom;
    g.fillStyle = label.lengthMode === "fixed" ? accent : muted;
    g.beginPath();
    g.roundRect(lx + 3, PAD + (HEAD * zoom) / 2 - 22, 8, 44, 4);
    g.fill();
    g.fillStyle = "#fff";
    for (const dy of [-8, 0, 8]) g.fillRect(lx + 5, PAD + (HEAD * zoom) / 2 + dy - 1, 4, 2);

    // snap guides
    g.strokeStyle = "#e11d48";
    g.lineWidth = 1;
    for (const gd of guides) {
      g.beginPath();
      if (gd.x != null) {
        g.moveTo(PAD + gd.x * zoom + 0.5, PAD - 10);
        g.lineTo(PAD + gd.x * zoom + 0.5, PAD + HEAD * zoom + 10);
      } else {
        g.moveTo(PAD - 10, PAD + gd.y * zoom + 0.5);
        g.lineTo(PAD + L * zoom + 10, PAD + gd.y * zoom + 0.5);
      }
      g.stroke();
    }

    // rubber band
    if (drag?.type === "band") {
      const { x0, y0: by0, x1, y1 } = drag;
      g.fillStyle = "rgba(37,99,235,.08)";
      g.strokeStyle = accent;
      g.setLineDash([4, 3]);
      const rx = PAD + Math.min(x0, x1) * zoom, ry = PAD + Math.min(by0, y1) * zoom;
      g.fillRect(rx, ry, Math.abs(x1 - x0) * zoom, Math.abs(y1 - by0) * zoom);
      g.strokeRect(rx, ry, Math.abs(x1 - x0) * zoom, Math.abs(y1 - by0) * zoom);
      g.setLineDash([]);
    }

    sizeInfo.textContent = `${round1(dot2mm(L))} mm × ${round1(dot2mm(HEAD))} mm（${label.lengthMode === "fixed" ? "固定長" : "自動"}）`;
  }

  // ---- snapping --------------------------------------------------------------
  function snapMove(dx, dy) {
    const start = drag.startBounds;
    const b = { x: start.x + dx, y: start.y + dy, w: start.w, h: start.h };
    const th = 6 / zoom;
    const L = labelLength(label);
    const xs = [0, L / 2, L], ys = [0, HEAD / 2, HEAD];
    if (label.lengthMode !== "fixed") xs.splice(1, 2);
    for (const el of els()) {
      if (sel.has(el.id)) continue;
      const o = boxOf(el);
      xs.push(o.x, o.x + o.w / 2, o.x + o.w);
      ys.push(o.y, o.y + o.h / 2, o.y + o.h);
    }
    guides = [];
    const best = (cands, edges) => {
      let r = null;
      for (const c of cands) for (const e of edges) {
        const d = c - e;
        if (Math.abs(d) <= th && (!r || Math.abs(d) < Math.abs(r.d))) r = { d, at: c };
      }
      return r;
    };
    const sx = best(xs, [b.x, b.x + b.w / 2, b.x + b.w]);
    const sy = best(ys, [b.y, b.y + b.h / 2, b.y + b.h]);
    if (sx) { dx += sx.d; guides.push({ x: sx.at }); }
    if (sy) { dy += sy.d; guides.push({ y: sy.at }); }
    return [dx, dy];
  }

  // ---- pointer interaction ---------------------------------------------------
  canvas.addEventListener("pointerdown", (ev) => {
    canvas.focus();
    const p = toDot(ev);
    canvas.setPointerCapture(ev.pointerId);
    const corner = handleAt(p);
    if (corner) {
      const el = selected()[0];
      drag = { type: "resize", corner, el, b0: boxOf(el), orig: clone(el), p0: p };
      return;
    }
    if (onLengthHandle(p)) {
      drag = { type: "length" };
      return;
    }
    const hit = [...els()].reverse().find((el) => hitBox(boxOf(el), p, 2 / zoom));
    if (hit) {
      if (ev.shiftKey || ev.ctrlKey || ev.metaKey) {
        if (sel.has(hit.id)) sel.delete(hit.id);
        else sel.add(hit.id);
      } else if (!sel.has(hit.id)) sel = new Set([hit.id]);
      if (!sel.has(hit.id)) {
        drag = null;
      } else {
        drag = {
          type: "move", p0: p, moved: false,
          starts: selected().map((e) => [e, e.x, e.y]),
          startBounds: selBounds(),
        };
      }
      renderPanel();
      draw();
      return;
    }
    if (!ev.shiftKey) sel.clear();
    drag = { type: "band", x0: p.x, y0: p.y, x1: p.x, y1: p.y, base: new Set(sel) };
    renderPanel();
    draw();
  });

  canvas.addEventListener("pointermove", (ev) => {
    const p = toDot(ev);
    if (!drag) {
      canvas.style.cursor = handleAt(p)
        ? ({ nw: "nwse-resize", se: "nwse-resize", ne: "nesw-resize", sw: "nesw-resize" })[handleAt(p)]
        : onLengthHandle(p) ? "ew-resize"
        : els().some((el) => hitBox(boxOf(el), p)) ? "move" : "default";
      return;
    }
    if (drag.type === "move") {
      let dx = p.x - drag.p0.x, dy = p.y - drag.p0.y;
      if (!drag.moved && Math.hypot(dx, dy) * zoom < 3) return;
      drag.moved = true;
      if (!ev.altKey) [dx, dy] = snapMove(dx, dy);
      else guides = [];
      for (const [e, x, y] of drag.starts) {
        e.x = Math.round(x + dx);
        e.y = Math.round(y + dy);
      }
      draw();
    } else if (drag.type === "resize") {
      resizeTo(drag, p, ev.shiftKey);
      draw();
    } else if (drag.type === "length") {
      label.lengthMode = "fixed";
      label.lengthMm = Math.max(5, round1(dot2mm(Math.max(1, p.x))));
      draw();
      if (!sel.size) renderPanel();
    } else if (drag.type === "band") {
      drag.x1 = p.x;
      drag.y1 = p.y;
      const r = { x: Math.min(drag.x0, drag.x1), y: Math.min(drag.y0, drag.y1), w: Math.abs(drag.x1 - drag.x0), h: Math.abs(drag.y1 - drag.y0) };
      sel = new Set(drag.base);
      for (const el of els()) {
        const b = boxOf(el);
        if (b.x < r.x + r.w && b.x + b.w > r.x && b.y < r.y + r.h && b.y + b.h > r.y) sel.add(el.id);
      }
      draw();
    }
  });

  const endDrag = () => {
    if (!drag) return;
    const t = drag.type;
    drag = null;
    guides = [];
    if (t === "band") renderPanel();
    else {
      commit();
      if (t === "resize" || t === "length") renderPanel();
      else syncPanelPositions();
    }
    draw();
  };
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);
  canvas.addEventListener("dblclick", () => {
    const s = selected();
    if (s.length === 1 && s[0].type === "text") $(".prop-text", panel)?.focus();
    if (s.length === 1 && s[0].type === "icon") changeIcon(s[0]);
  });

  /** Proportional resize from a corner, the opposite corner stays put. */
  function resizeTo(d, p, free) {
    const { b0, corner, el, orig } = d;
    const ax = corner.includes("w") ? b0.x + b0.w : b0.x;
    const ay = corner.includes("n") ? b0.y + b0.h : b0.y;
    const w = Math.max(4, Math.abs(p.x - ax));
    const hh = Math.max(4, Math.abs(p.y - ay));
    let sx = w / b0.w, sy = hh / b0.h;
    let s = Math.max(sx, sy);
    if (el.type === "image") {
      if (free) {
        el.w = Math.round(orig.w * sx);
        el.h = Math.round(orig.h * sy);
      } else {
        el.w = Math.round(orig.w * s);
        el.h = Math.round(orig.h * s);
      }
    } else if (el.type === "text") {
      el.size = clamp(Math.round(orig.size * s), 8, 600);
    } else if (el.type === "icon") {
      el.size = clamp(Math.round(orig.size * s), 8, 600);
    }
    const nb = boxOf(el);
    el.x = Math.round(corner.includes("w") ? ax - nb.w : ax);
    el.y = Math.round(corner.includes("n") ? ay - nb.h : ay);
  }

  // ---- keyboard, clipboard, drop ------------------------------------------------
  const typing = (ev) => ev.target.closest?.("input, textarea, select, [contenteditable]");
  const onKey = (ev) => {
    if (!root.isConnected) return document.removeEventListener("keydown", onKey);
    if (document.querySelector("dialog[open]")) return;
    const mod = ev.ctrlKey || ev.metaKey;
    if (mod && ev.key.toLowerCase() === "z") {
      if (typing(ev)) return;
      ev.preventDefault();
      ev.shiftKey ? doRedo() : doUndo();
      return;
    }
    if (mod && ev.key.toLowerCase() === "y") { if (!typing(ev)) { ev.preventDefault(); doRedo(); } return; }
    if (mod && ev.key.toLowerCase() === "p") { ev.preventDefault(); doPrint(); return; }
    if (typing(ev)) return;
    const s = selected();
    if (mod && ev.key.toLowerCase() === "a") { ev.preventDefault(); sel = new Set(els().map((e) => e.id)); refreshAll(); return; }
    if (mod && ev.key.toLowerCase() === "c" && s.length) { clipboard = clone(s); return; }
    if (mod && ev.key.toLowerCase() === "x" && s.length) { clipboard = clone(s); removeSelected(); return; }
    if (mod && ev.key.toLowerCase() === "v" && clipboard) { ev.preventDefault(); pasteEls(clipboard); return; }
    if (mod && ev.key.toLowerCase() === "d" && s.length) { ev.preventDefault(); pasteEls(clone(s)); return; }
    if ((ev.key === "Delete" || ev.key === "Backspace") && s.length) { ev.preventDefault(); removeSelected(); return; }
    if (ev.key === "Escape") { sel.clear(); refreshAll(); return; }
    const step = ev.shiftKey ? 10 : 1;
    const mv = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[ev.key];
    if (mv && s.length) {
      ev.preventDefault();
      s.forEach((e) => { e.x += mv[0]; e.y += mv[1]; });
      draw();
      syncPanelPositions();
      commitSoon();
    }
  };
  document.addEventListener("keydown", onKey);

  const onPaste = (ev) => {
    if (!root.isConnected) return document.removeEventListener("paste", onPaste);
    if (typing(ev) || document.querySelector("dialog[open]")) return;
    const files = [...(ev.clipboardData?.files || [])].filter((f) => f.type.startsWith("image/"));
    if (files.length) {
      ev.preventDefault();
      addImageFiles(files);
    }
  };
  document.addEventListener("paste", onPaste);

  stage.addEventListener("dragover", (ev) => { ev.preventDefault(); stage.classList.add("drop"); });
  stage.addEventListener("dragleave", () => stage.classList.remove("drop"));
  stage.addEventListener("drop", (ev) => {
    ev.preventDefault();
    stage.classList.remove("drop");
    const p = toDot(ev);
    addImageFiles(ev.dataTransfer.files, p);
  });

  const ro = new ResizeObserver(() => draw());
  ro.observe(stage);

  // ---- element operations ----------------------------------------------------
  function nextX() {
    const r = els().reduce((m, e) => Math.max(m, boxOf(e).x + boxOf(e).w), 0);
    return Math.round(r ? r + 16 : mm2dot(label.marginMm ?? 2));
  }
  async function addEl(el, center = true) {
    el.x = nextX();
    label.elements.push(el);
    await prepare(label);
    invalidateMasks();
    if (center) el.y = Math.round((HEAD - boxOf(el).h) / 2);
    sel = new Set([el.id]);
    commit();
    refreshAll();
  }
  async function addText() {
    const last = [...els()].reverse().find((e) => e.type === "text");
    await addEl(newText(last ? { font: last.font, weight: last.weight, size: last.size } : {}));
    setTimeout(() => { const t = $(".prop-text", panel); t?.focus(); t?.select(); }, 30);
  }
  async function addEmoji() {
    const e = await pickEmoji();
    if (e) await addEl(newEmoji(e));
  }
  async function addIcon() {
    const n = await pickIcon();
    if (n) await addEl(newIcon(n));
  }
  async function changeIcon(el) {
    const n = await pickIcon(el.name);
    if (n) {
      el.name = n;
      commit();
      refreshAll();
    }
  }
  async function addImageFiles(files, at) {
    for (const f of [...files].filter((f) => f.type.startsWith("image/"))) {
      const src = await shrinkImage(f);
      const img = await loadImage(src);
      const el = newImage(src, img.naturalWidth, img.naturalHeight);
      if (at) {
        el.x = Math.round(at.x - el.w / 2);
        label.elements.push(el);
        sel = new Set([el.id]);
        commit();
        refreshAll();
      } else await addEl(el);
    }
  }
  function removeSelected() {
    label.elements = els().filter((e) => !sel.has(e.id));
    sel.clear();
    commit();
    refreshAll();
  }
  function pasteEls(list) {
    const copies = clone(list).map((e) => ({ ...e, id: crypto.randomUUID(), x: e.x + 12, y: e.y + 12 }));
    label.elements.push(...copies);
    sel = new Set(copies.map((e) => e.id));
    clipboard = clone(copies);
    commit();
    refreshAll();
  }
  function reorder(dir) {
    const s = selected();
    const rest = els().filter((e) => !sel.has(e.id));
    label.elements = dir > 0 ? [...rest, ...s] : [...s, ...rest];
    commit();
    draw();
  }

  // ---- alignment bar ---------------------------------------------------------
  let alignRef = "auto";
  function paintAlignBar() {
    const s = selected();
    alignBar.hidden = !s.length;
    if (!s.length) return;
    const ref = alignRef === "auto" ? (s.length > 1 ? "selection" : "label") : alignRef;
    const b = (icon, how, title) =>
      h("button", { class: "icon-btn", title, onclick: () => { align(label, selected(), how, ref); commit(); draw(); syncPanelPositions(); } }, mi(icon));
    const dist = (icon, dir, title) =>
      h("button", { class: "icon-btn", title, disabled: s.length < 3, onclick: () => { distribute(selected(), dir); commit(); draw(); syncPanelPositions(); } }, mi(icon));
    alignBar.replaceChildren(
      h("span", { class: "muted" }, s.length > 1 ? `${s.length} 個を整列` : "整列"),
      b("align_horizontal_left", "left", "左揃え"),
      b("align_horizontal_center", "hcenter", "左右中央"),
      b("align_horizontal_right", "right", "右揃え"),
      h("span", { class: "sep" }),
      b("align_vertical_top", "top", "上揃え"),
      b("align_vertical_center", "vmiddle", "上下中央"),
      b("align_vertical_bottom", "bottom", "下揃え"),
      h("span", { class: "sep" }),
      dist("horizontal_distribute", "h", "左右に等間隔（3 個以上）"),
      dist("vertical_distribute", "v", "上下に等間隔（3 個以上）"),
      h("span", { class: "sep" }),
      h("label", { class: "muted small" }, "基準 ",
        h("select", { onchange: (e) => { alignRef = e.target.value; paintAlignBar(); } },
          h("option", { value: "auto", selected: alignRef === "auto" }, s.length > 1 ? "自動（選択範囲）" : "自動（ラベル）"),
          h("option", { value: "selection", selected: alignRef === "selection" }, "選択範囲"),
          h("option", { value: "label", selected: alignRef === "label" }, "ラベル全体"))),
    );
  }

  // ---- property panel --------------------------------------------------------
  const field = (label_, ...input) => h("label", { class: "field" }, h("span", {}, label_), ...input);
  const numIn = (value, step, oninput, attrs = {}) =>
    h("input", { type: "number", value, step, ...attrs, oninput: (e) => { if (e.target.value !== "") oninput(Number(e.target.value)); } });
  const upd = (fn, heavy) => async (v) => {
    fn(v);
    if (heavy) { await prepare(label); }
    draw();
    commitSoon();
  };
  const seg = (options, value, onchange) => {
    const box = h("div", { class: "seg" });
    const paint = (v) => box.replaceChildren(...options.map(([val, content, title]) =>
      h("button", { class: val === v ? "on" : "", title, onclick: () => { paint(val); onchange(val); } }, content)));
    paint(value);
    return box;
  };

  function positionFields(el) {
    return h("div", { class: "row2" },
      field("X (mm)", numIn(round1(dot2mm(el.x)), 0.1, upd((v) => (el.x = Math.round(mm2dot(v)))), { class: "pos-x", "data-id": el.id })),
      field("Y (mm)", numIn(round1(dot2mm(el.y)), 0.1, upd((v) => (el.y = Math.round(mm2dot(v)))), { class: "pos-y", "data-id": el.id })));
  }
  function syncPanelPositions() {
    const s = selected();
    if (s.length !== 1) return;
    const x = $(".pos-x", panel), y = $(".pos-y", panel);
    if (x && document.activeElement !== x) x.value = round1(dot2mm(s[0].x));
    if (y && document.activeElement !== y) y.value = round1(dot2mm(s[0].y));
    const sz = $(".size-pt", panel);
    if (sz && s[0].size) sz.value = round1(dot2pt(s[0].size));
  }

  function bwFields(el, defMode) {
    const mode = el.bw || defMode;
    const thr = h("input", { type: "range", min: 30, max: 230, value: el.threshold ?? (mode === "dither" ? 128 : 150),
      oninput: upd((e) => (el.threshold = Number(thr.value))) });
    return [
      field("白黒の変換", seg([["threshold", "くっきり"], ["dither", "網点（写真向き）"]], mode, upd((v) => (el.bw = v)))),
      field("濃さのしきい値", thr),
      h("label", { class: "field check" }, h("input", { type: "checkbox", checked: el.invert, onchange: upd((e) => (el.invert = !el.invert)) }), h("span", {}, "白黒反転（白抜き）")),
    ];
  }

  function commonActions() {
    return h("div", { class: "actions" },
      h("button", { class: "btn small", onclick: () => pasteEls(clone(selected())) }, mi("content_copy"), "複製"),
      h("button", { class: "btn small", onclick: () => reorder(1) }, mi("flip_to_front"), "前面"),
      h("button", { class: "btn small", onclick: () => reorder(-1) }, mi("flip_to_back"), "背面"),
      h("button", { class: "btn small danger", onclick: removeSelected }, mi("delete"), "削除"));
  }

  function fontSelect(el) {
    const sel_ = h("select", {});
    const groups = fontGroups();
    let found = false;
    for (const [g, fams] of groups) {
      sel_.append(h("optgroup", { label: g }, ...fams.map((f) => {
        if (f === el.font) found = true;
        return h("option", { value: f, selected: f === el.font, style: { fontFamily: `"${f}"` } }, f);
      })));
    }
    if (!found) sel_.prepend(h("option", { value: el.font, selected: true }, el.font));
    sel_.append(h("option", { value: "__other" }, "その他（名前を入力）…"));
    sel_.addEventListener("change", async () => {
      if (sel_.value === "__other") {
        const n = prompt("フォント名（この端末にインストール済みのもの）", "");
        if (!n) { sel_.value = el.font; return; }
        addLocalFonts([n]);
        el.font = n;
      } else el.font = sel_.value;
      const ws = weightsOf(el.font);
      if (!ws.includes(el.weight)) el.weight = ws.includes(700) ? 700 : ws[0];
      await prepare(label);
      invalidateMasks();
      commit();
      renderPanel();
      draw();
    });
    return sel_;
  }

  function renderPanel() {
    paintAlignBar();
    const s = selected();
    if (!s.length) return panel.replaceChildren(...labelPanel().filter(Boolean));
    if (s.length > 1) {
      return panel.replaceChildren(
        h("h3", {}, `${s.length} 個を選択中`),
        h("p", { class: "muted" }, "下の整列ボタンで揃えられます。ドラッグでまとめて移動できます。"),
        h("label", { class: "field check" }, h("input", { type: "checkbox", onchange: (e) => { s.forEach((x) => (x.invert = e.target.checked)); draw(); commit(); } }), h("span", {}, "まとめて白黒反転")),
        commonActions());
    }
    const el = s[0];
    if (el.type === "text") {
      const ws = weightsOf(el.font);
      panel.replaceChildren(
        h("h3", {}, "文字"),
        h("textarea", { class: "prop-text", rows: 3, value: el.text, oninput: async (e) => { el.text = e.target.value; await prepare(label); draw(); commitSoon(); } }),
        h("p", { class: "muted small" }, "{date} {time} {year} {month} {day} は印刷日時に置き換わります。"),
        field("フォント", fontSelect(el)),
        h("button", { class: "btn small ghost", onclick: async () => {
          try { const n = await importLocalFonts(); toast(`${n} 個のフォントを追加しました`, "ok"); renderPanel(); }
          catch (e) { toast(e.message, "warn", 6000); }
        } }, mi("font_download"), "この端末のフォントを一覧に追加"),
        h("div", { class: "row2" },
          field("サイズ (pt)", numIn(round1(dot2pt(el.size)), 0.5, upd((v) => (el.size = Math.max(4, Math.round(pt2dot(v)))), true), { class: "size-pt", min: 2 })),
          field("太さ", h("select", { onchange: upd((e) => (el.weight = Number(e.target.value)), true) },
            ...ws.map((w) => h("option", { value: w, selected: w === el.weight }, { 300: "細", 400: "標準", 500: "中", 600: "やや太", 700: "太", 800: "極太", 900: "極太" }[w] || w))))),
        h("div", { class: "row2" },
          field("揃え", seg([["left", mi("format_align_left")], ["center", mi("format_align_center")], ["right", mi("format_align_right")]], el.align, upd((v) => (el.align = v)))),
          h("label", { class: "field check" }, h("input", { type: "checkbox", checked: el.italic, onchange: upd(() => (el.italic = !el.italic), true) }), h("span", {}, "斜体"))),
        h("div", { class: "row2" },
          field("行間", numIn(el.lineHeight, 0.05, upd((v) => (el.lineHeight = clamp(v, 0.6, 3))), { min: 0.6, max: 3 })),
          field("字間 (dot)", numIn(el.letterSpacing || 0, 1, upd((v) => (el.letterSpacing = v))))),
        positionFields(el),
        h("details", {}, h("summary", {}, "白黒変換・反転"), ...bwFields(el, /\p{Extended_Pictographic}/u.test(el.text) ? "dither" : "threshold")),
        commonActions());
    } else if (el.type === "icon") {
      panel.replaceChildren(
        h("h3", {}, "アイコン"),
        h("button", { class: "btn icon-choose", onclick: () => changeIcon(el) }, h("span", { class: "msi big" }, el.name), h("span", {}, el.name, h("small", {}, "クリックで変更"))),
        h("div", { class: "row2" },
          field("スタイル", h("select", { onchange: upd((e) => (el.style = e.target.value), true) },
            ...ICON_STYLES.map((st) => h("option", { value: st, selected: st === el.style }, { Outlined: "線", Rounded: "丸", Sharp: "角" }[st])))),
          field("太さ", h("select", { onchange: upd((e) => (el.weight = Number(e.target.value)), true) },
            ...[200, 300, 400, 500, 600, 700].map((w) => h("option", { value: w, selected: w === el.weight }, String(w)))))),
        h("label", { class: "field check" }, h("input", { type: "checkbox", checked: !!el.fill, onchange: upd(() => (el.fill = el.fill ? 0 : 1), true) }), h("span", {}, "塗りつぶし")),
        field("サイズ (mm)", numIn(round1(dot2mm(el.size)), 0.5, upd((v) => (el.size = Math.max(8, Math.round(mm2dot(v))))), { min: 1 })),
        positionFields(el),
        h("details", {}, h("summary", {}, "白黒変換・反転"), ...bwFields(el, "threshold")),
        commonActions());
    } else if (el.type === "image") {
      const ratio = el.h / el.w;
      panel.replaceChildren(
        h("h3", {}, "画像"),
        h("img", { class: "img-thumb", src: el.src, alt: "" }),
        h("div", { class: "row2" },
          field("幅 (mm)", numIn(round1(dot2mm(el.w)), 0.5, upd((v) => { el.w = Math.max(2, Math.round(mm2dot(v))); if (el.keepAspect) el.h = Math.round(el.w * ratio); }))),
          field("高さ (mm)", numIn(round1(dot2mm(el.h)), 0.5, upd((v) => { el.h = Math.max(2, Math.round(mm2dot(v))); if (el.keepAspect) el.w = Math.round(el.h / ratio); })))),
        h("label", { class: "field check" }, h("input", { type: "checkbox", checked: el.keepAspect, onchange: () => (el.keepAspect = !el.keepAspect) }), h("span", {}, "縦横比を保つ")),
        h("button", { class: "btn small", onclick: () => { el.h = HEAD; el.w = Math.round(HEAD / ratio); el.y = 0; draw(); commit(); renderPanel(); } }, mi("height"), "テープの高さに合わせる"),
        positionFields(el),
        ...bwFields(el, "dither"),
        commonActions());
    }
  }

  function labelPanel() {
    const fixed = label.lengthMode === "fixed";
    return [
      h("h3", {}, "ラベル"),
      field("長さ", seg([["auto", "自動"], ["fixed", "固定"]], label.lengthMode, (v) => {
        if (v === "fixed") label.lengthMm = round1(dot2mm(labelLength(label)));
        label.lengthMode = v; commit(); renderPanel(); draw();
      })),
      fixed
        ? field("長さ (mm)", numIn(label.lengthMm, 1, upd((v) => (label.lengthMm = Math.max(5, v))), { min: 5 }))
        : h("div", { class: "row2" },
            field("最小の長さ (mm)", numIn(label.minLengthMm ?? 15, 1, upd((v) => (label.minLengthMm = Math.max(1, v))))),
            field("右の余白 (mm)", numIn(label.marginMm ?? 2, 0.5, upd((v) => (label.marginMm = Math.max(0, v)))))),
      h("p", { class: "muted small" }, "右端の取っ手をドラッグすると長さを固定にして変更します。"),
      field("枠", seg([["none", "なし"], ["line", "四角"], ["round", "角丸"]], label.border || "none", upd((v) => (label.border = v)))),
      label.border && label.border !== "none"
        ? field("枠の太さ (dot)", numIn(label.borderWidth || 4, 1, upd((v) => (label.borderWidth = clamp(v, 1, 40)))))
        : null,
      h("p", { class: "muted small" }, `印字できる幅: ${round1(dot2mm(HEAD))} mm（${HEAD} dot / 300 dpi）`),
      h("hr"),
      h("p", { class: "muted" }, "上の「文字・絵文字・アイコン・画像」で要素を追加します。"),
    ];
  }

  /** Zoom so the whole label fits the stage (between 1× and 4×). */
  function fitZoom() {
    const avail = stage.clientWidth - PAD * 2 - 60;
    const z = Math.floor(clamp(avail / labelLength(label), 1, 4) * 2) / 2;
    zoom = z;
    zoomInput.value = z;
  }

  function refreshAll() {
    renderPanel();
    draw();
  }

  async function doPrint() {
    commit();
    await printDialog(label, async () => {
      label.lastPrintedAt = Date.now();
      persist();
    });
  }

  // fonts that finish loading later → redraw
  const onFonts = () => {
    if (!root.isConnected) return document.fonts.removeEventListener("loadingdone", onFonts);
    invalidateMasks();
    draw();
  };
  document.fonts.addEventListener("loadingdone", onFonts);

  // ---- start -----------------------------------------------------------------
  (async () => {
    draw();
    await prepare(label);
    invalidateMasks();
    if (label._layout) {
      label._layout(label);
      delete label._layout;
      invalidateMasks();
    }
    lastSnap = JSON.stringify(label);
    fitZoom();
    refreshAll();
    paintHistoryButtons();
    if (isNew && label.elements.length) persist();
  })();

  return () => {
    ro.disconnect();
    document.removeEventListener("keydown", onKey);
    document.removeEventListener("paste", onPaste);
    document.fonts.removeEventListener("loadingdone", onFonts);
  };
}

/** Downscale big pictures before storing them in the label. */
async function shrinkImage(file, max = 1200) {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * s);
    c.height = Math.round(img.naturalHeight * s);
    const g = c.getContext("2d");
    g.fillStyle = "#fff";
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL(file.type === "image/png" ? "image/png" : "image/jpeg", 0.9);
  } finally {
    URL.revokeObjectURL(url);
  }
}
