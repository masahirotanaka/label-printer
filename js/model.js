// Label and element factories.

import { uid, HEAD } from "./util.js";
import { DEFAULT_FONT } from "./fonts.js";

export function newLabel(patch = {}) {
  return {
    id: uid(),
    name: "",
    lengthMode: "auto",
    lengthMm: 40,
    minLengthMm: 15,
    marginMm: 2,
    border: "none",
    borderWidth: 4,
    elements: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...patch,
  };
}

export function newText(patch = {}) {
  return {
    id: uid(),
    type: "text",
    x: 24,
    y: 17,
    text: "テキスト",
    font: DEFAULT_FONT,
    weight: 700,
    italic: false,
    size: 110,
    align: "left",
    lineHeight: 1.1,
    letterSpacing: 0,
    bw: "",
    threshold: null,
    invert: false,
    ...patch,
  };
}

export function newEmoji(ch, patch = {}) {
  return newText({ text: ch, weight: 400, size: 120, bw: "dither", ...patch });
}

export function newIcon(name = "star", patch = {}) {
  return {
    id: uid(),
    type: "icon",
    x: 24,
    y: 12,
    name,
    style: "Outlined",
    fill: 0,
    weight: 400,
    size: 120,
    threshold: null,
    invert: false,
    ...patch,
  };
}

/** Image element scaled to fit the tape height. */
export function newImage(src, natW, natH, patch = {}) {
  const hgt = Math.min(HEAD, natH);
  const w = Math.round((natW / natH) * hgt);
  return {
    id: uid(),
    type: "image",
    x: 24,
    y: Math.round((HEAD - hgt) / 2),
    src,
    w,
    h: hgt,
    keepAspect: true,
    bw: "dither",
    threshold: 128,
    invert: false,
    ...patch,
  };
}

/** Human-readable name from the label's text. */
export function autoName(label) {
  const t = label.elements.filter((e) => e.type === "text").map((e) => e.text.replace(/\s+/g, " ").trim()).filter(Boolean);
  if (t.length) return t.join(" / ").slice(0, 40);
  const icons = label.elements.filter((e) => e.type === "icon").map((e) => e.name);
  if (icons.length) return icons.join(", ");
  return "無題のラベル";
}

/** Fresh copy with new ids. */
export function duplicateLabel(label) {
  const c = structuredClone(label);
  c.id = uid();
  c.createdAt = c.updatedAt = Date.now();
  delete c.lastPrintedAt;
  c.elements.forEach((e) => (e.id = uid()));
  return c;
}
