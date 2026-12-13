// MakeID L1 (FF00 / PeriPage family) command set.
//
//   10 FF 20 F0 / F1 / F2   model / firmware / serial (ASCII replies)
//   10 FF 40                status
//   10 FF 50 F1             battery: [00, percent]
//   10 FF FE 01             session open (also sent before every image)
//   10 FF 10 00 D           density 0..2, printer answers "OK"
//   1D 76 30 00 xL xH yL yH raster, x = bytes per row, y = rows
//   1B 4A n                 feed n dots
//   10 FF FE 45             session close, printer answers AA when done

import { sleep } from "./util.js";

const B = (...a) => Uint8Array.from(a);
const ascii = (u8) => String.fromCharCode(...u8).replace(/[^\x20-\x7e]/g, "");

export const CMD = {
  model: B(0x10, 0xff, 0x20, 0xf0),
  firmware: B(0x10, 0xff, 0x20, 0xf1),
  serial: B(0x10, 0xff, 0x20, 0xf2),
  status: B(0x10, 0xff, 0x40),
  battery: B(0x10, 0xff, 0x50, 0xf1),
  open: B(0x10, 0xff, 0xfe, 0x01),
  close: B(0x10, 0xff, 0xfe, 0x45),
  density: (d) => B(0x10, 0xff, 0x10, 0x00, d),
  feed: (n) => B(0x1b, 0x4a, n),
};

const STATUS_TEXT = {
  0x01: "テープがないか、カバーが開いています",
  0x02: "カバーが開いています",
  0x03: "ヘッドが高温です",
  0x04: "電池残量が少なくなっています",
};

async function ask(t, cmd, ms = 800) {
  t.mark();
  await t.write(cmd);
  return t.reply(ms);
}

/** Query identity and battery. Also required by the printer before a session. */
export async function readInfo(t) {
  const model = ascii(await ask(t, CMD.model));
  const firmware = ascii(await ask(t, CMD.firmware));
  const serial = ascii(await ask(t, CMD.serial));
  await ask(t, CMD.status, 500);
  const bat = await ask(t, CMD.battery, 600);
  const m = /L1[^0-9]*(203|300)/i.exec(model);
  const dpi = m ? Number(m[1]) : 300;
  return {
    model: model.match(/L1[-\w]*/)?.[0] || model || "不明",
    firmware,
    serial,
    battery: bat.length >= 2 ? bat[bat.length - 1] : null,
    dpi,
    head: dpi === 203 ? 96 : 144,
  };
}

function statusWarnings(bytes) {
  const out = [];
  for (let i = 0; i + 1 < bytes.length; i++) {
    if (bytes[i] === 0xff && STATUS_TEXT[bytes[i + 1]]) out.push(STATUS_TEXT[bytes[i + 1]]);
  }
  return [...new Set(out)];
}

/**
 * Print pages. Each page: { rows: Uint8Array, height: rows, bytesPerRow }.
 * onProgress(fraction, text)
 */
export async function printPages(t, pages, { density = 1, feedDots = 36, onProgress } = {}) {
  onProgress?.(0, "プリンターを確認中…");
  const info = await readInfo(t);

  t.mark();
  await t.write(CMD.open);
  await sleep(60);
  await t.write(CMD.density(density));
  const ok = await t.waitFor((b) => {
    for (let i = 0; i + 1 < b.length; i++) if (b[i] === 0x4f && b[i + 1] === 0x4b) return true;
    return false;
  }, 3000);
  if (!ok) throw new Error("プリンターが印刷開始に応答しません（OK が返りません）");

  const total = pages.reduce((s, p) => s + p.rows.length, 0);
  let sent = 0;
  for (const [i, p] of pages.entries()) {
    const hdr = B(0x1d, 0x76, 0x30, 0x00, p.bytesPerRow & 0xff, p.bytesPerRow >> 8, p.height & 0xff, p.height >> 8);
    const buf = new Uint8Array(CMD.open.length + hdr.length + p.rows.length);
    buf.set(CMD.open, 0);
    buf.set(hdr, CMD.open.length);
    buf.set(p.rows, CMD.open.length + hdr.length);
    await t.write(buf, (n) => onProgress?.((sent + Math.max(0, n - 12)) / total, `送信中 ${i + 1}/${pages.length}`));
    sent += p.rows.length;
  }
  let f = feedDots;
  while (f > 0) {
    const n = Math.min(255, f);
    await t.write(CMD.feed(n));
    f -= n;
  }

  onProgress?.(1, "印刷中…");
  t.mark();
  await t.write(CMD.close);
  const rows = pages.reduce((s, p) => s + p.height, 0);
  const done = await t.waitFor((b) => b.includes(0xaa), 20000 + rows * 15);
  const warnings = statusWarnings(Uint8Array.from(t.rx));
  if (!done) throw new Error("印刷完了の応答がありません" + (warnings.length ? `（${warnings.join("、")}）` : ""));
  return { info, warnings };
}
