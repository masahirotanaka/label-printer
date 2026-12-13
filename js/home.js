// Home, template gallery and history views.

import { h, mi, toast } from "./util.js";
import { listLabels, deleteLabel, putLabel } from "./store.js";
import { TEMPLATES } from "./templates.js";
import { prepare, thumbnail, invalidateMasks } from "./render.js";
import { duplicateLabel } from "./model.js";
import { printerChip } from "./printer.js";

const fmt = (t) => (t ? new Date(t).toLocaleString("ja-JP", { dateStyle: "short", timeStyle: "short" }) : "");

function header(title, back) {
  return h("header", { class: "topbar" },
    back ? h("button", { class: "icon-btn", title: "戻る", onclick: back }, mi("arrow_back")) : h("span", { class: "logo" }, mi("label")),
    h("h1", {}, title),
    h("div", { class: "spacer" }),
    printerChip());
}

function labelCard(l, { onOpen, onChange }) {
  return h("article", { class: "card label-card" },
    h("button", { class: "thumb", onclick: () => onOpen(l, false), title: "開いて編集" },
      l.thumb ? h("img", { src: l.thumb, alt: "" }) : h("span", { class: "muted" }, "プレビューなし")),
    h("div", { class: "card-body" },
      h("strong", {}, l.name || "無題のラベル"),
      h("small", { class: "muted" }, l.lastPrintedAt ? `印刷 ${fmt(l.lastPrintedAt)}` : `更新 ${fmt(l.updatedAt)}`)),
    h("div", { class: "card-actions" },
      h("button", { class: "btn small", onclick: () => onOpen(l, false) }, mi("edit"), "編集"),
      h("button", { class: "btn small", onclick: () => onOpen(duplicateLabel(l), true) }, mi("content_copy"), "複製して作成"),
      h("button", { class: "icon-btn danger", title: "削除", onclick: async () => {
        if (!confirm(`「${l.name || "無題のラベル"}」を削除しますか？`)) return;
        await deleteLabel(l.id);
        onChange();
      } }, mi("delete"))));
}

export async function showHome(root, nav) {
  const recent = (await listLabels()).slice(0, 8);
  root.replaceChildren(
    header("ラベルプリンター"),
    h("main", { class: "home" },
      h("div", { class: "start-cards" },
        h("button", { class: "start-card", onclick: () => nav.newLabel() },
          mi("add_box", "xl"), h("strong", {}, "新しく作成"), h("small", {}, "白紙から作る")),
        h("button", { class: "start-card", onclick: () => nav.go("#/templates") },
          mi("dashboard_customize", "xl"), h("strong", {}, "テンプレートから作成"), h("small", {}, "名前・収納・日付など")),
        h("button", { class: "start-card", onclick: () => nav.go("#/history") },
          mi("history", "xl"), h("strong", {}, "過去の作成を再利用"), h("small", {}, "前に作ったラベルを開く"))),
      recent.length
        ? h("section", {},
            h("div", { class: "section-head" }, h("h2", {}, "最近のラベル"), h("a", { href: "#/history" }, "すべて見る")),
            h("div", { class: "card-grid" }, ...recent.map((l) => labelCard(l, { onOpen: nav.open, onChange: () => showHome(root, nav) }))))
        : null,
      h("footer", { class: "muted small" },
        "MakeID L1（L1-300）用。Chrome / Edge で USB または Bluetooth 接続。データはこのブラウザー内にだけ保存されます。"),
    ),
  );
}

export async function showTemplates(root, nav) {
  const grid = h("div", { class: "card-grid" });
  root.replaceChildren(header("テンプレートから作成", () => nav.go("#/")), h("main", { class: "home" }, grid));
  for (const t of TEMPLATES) {
    const img = h("img", { alt: "" });
    grid.append(h("article", { class: "card label-card" },
      h("button", { class: "thumb", onclick: () => nav.fromTemplate(t) }, img),
      h("div", { class: "card-body" }, h("strong", {}, t.name), h("small", { class: "muted" }, t.desc)),
      h("div", { class: "card-actions" }, h("button", { class: "btn small primary", onclick: () => nav.fromTemplate(t) }, mi("add"), "これで作成"))));
    (async () => {
      const l = t.build();
      await prepare(l);
      invalidateMasks();
      t.layout?.(l);
      img.src = thumbnail(l);
    })();
  }
}

export async function showHistory(root, nav) {
  let all = await listLabels();
  const grid = h("div", { class: "card-grid" });
  const search = h("input", { type: "search", placeholder: "名前で検索", class: "search" });
  const paint = () => {
    const q = search.value.trim().toLowerCase();
    const list = q ? all.filter((l) => (l.name || "").toLowerCase().includes(q)) : all;
    grid.replaceChildren(...(list.length
      ? list.map((l) => labelCard(l, { onOpen: nav.open, onChange: async () => { all = await listLabels(); paint(); } }))
      : [h("p", { class: "muted" }, all.length ? "見つかりません" : "まだ保存されたラベルはありません")]));
  };
  search.addEventListener("input", paint);

  const exportAll = () => {
    const blob = new Blob([JSON.stringify({ app: "label-printer", version: 1, labels: all }, null, 1)], { type: "application/json" });
    const a = h("a", { href: URL.createObjectURL(blob), download: `labels-${new Date().toISOString().slice(0, 10)}.json` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const importInput = h("input", { type: "file", accept: "application/json", hidden: true, onchange: async (e) => {
    try {
      const data = JSON.parse(await e.target.files[0].text());
      const labels = Array.isArray(data) ? data : data.labels;
      for (const l of labels) if (l?.id && Array.isArray(l.elements)) await putLabel(l);
      all = await listLabels();
      paint();
      toast(`${labels.length} 件を読み込みました`, "ok");
    } catch (err) {
      toast("読み込めませんでした: " + err.message, "error");
    }
    e.target.value = "";
  } });

  root.replaceChildren(
    header("過去の作成", () => nav.go("#/")),
    h("main", { class: "home" },
      h("div", { class: "toolbar" }, search, h("div", { class: "spacer" }),
        h("button", { class: "btn small", onclick: exportAll }, mi("download"), "バックアップ"),
        h("button", { class: "btn small", onclick: () => importInput.click() }, mi("upload"), "読み込み"),
        importInput),
      grid));
  paint();
}
