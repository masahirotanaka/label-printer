// Built-in templates. Each builds a label; `layout` runs after fonts are loaded
// so it can place elements by their real sizes.

import { newLabel, newText, newIcon } from "./model.js";
import { flowRow, flowColumn, align } from "./layout.js";
import { mm2dot } from "./util.js";

export const TEMPLATES = [
  {
    id: "name",
    name: "名前ラベル",
    desc: "大きな文字 1 行",
    build: () => newLabel({ elements: [newText({ text: "なまえ", size: 112 })] }),
    layout: (l) => flowRow(l),
  },
  {
    id: "icon-text",
    name: "アイコン＋文字",
    desc: "収納・棚の見出しに",
    build: () =>
      newLabel({ elements: [newIcon("inventory_2", { size: 124 }), newText({ text: "収納ボックス", size: 96 })] }),
    layout: (l) => flowRow(l, 16),
  },
  {
    id: "two-lines",
    name: "2 行ラベル",
    desc: "見出しと補足",
    build: () =>
      newLabel({
        elements: [
          newText({ text: "タイトル", size: 72 }),
          newText({ text: "補足の説明をここに", size: 44, weight: 400 }),
        ],
      }),
    layout: (l) => {
      l.elements.forEach((e) => (e.x = mm2dot(2)));
      flowColumn(l, 4);
    },
  },
  {
    id: "icon-two-lines",
    name: "アイコン＋2 行",
    desc: "中身と日付など",
    build: () =>
      newLabel({
        elements: [
          newIcon("kitchen", { size: 124 }),
          newText({ text: "作り置き", size: 68 }),
          newText({ text: "{date}", size: 44, weight: 400 }),
        ],
      }),
    layout: (l) => {
      const [icon, a, b] = l.elements;
      flowRow({ ...l, elements: [icon] });
      a.x = b.x = Math.round(icon.x + 124 + 16);
      flowColumn(l, 4, [a, b]);
    },
  },
  {
    id: "cable",
    name: "ケーブル",
    desc: "両端に同じ文字（巻き付け用）",
    build: () =>
      newLabel({
        lengthMode: "fixed",
        lengthMm: 60,
        elements: [newText({ text: "LAN-01", size: 80, font: "Roboto Mono" }), newText({ text: "LAN-01", size: 80, font: "Roboto Mono" })],
      }),
    layout: (l) => {
      align(l, [l.elements[0]], "left", "label");
      align(l, [l.elements[1]], "right", "label");
      align(l, l.elements, "vmiddle", "label");
    },
  },
  {
    id: "date",
    name: "日付ラベル",
    desc: "印刷した日が入る",
    build: () =>
      newLabel({
        elements: [newIcon("calendar_month", { size: 110 }), newText({ text: "{date}", size: 84, font: "Roboto" })],
      }),
    layout: (l) => flowRow(l, 14),
  },
  {
    id: "invert",
    name: "白抜き",
    desc: "黒地に白文字",
    build: () =>
      newLabel({ border: "none", elements: [newText({ text: "  注意  ", size: 104, invert: true })] }),
    layout: (l) => flowRow(l),
  },
  {
    id: "frame",
    name: "枠付き",
    desc: "角丸の枠で囲む",
    build: () => newLabel({ border: "round", marginMm: 3, elements: [newText({ text: "書類", size: 96 })] }),
    layout: (l) => {
      flowRow(l);
      l.elements[0].x = Math.round(mm2dot(4));
    },
  },
];
