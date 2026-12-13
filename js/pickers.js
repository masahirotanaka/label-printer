// Icon (Material Symbols) and emoji pickers. Both resolve with the choice or null.

import { h, mi } from "./util.js";
import { iconNameList } from "./fonts.js";

const POPULAR = `home kitchen inventory_2 package_2 folder description cable power usb wifi router computer keyboard mouse
smartphone headphones battery_full lightbulb key lock star favorite warning error info check_circle cancel delete recycling
restaurant local_cafe coffee wine_bar nutrition egg bakery_dining icecream medication vaccines pets child_care school work
build handyman construction settings label sell qr_code_2 calendar_month schedule alarm call mail location_on flag
local_shipping shopping_cart checkroom local_laundry_service dry_cleaning bed shower bathtub chair tv photo_camera
music_note sports_esports menu_book edit content_cut push_pin attach_file link cloud eco local_florist water_drop ac_unit
local_fire_department bolt arrow_forward arrow_back arrow_upward arrow_downward north_east priority_high do_not_touch
cleaning_services savings payments receipt_long badge person group face directions_car directions_bike train flight
luggage camping park beach_access umbrella sunny dark_mode thermostat cookie liquor nightlife toys extension`.split(/\s+/);

const EMOJI = {
  よく使う: "⭐️ ❤️ ✅ ❌ ⚠️ ❗️ ❓ 💡 📌 📎 🔑 🔒 🏠 📦 📁 📝 📅 ⏰ 🎁 🎉",
  食べ物: "🍎 🍊 🍋 🍌 🍇 🍓 🍅 🥕 🌽 🥦 🍞 🧀 🥚 🍚 🍙 🍜 🍣 🍰 🍪 ☕️ 🍵 🍺 🍷 🧂 🫙",
  生活: "🧺 🧹 🧼 🧻 🪥 🧴 👕 👖 🧦 👟 🧸 📚 ✏️ ✂️ 🔧 🔨 🪛 🔋 🔌 💊 🩹 🌡️ 🪴 🗑️",
  動物: "🐶 🐱 🐭 🐰 🦊 🐻 🐼 🐨 🐯 🦁 🐮 🐷 🐸 🐵 🐔 🐧 🐦 🐟 🐢 🦋",
  記号: "➡️ ⬅️ ⬆️ ⬇️ ↗️ 🔄 ➕ ➖ ✖️ ➗ ♻️ 🚫 ⛔️ 🔞 ©️ ®️ ™️ 💯 🆗 🆕 🈁 🉐",
  顔: "😀 😄 😊 😍 🤔 😴 😎 😭 😡 🥳 🤗 😇 🤖 👻 💩 👍 👎 👏 🙏 💪",
};

function dialogShell(title, body, onClose) {
  const dlg = h("dialog", { class: "dialog picker" }, h("h2", {}, title), body,
    h("div", { class: "dialog-actions" }, h("button", { class: "btn", onclick: () => dlg.close() }, "キャンセル")));
  document.body.append(dlg);
  dlg.addEventListener("close", () => { dlg.remove(); onClose(); });
  dlg.showModal();
  return dlg;
}

export function pickIcon(current = "") {
  return new Promise(async (resolve) => {
    let result = null;
    const names = await iconNameList();
    const grid = h("div", { class: "icon-grid" });
    const search = h("input", { type: "search", placeholder: "英語で検索（例: kitchen, cable, star）", value: "" });
    const count = h("div", { class: "muted small" });
    const paint = () => {
      const q = search.value.trim().toLowerCase().replace(/\s+/g, "_");
      const list = q ? names.filter((n) => n.includes(q)).sort((a, b) => (a.startsWith(q) ? 0 : 1) - (b.startsWith(q) ? 0 : 1)) : POPULAR;
      count.textContent = q ? `${list.length} 件${list.length > 300 ? "（先頭 300 件を表示）" : ""}` : "よく使うアイコン";
      grid.replaceChildren(...list.slice(0, 300).map((n) =>
        h("button", { class: "icon-cell" + (n === current ? " sel" : ""), title: n, onclick: () => { result = n; dlg.close(); } },
          h("span", { class: "msi big" }, n), h("small", {}, n))));
    };
    search.addEventListener("input", paint);
    const dlg = dialogShell("アイコンを選ぶ", h("div", {}, search, count, grid), () => resolve(result));
    paint();
    search.focus();
  });
}

export function pickEmoji() {
  return new Promise((resolve) => {
    let result = null;
    const input = h("input", { type: "text", placeholder: "ここに入力・貼り付けもできます（OS の絵文字パネル: Win+. / Ctrl+Cmd+Space）" });
    const body = h("div", {},
      ...Object.entries(EMOJI).map(([k, v]) =>
        h("section", {}, h("h3", {}, k), h("div", { class: "emoji-grid" },
          ...v.split(" ").map((e) => h("button", { class: "emoji-cell", onclick: () => { result = e; dlg.close(); } }, e))))),
      h("div", { class: "row" }, input, h("button", { class: "btn primary", onclick: () => { result = input.value.trim() || null; dlg.close(); } }, mi("add"), "追加")),
    );
    const dlg = dialogShell("絵文字を選ぶ", body, () => resolve(result));
  });
}
