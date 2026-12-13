// Printer connection state, connect UI and the print dialog.

import { UsbTransport, BleTransport } from "./transport.js";
import { readInfo, printPages } from "./protocol.js";
import { renderLabel, toPrinterRows, prepare, bitmapToImageData, invalidateMasks } from "./render.js";
import { settings, saveSettings } from "./store.js";
import { h, mi, toast, HEAD, mm2dot } from "./util.js";

let transport = null;
let info = null;
let busy = false;
const listeners = new Set();

export const printerState = () => ({ transport, info, busy });
export function onPrinterChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
const emit = () => listeners.forEach((f) => f(printerState()));

async function attach(t) {
  if (transport) await transport.close();
  transport = t;
  t.ondisconnect = () => {
    if (transport === t) {
      transport = null;
      info = null;
      emit();
      toast("プリンターとの接続が切れました", "warn");
    }
  };
  try {
    info = await readInfo(t);
  } catch (e) {
    info = null;
  }
  emit();
}

export async function connect(kind) {
  try {
    const t = kind === "usb" ? await UsbTransport.request() : await BleTransport.request();
    await attach(t);
    toast(`${info?.model || t.name} に接続しました`, "ok");
  } catch (e) {
    if (e?.name === "NotFoundError") return; // chooser cancelled
    console.error(e);
    toast(e.message || String(e), "error", 8000);
  }
}

/** Reconnect to a USB printer the browser already has permission for. */
export async function autoConnect() {
  try {
    const dev = await UsbTransport.known();
    if (dev) await attach(await UsbTransport.open(dev));
  } catch (e) {
    console.warn("auto connect", e);
  }
  if ("usb" in navigator) {
    navigator.usb.addEventListener("connect", async (ev) => {
      if (!transport && ev.device.vendorId === 0x09c5) {
        try {
          await attach(await UsbTransport.open(ev.device));
          toast("USB プリンターを検出しました", "ok");
        } catch {}
      }
    });
  }
}

export async function disconnect() {
  if (transport) await transport.close();
  transport = null;
  info = null;
  emit();
}

/** Small status chip for headers. */
export function printerChip() {
  const el = h("button", { class: "chip printer-chip", title: "プリンター接続", onclick: () => connectDialog() });
  const paint = () => {
    el.replaceChildren(
      mi(transport ? (transport.kind === "usb" ? "usb" : "bluetooth_connected") : "print_disabled"),
      transport
        ? `${info?.model || transport.name}${info?.battery != null ? ` · ${info.battery}%` : ""}`
        : "未接続",
    );
    el.classList.toggle("on", !!transport);
  };
  paint();
  const off = onPrinterChange(() => {
    if (el.isConnected) (el._seen = true), paint();
    else if (el._seen) off();
    else paint();
  });
  return el;
}

export function connectDialog() {
  const usbOk = UsbTransport.supported();
  const bleOk = BleTransport.supported();
  const linuxChrome = /Linux/.test(navigator.userAgent) && !/Android/.test(navigator.userAgent);
  const dlg = h(
    "dialog",
    { class: "dialog" },
    h("h2", {}, "プリンターに接続"),
    transport
      ? h(
          "div",
          { class: "conn-info" },
          h("p", {}, `接続中: ${info?.model || transport.name}（${transport.kind === "usb" ? "USB" : "Bluetooth"}）`),
          info ? h("p", { class: "muted" }, `FW ${info.firmware} · ${info.dpi}dpi · 電池 ${info.battery ?? "?"}%`) : null,
          h("button", { class: "btn", onclick: async () => { await disconnect(); dlg.close(); } }, mi("link_off"), "切断"),
        )
      : null,
    h(
      "div",
      { class: "conn-buttons" },
      h(
        "button",
        { class: "btn big", disabled: !usbOk, onclick: async () => { dlg.close(); await connect("usb"); } },
        mi("usb"),
        h("span", {}, "USB で接続", h("small", {}, usbOk ? "ケーブルでつなぐ（安定）" : "このブラウザーは WebUSB 非対応")),
      ),
      h(
        "button",
        { class: "btn big", disabled: !bleOk, onclick: async () => { dlg.close(); await connect("ble"); } },
        mi("bluetooth"),
        h("span", {}, "Bluetooth で接続", h("small", {}, bleOk ? "名前が L1 で始まる機器を選ぶ" : linuxChrome ? "Chrome のフラグで有効化が必要（下記）" : "このブラウザーは Web Bluetooth 非対応")),
      ),
    ),
    !bleOk && linuxChrome
      ? h("p", { class: "muted small" },
          "Linux 版 Chrome では Web Bluetooth が既定で無効です。アドレスバーに ",
          h("code", {}, "chrome://flags/#enable-web-bluetooth"),
          " を入力して「Enabled」にし、Chrome を再起動してください。")
      : null,
    !usbOk && !bleOk ? h("p", { class: "warn" }, "Chrome または Edge で開いてください（iPhone/iPad は非対応）。") : null,
    h("div", { class: "dialog-actions" }, h("button", { class: "btn", onclick: () => dlg.close() }, "閉じる")),
  );
  document.body.append(dlg);
  dlg.addEventListener("close", () => dlg.remove());
  dlg.showModal();
}

/** Build the bitmap actually sent: copies joined with a gap and optional cut line. */
export function jobBitmap(label, s, head = HEAD) {
  const scale = head / HEAD;
  const one = renderLabel(label, scale);
  const copies = Math.max(1, s.copies | 0);
  const gap = copies > 1 ? Math.round(mm2dot(s.gapMm) * scale) : 0;
  const W = one.w * copies + gap * (copies - 1);
  const data = new Uint8Array(W * one.h);
  for (let c = 0; c < copies; c++) {
    const ox = c * (one.w + gap);
    for (let y = 0; y < one.h; y++) data.set(one.data.subarray(y * one.w, (y + 1) * one.w), y * W + ox);
    if (c > 0 && s.cutLine && gap > 0) {
      const cx = ox - Math.ceil(gap / 2);
      for (let y = 0; y < one.h; y++) if ((y >> 3) % 2 === 0) data[y * W + cx] = 1;
    }
  }
  return { w: W, h: one.h, data };
}

/** Print dialog. onPrinted() is called after a successful print. */
export async function printDialog(label, onPrinted) {
  await prepare(label);
  invalidateMasks();
  let s = settings();
  const preview = h("canvas", { class: "print-preview" });
  const progress = h("progress", { max: 1, value: 0, hidden: true });
  const status = h("div", { class: "print-status muted" });
  const paintPreview = () => {
    const bm = jobBitmap(label, s);
    preview.width = bm.w;
    preview.height = bm.h;
    preview.getContext("2d").putImageData(bitmapToImageData(bm), 0, 0);
    status.textContent = `長さ ${((bm.w * 25.4) / 300).toFixed(1)} mm（${s.copies} 枚）`;
  };
  const num = (key, min, max, step, unit) =>
    h("label", { class: "field" }, h("span", {}, unit.label),
      h("div", { class: "inline" },
        h("input", { type: "number", min, max, step, value: s[key], oninput: (e) => { s = saveSettings({ [key]: Number(e.target.value) }); paintPreview(); } }),
        unit.suffix ? h("em", {}, unit.suffix) : null));
  const conn = h("div", { class: "print-conn" });
  const paintConn = () => {
    conn.replaceChildren(
      transport
        ? h("span", { class: "ok" }, mi("check_circle"), `${info?.model || transport.name}（${transport.kind === "usb" ? "USB" : "Bluetooth"}）`)
        : h("span", { class: "warn" }, mi("error"), "プリンター未接続"),
      h("button", { class: "btn small", onclick: () => connectDialog() }, transport ? "変更" : "接続…"),
    );
    printBtn.disabled = !transport || busy;
  };
  const printBtn = h("button", { class: "btn primary", onclick: () => doPrint() }, mi("print"), "印刷");
  const dlg = h(
    "dialog",
    { class: "dialog print-dialog" },
    h("h2", {}, "印刷"),
    h("div", { class: "preview-wrap" }, preview),
    status,
    h(
      "div",
      { class: "print-grid" },
      num("copies", 1, 50, 1, { label: "部数", suffix: "枚" }),
      h("label", { class: "field" }, h("span", {}, "濃さ"),
        h("select", { onchange: (e) => (s = saveSettings({ density: Number(e.target.value) })) },
          ...[["0", "薄い"], ["1", "普通"], ["2", "濃い"]].map(([v, t]) => h("option", { value: v, selected: String(s.density) === v }, t)))),
      num("gapMm", 0, 30, 1, { label: "ラベル間の余白", suffix: "mm" }),
      h("label", { class: "field check" },
        h("input", { type: "checkbox", checked: s.cutLine, onchange: (e) => { s = saveSettings({ cutLine: e.target.checked }); paintPreview(); } }),
        h("span", {}, "ラベル間に切り取り線")),
      num("feedMm", 0, 30, 1, { label: "最後の送り", suffix: "mm" }),
    ),
    h("details", { class: "adv" },
      h("summary", {}, "向きの補正"),
      h("p", { class: "muted" }, "印刷結果の向きがおかしいときだけ変更します。"),
      h("label", { class: "field check" },
        h("input", { type: "checkbox", checked: s.rotate180, onchange: (e) => (s = saveSettings({ rotate180: e.target.checked })) }),
        h("span", {}, "180° 回転")),
      h("label", { class: "field check" },
        h("input", { type: "checkbox", checked: s.mirror, onchange: (e) => (s = saveSettings({ mirror: e.target.checked })) }),
        h("span", {}, "上下反転（鏡像）"))),
    conn,
    progress,
    h("div", { class: "dialog-actions" }, h("button", { class: "btn", onclick: () => dlg.close() }, "閉じる"), printBtn),
  );
  const off = onPrinterChange(paintConn);
  document.body.append(dlg);
  dlg.addEventListener("close", () => { off(); dlg.remove(); });
  paintConn();
  paintPreview();
  dlg.showModal();

  async function doPrint() {
    if (!transport || busy) return;
    busy = true;
    paintConn();
    progress.hidden = false;
    progress.value = 0;
    try {
      const head = info?.head || HEAD;
      const bm = jobBitmap(label, s, head);
      const rows = toPrinterRows(bm, s);
      const res = await printPages(transport, [{ rows, height: bm.w, bytesPerRow: bm.h / 8 }], {
        density: s.density,
        feedDots: Math.round(mm2dot(s.feedMm) * (head / HEAD)),
        onProgress: (f, text) => {
          progress.value = f;
          status.textContent = text;
        },
      });
      if (res.info) info = res.info;
      emit();
      if (res.warnings.length) toast(res.warnings.join("、"), "warn", 8000);
      toast("印刷しました", "ok");
      onPrinted?.();
      dlg.close();
    } catch (e) {
      console.error(e);
      toast(e.message || String(e), "error", 9000);
      status.textContent = "失敗: " + (e.message || e);
    } finally {
      busy = false;
      progress.hidden = true;
      paintConn();
    }
  }
}
