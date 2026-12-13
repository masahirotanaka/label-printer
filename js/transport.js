// Byte transports to the printer: WebUSB and Web Bluetooth.
// Both expose write(bytes, onProgress), waitFor(pred, ms), close() and keep
// every received byte in `rx` so the protocol layer can look for replies.

import { sleep } from "./util.js";

class Transport {
  constructor() {
    this.rx = [];
    this.waiters = new Set();
    this.ondisconnect = null;
    this.onlog = null;
    this.kind = "";
    this.name = "";
  }
  _received(u8) {
    for (const b of u8) this.rx.push(b);
    this.onlog?.("rx", u8);
    for (const w of this.waiters) w();
  }
  /** Forget everything received so far. */
  mark() {
    this.rx = [];
  }
  /** Resolve with rx once pred(rx) is true, or null after ms. */
  waitFor(pred, ms) {
    return new Promise((resolve) => {
      const check = () => {
        if (pred(this.rx)) {
          done(this.rx.slice());
          return true;
        }
        return false;
      };
      const done = (v) => {
        clearTimeout(timer);
        this.waiters.delete(check);
        resolve(v);
      };
      const timer = setTimeout(() => done(null), ms);
      if (!check()) this.waiters.add(check);
    });
  }
  /** Wait until something arrived and then nothing more for `quietMs`. */
  async reply(ms = 800, quietMs = 120) {
    const first = await this.waitFor((b) => b.length > 0, ms);
    if (!first) return new Uint8Array();
    let n = this.rx.length;
    for (;;) {
      await sleep(quietMs);
      if (this.rx.length === n) break;
      n = this.rx.length;
    }
    return Uint8Array.from(this.rx);
  }
}

// --- WebUSB ------------------------------------------------------------------

export const USB_FILTERS = [{ vendorId: 0x09c5, productId: 0x0200 }];

export class UsbTransport extends Transport {
  constructor(device) {
    super();
    this.device = device;
    this.kind = "usb";
    this.name = device.productName || "USB プリンター";
  }

  static supported() {
    return "usb" in navigator;
  }

  static async request() {
    const dev = await navigator.usb.requestDevice({ filters: USB_FILTERS });
    return UsbTransport.open(dev);
  }

  /** Reopen a device this origin was already allowed to use, if attached. */
  static async known() {
    if (!UsbTransport.supported()) return null;
    const list = await navigator.usb.getDevices();
    return list.find((d) => USB_FILTERS.some((f) => f.vendorId === d.vendorId && f.productId === d.productId)) || null;
  }

  static async open(dev) {
    const t = new UsbTransport(dev);
    await dev.open();
    if (!dev.configuration) await dev.selectConfiguration(1);
    const iface = dev.configuration.interfaces.find((i) =>
      i.alternates.some((a) => a.interfaceClass === 7),
    ) || dev.configuration.interfaces[0];
    const alt = iface.alternates.find((a) => a.interfaceClass === 7) || iface.alternates[0];
    t.epOut = alt.endpoints.find((e) => e.direction === "out")?.endpointNumber;
    t.epIn = alt.endpoints.find((e) => e.direction === "in")?.endpointNumber;
    try {
      await dev.claimInterface(iface.interfaceNumber);
    } catch (e) {
      try { await dev.close(); } catch {}
      const err = new Error(
        "USB インターフェースを確保できません。別のドライバー（Linux の usblp など）が使用中です。README の設定手順を確認してください。",
      );
      err.cause = e;
      throw err;
    }
    t.iface = iface.interfaceNumber;
    t.open = true;
    t._readLoop();
    navigator.usb.addEventListener("disconnect", (t._onDis = (ev) => {
      if (ev.device === dev) t._lost();
    }));
    return t;
  }

  async _readLoop() {
    while (this.open) {
      try {
        const r = await this.device.transferIn(this.epIn, 64);
        if (r.data && r.data.byteLength) this._received(new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength));
      } catch (e) {
        if (this.open) {
          await sleep(200);
          if (!this.device.opened) this._lost();
        }
      }
    }
  }

  _lost() {
    if (!this.open) return;
    this.open = false;
    navigator.usb.removeEventListener("disconnect", this._onDis);
    this.ondisconnect?.();
  }

  async write(bytes, onProgress) {
    const CH = 4096;
    for (let i = 0; i < bytes.length; i += CH) {
      const r = await this.device.transferOut(this.epOut, bytes.subarray(i, i + CH));
      if (r.status !== "ok") throw new Error("USB 送信エラー: " + r.status);
      onProgress?.(Math.min(bytes.length, i + CH), bytes.length);
    }
  }

  async close() {
    this.open = false;
    navigator.usb.removeEventListener("disconnect", this._onDis);
    try { await this.device.releaseInterface(this.iface); } catch {}
    try { await this.device.close(); } catch {}
  }
}

// --- Web Bluetooth -----------------------------------------------------------
// Service FF00: FF02 write without response, FF01 replies, FF03 flow control
// ([01 n] grants n packets, [02 lo hi] reports the ATT MTU).

const SVC = 0xff00;

export class BleTransport extends Transport {
  constructor(device) {
    super();
    this.device = device;
    this.kind = "ble";
    this.name = device.name || "Bluetooth プリンター";
    this.credits = 4;
    this.packet = 97;
  }

  static supported() {
    return "bluetooth" in navigator;
  }

  static async request() {
    const dev = await navigator.bluetooth.requestDevice({
      filters: [{ namePrefix: "L1" }, { services: [SVC] }],
      optionalServices: [SVC],
    });
    return BleTransport.open(dev);
  }

  static async open(dev) {
    const t = new BleTransport(dev);
    let lastErr;
    for (let i = 0; i < 3; i++) {
      try {
        const server = await dev.gatt.connect();
        const svc = await server.getPrimaryService(SVC);
        t.tx = await svc.getCharacteristic(0xff02);
        t.rxc = await svc.getCharacteristic(0xff01);
        t.cx = await svc.getCharacteristic(0xff03);
        t.rxc.addEventListener("characteristicvaluechanged", (e) =>
          t._received(new Uint8Array(e.target.value.buffer.slice(0))),
        );
        t.cx.addEventListener("characteristicvaluechanged", (e) => t._flow(new Uint8Array(e.target.value.buffer.slice(0))));
        await t.rxc.startNotifications();
        await t.cx.startNotifications();
        dev.addEventListener("gattserverdisconnected", () => {
          if (t.open) {
            t.open = false;
            t.ondisconnect?.();
          }
        });
        t.open = true;
        await sleep(300); // initial credit / MTU notifications
        return t;
      } catch (e) {
        lastErr = e;
        try { dev.gatt.disconnect(); } catch {}
        await sleep(500);
      }
    }
    throw lastErr;
  }

  _flow(v) {
    if (v[0] === 0x01 && v.length >= 2) {
      this.credits += v[1];
      this._creditWaiter?.();
    } else if (v[0] === 0x02 && v.length >= 3) {
      const mtu = v[1] | (v[2] << 8);
      if (mtu > 23) this.packet = Math.min(180, mtu - 3);
    }
  }

  async _credit() {
    if (this.credits > 0) return;
    await new Promise((res) => {
      const timer = setTimeout(() => {
        this.credits = Math.max(this.credits, 1); // printer went quiet: keep going
        res();
      }, 1000);
      this._creditWaiter = () => {
        if (this.credits > 0) {
          clearTimeout(timer);
          this._creditWaiter = null;
          res();
        }
      };
    });
  }

  async write(bytes, onProgress) {
    for (let i = 0; i < bytes.length; i += this.packet) {
      if (!this.open) throw new Error("Bluetooth 接続が切れました");
      await this._credit();
      this.credits--;
      await this.tx.writeValueWithoutResponse(bytes.subarray(i, i + this.packet));
      onProgress?.(Math.min(bytes.length, i + this.packet), bytes.length);
    }
  }

  async close() {
    this.open = false;
    try { this.device.gatt.disconnect(); } catch {}
  }
}
