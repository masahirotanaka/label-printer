// App shell: hash routing between home, templates, history and the editor.

import { $ } from "./util.js";
import { showHome, showTemplates, showHistory } from "./home.js";
import { openEditor } from "./editor.js";
import { getLabel } from "./store.js";
import { newLabel } from "./model.js";
import { autoConnect } from "./printer.js";

const root = $("#app");
let cleanup = null;
const drafts = new Map(); // unsaved labels opened in the editor

const nav = {
  go: (hash) => {
    if (location.hash === hash) route();
    else location.hash = hash;
  },
  newLabel: () => {
    const l = newLabel();
    drafts.set(l.id, { label: l, isNew: true });
    nav.go(`#/edit/${l.id}`);
  },
  fromTemplate: (t) => {
    const l = t.build();
    l._layout = t.layout;
    drafts.set(l.id, { label: l, isNew: true });
    nav.go(`#/edit/${l.id}`);
  },
  open: (l, isNew) => {
    drafts.set(l.id, { label: l, isNew });
    nav.go(`#/edit/${l.id}`);
  },
};

async function route() {
  cleanup?.();
  cleanup = null;
  const hash = location.hash || "#/";
  const m = hash.match(/^#\/edit\/(.+)$/);
  window.scrollTo(0, 0);
  if (m) {
    const id = decodeURIComponent(m[1]);
    const d = drafts.get(id);
    const label = d?.label || (await getLabel(id));
    drafts.delete(id);
    if (!label) return nav.go("#/");
    document.body.dataset.view = "editor";
    cleanup = openEditor(root, label, { onBack: () => nav.go("#/"), isNew: d?.isNew });
    return;
  }
  document.body.dataset.view = "home";
  if (hash === "#/templates") return showTemplates(root, nav);
  if (hash === "#/history") return showHistory(root, nav);
  return showHome(root, nav);
}

window.addEventListener("hashchange", route);
route();
autoConnect();

if ("serviceWorker" in navigator && location.protocol !== "file:") {
  navigator.serviceWorker.register("sw.js").catch((e) => console.warn("sw", e));
}
