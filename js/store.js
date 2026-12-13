// Saved labels in IndexedDB, settings in localStorage.

const DB = "label-printer";
const STORE = "labels";
let dbp;

function db() {
  if (!dbp) {
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => {
        const s = r.result.createObjectStore(STORE, { keyPath: "id" });
        s.createIndex("updatedAt", "updatedAt");
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  return dbp;
}

async function tx(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(STORE, mode);
    const out = fn(t.objectStore(STORE));
    t.oncomplete = () => res(out?.result ?? out);
    t.onerror = () => rej(t.error);
  });
}

export const listLabels = async () =>
  (await tx("readonly", (s) => s.getAll())).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
export const getLabel = (id) => tx("readonly", (s) => s.get(id));
export const putLabel = (label) => tx("readwrite", (s) => s.put(label));
export const deleteLabel = (id) => tx("readwrite", (s) => s.delete(id));

const SKEY = "lp.settings";
const DEFAULTS = {
  density: 1,
  feedMm: 3,
  copies: 1,
  gapMm: 4,
  cutLine: true,
  rotate180: false,
  mirror: false,
  zoom: 3,
};

export function settings() {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(SKEY) || "{}") };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(patch) {
  const s = { ...settings(), ...patch };
  try {
    localStorage.setItem(SKEY, JSON.stringify(s));
  } catch {}
  return s;
}
