// Font catalogue and loading. Google Fonts are loaded on demand; local fonts can
// be added through the Local Font Access API or by typing a family name.

const GOOGLE = [
  // [family, weights, group]
  ["Noto Sans JP", [400, 700, 900], "日本語ゴシック"],
  ["Zen Kaku Gothic New", [400, 700, 900], "日本語ゴシック"],
  ["BIZ UDPGothic", [400, 700], "日本語ゴシック"],
  ["M PLUS 1p", [400, 700, 900], "日本語ゴシック"],
  ["Dela Gothic One", [400], "日本語ゴシック"],
  ["M PLUS Rounded 1c", [400, 700, 900], "日本語丸ゴシック"],
  ["Zen Maru Gothic", [400, 700, 900], "日本語丸ゴシック"],
  ["Kosugi Maru", [400], "日本語丸ゴシック"],
  ["Kiwi Maru", [400, 500], "日本語丸ゴシック"],
  ["Noto Serif JP", [400, 700, 900], "日本語明朝"],
  ["Shippori Mincho", [400, 700, 800], "日本語明朝"],
  ["BIZ UDPMincho", [400, 700], "日本語明朝"],
  ["Klee One", [400, 600], "日本語手書き・装飾"],
  ["Zen Kurenaido", [400], "日本語手書き・装飾"],
  ["Yusei Magic", [400], "日本語手書き・装飾"],
  ["Hachi Maru Pop", [400], "日本語手書き・装飾"],
  ["RocknRoll One", [400], "日本語手書き・装飾"],
  ["Reggae One", [400], "日本語手書き・装飾"],
  ["DotGothic16", [400], "日本語手書き・装飾"],
  ["Roboto", [400, 700, 900], "欧文"],
  ["Inter", [400, 700, 900], "欧文"],
  ["Montserrat", [400, 700, 900], "欧文"],
  ["Oswald", [400, 700], "欧文"],
  ["Bebas Neue", [400], "欧文"],
  ["Roboto Mono", [400, 700], "欧文"],
  ["Roboto Slab", [400, 700, 900], "欧文"],
  ["Lobster", [400], "欧文"],
  ["Pacifico", [400], "欧文"],
];

export const DEFAULT_FONT = "Noto Sans JP";
export const EMOJI_FONT = "Noto Color Emoji";

const LOCAL_KEY = "lp.localFonts";
const loadedCss = new Set();

export function fontGroups() {
  const groups = new Map();
  for (const [f, , g] of GOOGLE) {
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(f);
  }
  const local = localFonts();
  if (local.length) groups.set("この端末のフォント", local);
  return groups;
}

export function weightsOf(family) {
  const g = GOOGLE.find(([f]) => f === family);
  return g ? g[1] : [400, 700];
}

export function localFonts() {
  try {
    return JSON.parse(localStorage.getItem(LOCAL_KEY) || "[]");
  } catch {
    return [];
  }
}

export function addLocalFonts(names) {
  const set = new Set([...localFonts(), ...names]);
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify([...set].sort()));
  } catch {}
}

/** Ask the browser for installed fonts (Chrome/Edge). Returns the family count. */
export async function importLocalFonts() {
  if (!("queryLocalFonts" in window)) {
    throw new Error("このブラウザーは端末フォントの一覧取得に対応していません。フォント名を直接入力してください。");
  }
  const fonts = await window.queryLocalFonts();
  const fams = [...new Set(fonts.map((f) => f.family))];
  addLocalFonts(fams);
  return fams.length;
}

function ensureGoogleCss(family) {
  const g = GOOGLE.find(([f]) => f === family);
  if (!g && family !== EMOJI_FONT) return;
  if (loadedCss.has(family)) return;
  loadedCss.add(family);
  const weights = g ? g[1] : null;
  const fam = family.replaceAll(" ", "+") + (weights && weights.length > 1 ? `:wght@${weights.join(";")}` : "");
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = `https://fonts.googleapis.com/css2?family=${fam}&display=block`;
  document.head.append(link);
  return new Promise((r) => {
    link.onload = r;
    link.onerror = r;
  });
}

/** CSS font-family list used for text, with emoji fallback. */
export function fontStack(family) {
  return `"${family}", "${EMOJI_FONT}", "Apple Color Emoji", "Segoe UI Emoji", sans-serif`;
}

/** Make sure glyphs for `text` in `family` are available before drawing on canvas. */
export async function loadFont(family, weight, italic, sizePx, text) {
  await ensureGoogleCss(family);
  if (/\p{Extended_Pictographic}/u.test(text)) await ensureGoogleCss(EMOJI_FONT);
  const spec = `${italic ? "italic " : ""}${weight} ${Math.max(8, Math.round(sizePx))}px ${fontStack(family)}`;
  try {
    await document.fonts.load(spec, text || "A");
  } catch {}
}

// --- Material Symbols ------------------------------------------------------
// Canvas cannot set font-variation-settings, so each (style, fill, weight)
// combination is loaded as its own static instance under a private family name.

const iconFaces = new Map();

export const ICON_STYLES = ["Outlined", "Rounded", "Sharp"];

export function iconFamily(style, fill, weight) {
  return `MS-${style}-${fill ? 1 : 0}-${weight}`;
}

export async function loadIconFont(style = "Outlined", fill = 0, weight = 400) {
  const fam = iconFamily(style, fill, weight);
  if (iconFaces.has(fam)) return iconFaces.get(fam);
  const p = (async () => {
    const url = `https://fonts.googleapis.com/css2?family=Material+Symbols+${style}:opsz,wght,FILL,GRAD@48,${weight},${fill ? 1 : 0},0`;
    const css = await (await fetch(url)).text();
    const m = css.match(/url\((https:[^)]+)\)/);
    if (!m) throw new Error("アイコンフォントを取得できません");
    const face = new FontFace(fam, `url(${m[1]})`);
    await face.load();
    document.fonts.add(face);
    return fam;
  })();
  iconFaces.set(fam, p);
  p.catch(() => iconFaces.delete(fam));
  return p;
}

let iconNames;
export async function iconNameList() {
  if (!iconNames) iconNames = fetch("data/material-symbols.json").then((r) => r.json());
  return iconNames;
}
