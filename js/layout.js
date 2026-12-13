// Alignment, distribution and simple flow layouts for label elements.

import { HEAD, mm2dot } from "./util.js";
import { boxOf, labelLength } from "./render.js";

function bounds(boxes) {
  const x0 = Math.min(...boxes.map((b) => b.x));
  const y0 = Math.min(...boxes.map((b) => b.y));
  const x1 = Math.max(...boxes.map((b) => b.x + b.w));
  const y1 = Math.max(...boxes.map((b) => b.y + b.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * how: left | hcenter | right | top | vmiddle | bottom
 * ref: "selection" aligns within the selection's bounds, "label" within the label.
 */
export function align(label, els, how, ref) {
  if (!els.length) return;
  const boxes = els.map(boxOf);
  const margin = mm2dot(label.marginMm ?? 2);
  const r =
    ref === "label"
      ? { x: label.lengthMode === "fixed" ? 0 : margin, y: 0, w: labelLength(label) - (label.lengthMode === "fixed" ? 0 : margin * 2), h: HEAD }
      : bounds(boxes);
  els.forEach((el, i) => {
    const b = boxes[i];
    if (how === "left") el.x = r.x;
    else if (how === "hcenter") el.x = r.x + (r.w - b.w) / 2;
    else if (how === "right") el.x = r.x + r.w - b.w;
    else if (how === "top") el.y = r.y;
    else if (how === "vmiddle") el.y = r.y + (r.h - b.h) / 2;
    else if (how === "bottom") el.y = r.y + r.h - b.h;
    el.x = Math.round(el.x);
    el.y = Math.round(el.y);
  });
}

/** Equal gaps between boxes along "h" or "v". Needs three or more elements. */
export function distribute(els, dir) {
  if (els.length < 3) return;
  const items = els.map((el) => ({ el, b: boxOf(el) }));
  const H = dir === "h";
  items.sort((a, b) => (H ? a.b.x - b.b.x : a.b.y - b.b.y));
  const first = items[0].b, last = items[items.length - 1].b;
  const span = H ? last.x + last.w - first.x : last.y + last.h - first.y;
  const sum = items.reduce((s, it) => s + (H ? it.b.w : it.b.h), 0);
  const gap = (span - sum) / (items.length - 1);
  let pos = H ? first.x : first.y;
  for (const it of items) {
    if (H) it.el.x = Math.round(pos);
    else it.el.y = Math.round(pos);
    pos += (H ? it.b.w : it.b.h) + gap;
  }
}

/** Put elements side by side from the left margin, centred across the tape. */
export function flowRow(label, gapDots = 24) {
  let x = mm2dot(label.marginMm ?? 2);
  for (const el of label.elements) {
    const b = boxOf(el);
    el.x = Math.round(x);
    el.y = Math.round((HEAD - b.h) / 2);
    x += b.w + gapDots;
  }
}

/** Stack elements, the whole block centred across the tape, left-aligned. */
export function flowColumn(label, gapDots = 6, els = label.elements) {
  const boxes = els.map(boxOf);
  const total = boxes.reduce((s, b) => s + b.h, 0) + gapDots * (els.length - 1);
  let y = (HEAD - total) / 2;
  const x = els[0] ? Math.min(...els.map((e) => e.x)) : 0;
  els.forEach((el, i) => {
    el.x = Math.round(x);
    el.y = Math.round(y);
    y += boxes[i].h + gapDots;
  });
}
