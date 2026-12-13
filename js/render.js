// Turns a label design into a 1-bit bitmap (1 = black) at the design resolution.
//
// Every element is drawn on its own canvas and converted to black and white
// with its own rule (threshold for text and icons, dithering for pictures),
// then the masks are combined in element order. Masks are cached by the
// element's content, so moving an element only redoes the cheap composite.

import { HEAD, mm2dot, expandTokens } from "./util.js";
import { fontStack, loadFont, loadIconFont, iconFamily } from "./fonts.js";

const maskCache = new Map();
const imageCache = new Map();

const keyOf = (el, scale) => {
  const { id, x, y, ...rest } = el;
  return scale + "|" + JSON.stringify(rest);
};

function canvas(w, hgt) {
  const c = new OffscreenCanvas(Math.max(1, Math.ceil(w)), Math.max(1, Math.ceil(hgt)));
  return [c, c.getContext("2d", { willReadFrequently: true })];
}

function textSpec(el, scale) {
  return `${el.italic ? "italic " : ""}${el.weight || 400} ${el.size * scale}px ${fontStack(el.font)}`;
}

export function textOf(el) {
  return expandTokens(el.text ?? "");
}

/** Load the fonts and images the label needs. */
export async function prepare(label) {
  const jobs = [];
  for (const el of label.elements) {
    if (el.type === "text") jobs.push(loadFont(el.font, el.weight || 400, el.italic, el.size, textOf(el)));
    else if (el.type === "icon") jobs.push(loadIconFont(el.style, el.fill, el.weight).catch(() => {}));
    else if (el.type === "image") jobs.push(loadImage(el.src).catch(() => {}));
  }
  await Promise.all(jobs);
}

export function loadImage(src) {
  if (!imageCache.has(src)) {
    const p = new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = rej;
      img.src = src;
    });
    imageCache.set(src, p);
    p.then((img) => imageCache.set(src, img), () => imageCache.delete(src));
  }
  const v = imageCache.get(src);
  return v instanceof Promise ? v : Promise.resolve(v);
}

/** Convert RGBA to a 1-bit mask. */
function binarize(img, mode, threshold) {
  const { width: w, height: hgt, data } = img;
  const out = new Uint8Array(w * hgt);
  const L = new Float32Array(w * hgt);
  for (let i = 0, p = 0; i < L.length; i++, p += 4) {
    const a = data[p + 3] / 255;
    const lum = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
    L[i] = 255 - a * (255 - lum);
  }
  const t = threshold ?? 128;
  if (mode === "dither") {
    for (let y = 0; y < hgt; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const old = L[i];
        const nv = old < t ? 0 : 255;
        out[i] = nv === 0 ? 1 : 0;
        const e = old - nv;
        if (x + 1 < w) L[i + 1] += (e * 7) / 16;
        if (y + 1 < hgt) {
          if (x > 0) L[i + w - 1] += (e * 3) / 16;
          L[i + w] += (e * 5) / 16;
          if (x + 1 < w) L[i + w + 1] += e / 16;
        }
      }
    }
  } else {
    for (let i = 0; i < L.length; i++) out[i] = L[i] < t ? 1 : 0;
  }
  return out;
}

/**
 * Size and mask of one element.
 * Returns { w, h, pad, mw, mh, data } in design dots × scale; the mask covers the
 * box plus `pad` on each side for ink that overhangs (italics, descenders).
 */
export function elementMask(el, scale = 1) {
  const key = keyOf(el, scale);
  let m = maskCache.get(key);
  if (m) return m;
  m = buildMask(el, scale);
  const img = el.type === "image" && imageCache.get(el.src);
  if (el.type === "image" && (!img || img instanceof Promise)) return m; // not decoded yet
  if (maskCache.size > 400) maskCache.clear();
  maskCache.set(key, m);
  return m;
}

/** Drop cached masks, e.g. after a font finished loading. */
export function invalidateMasks() {
  maskCache.clear();
}

function buildMask(el, scale) {
  if (el.type === "text") return textMask(el, scale);
  if (el.type === "icon") return iconMask(el, scale);
  if (el.type === "image") return imageMask(el, scale);
  return { w: 1, h: 1, pad: 0, mw: 1, mh: 1, data: new Uint8Array(1) };
}

function finish(ctx, w, hgt, pad, el, defMode, defThreshold) {
  const mw = ctx.canvas.width, mh = ctx.canvas.height;
  const data = binarize(ctx.getImageData(0, 0, mw, mh), el.bw || defMode, el.threshold ?? defThreshold);
  if (el.invert) {
    // Box becomes black, ink becomes white; ink outside the box is dropped.
    for (let y = 0; y < mh; y++) {
      for (let x = 0; x < mw; x++) {
        const i = y * mw + x;
        const inBox = x >= pad && y >= pad && x < pad + w && y < pad + hgt;
        data[i] = inBox ? 1 - data[i] : 0;
      }
    }
  }
  return { w, h: hgt, pad, mw, mh, data, invert: !!el.invert };
}

function textMask(el, scale) {
  const size = el.size * scale;
  const lines = textOf(el).split("\n");
  const [, mctx] = canvas(1, 1);
  mctx.font = textSpec(el, scale);
  mctx.letterSpacing = `${(el.letterSpacing || 0) * scale}px`;
  const widths = lines.map((l) => mctx.measureText(l || " ").width);
  const ref = mctx.measureText("あAg");
  const asc = ref.emHeightAscent ?? size * 0.88;
  const lh = size * (el.lineHeight || 1.1);
  const w = Math.max(1, Math.ceil(Math.max(...widths)));
  const hgt = Math.max(1, Math.ceil(lh * lines.length));
  const pad = Math.ceil(size * 0.35);
  const [, ctx] = canvas(w + pad * 2, hgt + pad * 2);
  ctx.font = mctx.font;
  ctx.letterSpacing = mctx.letterSpacing;
  ctx.fillStyle = "#000";
  ctx.textBaseline = "alphabetic";
  lines.forEach((line, i) => {
    let x = pad;
    if (el.align === "center") x += (w - widths[i]) / 2;
    else if (el.align === "right") x += w - widths[i];
    const base = pad + i * lh + (lh - size) / 2 + asc;
    ctx.fillText(line, x, base);
  });
  const hasEmoji = /\p{Extended_Pictographic}/u.test(lines.join(""));
  return finish(ctx, w, hgt, pad, el, hasEmoji ? "dither" : "threshold", hasEmoji ? 140 : 150);
}

function iconMask(el, scale) {
  const size = Math.round(el.size * scale);
  const pad = Math.ceil(size * 0.1);
  const [, ctx] = canvas(size + pad * 2, size + pad * 2);
  ctx.font = `${size}px "${iconFamily(el.style || "Outlined", el.fill, el.weight || 400)}"`;
  ctx.fillStyle = "#000";
  ctx.textBaseline = "alphabetic";
  const m = ctx.measureText(el.name);
  const asc = m.emHeightAscent ?? size;
  ctx.fillText(el.name, pad + (size - m.width) / 2, pad + asc);
  return finish(ctx, size, size, pad, el, "threshold", 150);
}

function imageMask(el, scale) {
  const w = Math.max(1, Math.round(el.w * scale));
  const hgt = Math.max(1, Math.round(el.h * scale));
  const [, ctx] = canvas(w, hgt);
  const img = imageCache.get(el.src);
  if (img && !(img instanceof Promise)) {
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, w, hgt);
  }
  return finish(ctx, w, hgt, 0, el, "dither", 128);
}

/** Box of an element in design dots. */
export function boxOf(el) {
  const m = elementMask(el, 1);
  return { x: el.x, y: el.y, w: m.w, h: m.h };
}

export function contentRight(label) {
  let r = 0;
  for (const el of label.elements) {
    const b = boxOf(el);
    r = Math.max(r, b.x + b.w);
  }
  return r;
}

/** Label length along the tape in design dots. */
export function labelLength(label) {
  if (label.lengthMode === "fixed") return Math.max(1, Math.round(mm2dot(label.lengthMm)));
  const r = contentRight(label) + mm2dot(label.marginMm ?? 2);
  return Math.max(Math.round(mm2dot(label.minLengthMm ?? 15)), Math.ceil(r));
}

/**
 * Composite the label. Returns { w, h, data } with h = head dots × scale.
 */
export function renderLabel(label, scale = 1) {
  const W = Math.max(1, Math.round(labelLength(label) * scale));
  const H = Math.round(HEAD * scale);
  const out = new Uint8Array(W * H);
  for (const el of label.elements) {
    const m = elementMask(el, scale);
    const ox = Math.round(el.x * scale) - m.pad;
    const oy = Math.round(el.y * scale) - m.pad;
    for (let y = 0; y < m.mh; y++) {
      const ty = oy + y;
      if (ty < 0 || ty >= H) continue;
      for (let x = 0; x < m.mw; x++) {
        const tx = ox + x;
        if (tx < 0 || tx >= W) continue;
        const v = m.data[y * m.mw + x];
        if (m.invert) {
          const inBox = x >= m.pad && y >= m.pad && x < m.pad + m.w && y < m.pad + m.h;
          if (inBox) out[ty * W + tx] = v;
        } else if (v) out[ty * W + tx] = 1;
      }
    }
  }
  drawBorder(label, out, W, H, scale);
  return { w: W, h: H, data: out };
}

function drawBorder(label, out, W, H, scale) {
  const kind = label.border || "none";
  if (kind === "none") return;
  const t = Math.max(1, Math.round((label.borderWidth || 4) * scale));
  const inset = Math.round(2 * scale);
  const r = kind === "round" ? Math.round(H * 0.3) : 0;
  const x0 = inset, y0 = inset, x1 = W - 1 - inset, y1 = H - 1 - inset;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      // distance from the rounded-rect edge
      const cx = Math.min(Math.max(x, x0 + r), x1 - r);
      const cy = Math.min(Math.max(y, y0 + r), y1 - r);
      const d = Math.hypot(x - cx, y - cy);
      const inside = d <= r + 0.5;
      const innerDist = r > 0 ? r - d : Math.min(x - x0, x1 - x, y - y0, y1 - y);
      if (inside && innerDist < t) out[y * W + x] = 1;
    }
  }
}

/** Paint a bitmap on a canvas context (black on white) at integer zoom. */
export function bitmapToImageData(bm) {
  const img = new ImageData(bm.w, bm.h);
  for (let i = 0, p = 0; i < bm.data.length; i++, p += 4) {
    const v = bm.data[i] ? 20 : 255;
    img.data[p] = img.data[p + 1] = img.data[p + 2] = v;
    img.data[p + 3] = 255;
  }
  return img;
}

export function thumbnail(label, maxW = 360) {
  const bm = renderLabel(label, 1);
  const c = document.createElement("canvas");
  c.width = bm.w;
  c.height = bm.h;
  c.getContext("2d").putImageData(bitmapToImageData(bm), 0, 0);
  if (bm.w <= maxW) return c.toDataURL("image/png");
  const s = maxW / bm.w;
  const d = document.createElement("canvas");
  d.width = maxW;
  d.height = Math.max(1, Math.round(bm.h * s));
  const dctx = d.getContext("2d");
  dctx.imageSmoothingQuality = "high";
  dctx.drawImage(c, 0, 0, d.width, d.height);
  return d.toDataURL("image/png");
}

/**
 * Printer raster: one row per dot along the tape, `h/8` bytes across, MSB first.
 * The design is turned 90° clockwise: its left edge is printed first.
 */
export function toPrinterRows(bm, { rotate180 = false, mirror = false } = {}) {
  const bpr = bm.h / 8;
  const rows = new Uint8Array(bm.w * bpr);
  const flipY = rotate180 !== mirror;
  for (let i = 0; i < bm.w; i++) {
    const x = rotate180 ? bm.w - 1 - i : i;
    for (let j = 0; j < bm.h; j++) {
      const y = flipY ? j : bm.h - 1 - j;
      if (bm.data[y * bm.w + x]) rows[i * bpr + (j >> 3)] |= 0x80 >> (j & 7);
    }
  }
  return rows;
}
