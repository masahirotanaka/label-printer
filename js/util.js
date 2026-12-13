// Shared constants and small helpers.

/** Design resolution. Positions and sizes in a label are stored in these dots. */
export const DPI = 300;
/** Printable band across the tape at DPI (MakeID L1-300: 144 dots ≈ 12.2 mm). */
export const HEAD = 144;

export const mm2dot = (mm) => (mm * DPI) / 25.4;
export const dot2mm = (d) => (d * 25.4) / DPI;
export const dot2pt = (d) => (d * 72) / DPI;
export const pt2dot = (pt) => (pt * DPI) / 72;

export const uid = () =>
  Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const round1 = (v) => Math.round(v * 10) / 10;

export function debounce(fn, ms) {
  let t;
  return (...a) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
}

export const clone = (o) => structuredClone(o);

/** Replace {date}, {time}, {datetime}, {year}, {month}, {day} in label text. */
export function expandTokens(s, now = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  const y = now.getFullYear(), m = p(now.getMonth() + 1), d = p(now.getDate());
  const t = `${p(now.getHours())}:${p(now.getMinutes())}`;
  return s
    .replaceAll("{date}", `${y}/${m}/${d}`)
    .replaceAll("{time}", t)
    .replaceAll("{datetime}", `${y}/${m}/${d} ${t}`)
    .replaceAll("{year}", String(y))
    .replaceAll("{month}", String(now.getMonth() + 1))
    .replaceAll("{day}", String(now.getDate()));
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/** Tiny element builder: h("div", {class: "x", onclick: f}, child, "text"). */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
    else if (k === "value" || (k in el && typeof v !== "string")) el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function toast(msg, kind = "info", ms = 3500) {
  let box = document.getElementById("toasts");
  if (!box) {
    box = h("div", { id: "toasts" });
    document.body.append(box);
  }
  const t = h("div", { class: `toast ${kind}` }, msg);
  box.append(t);
  setTimeout(() => t.remove(), ms);
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const hex = (u8) =>
  [...u8].map((b) => b.toString(16).padStart(2, "0")).join(" ");

/** Material Symbols glyph for buttons. */
export const mi = (name, cls = "") =>
  h("span", { class: `msi ${cls}`, "aria-hidden": "true" }, name);
