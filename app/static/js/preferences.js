import {scope} from "./offline-key.js";
import {walletDrag} from "./wallet-drag.js";
import {icon} from "./icons.js";
import {el} from "./transaction-ui.js";
import {openModal} from "./modal.js";
import {toast} from "./toast.js";

const key = "ft.custom.v2." + scope;
export const prefs = {hidden: ["trend","heat","largest"], layout: [], walletOrder: [], emoji: {}, rules: {}, learning: true};
let cipher;
let revision = 0;
try {
  const saved = JSON.parse(localStorage.getItem(key));
  if (saved) Object.assign(prefs, saved);
  else {
    // Preserve layout and privacy without assigning old personal data to a new ledger.
    const old = JSON.parse(localStorage.getItem("ft.custom.v1")) || {};
    for (const field of ["layout","hidden","compact","large","start","learning"])
      if (field in old) prefs[field] = old[field];
    for (const section of ["wallet", "payable", "overview", "transactions", "insights"])
      prefs[section+"AmountsHidden"] = Boolean(old[section+"AmountsHidden"] || localStorage.getItem("ft.masked")==="true");
  }
  const app = document.querySelector("#app");
  const raw = Uint8Array.from(atob(app.dataset.preferences), c=>c.charCodeAt(0));
  delete app.dataset.preferences;
  cipher = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt","decrypt"]);
  const secret = JSON.parse(localStorage.getItem(key+".private"));
  if (secret) {
    const data = await crypto.subtle.decrypt({name:"AES-GCM",iv:new Uint8Array(secret.iv)},
      cipher, new Uint8Array(secret.data));
    const {rules, displayName, pendingPreferences} = JSON.parse(new TextDecoder().decode(data));
    Object.assign(prefs, {rules, displayName, pendingPreferences});
  }
} catch { /* Browser defaults if storage or crypto is unavailable. */ }

export async function persist() {
  const version = ++revision;
  try {
    const {rules, displayName, pendingPreferences, ...layout} = prefs;
    localStorage.setItem(key, JSON.stringify(layout));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const plain = new TextEncoder().encode(JSON.stringify({rules, displayName, pendingPreferences}));
    const data = await crypto.subtle.encrypt({name:"AES-GCM", iv}, cipher, plain);
    if (version === revision)
      localStorage.setItem(key+".private", JSON.stringify({iv:[...iv], data:[...new Uint8Array(data)]}));
  } catch { toast("Some preferences could only be saved for this session."); }
}

export function button(label, click, cls = "") {
  const node = el("button", cls, label);
  node.type = "button";
  node.onclick = click;
  return node;
}

export function ordered(ids, order) {
  return [...order.filter(id => ids.includes(id)), ...ids.filter(id => !order.includes(id))];
}

export function draggable(node, id, move) {
  node.draggable = true;
  node.ondragstart = e => e.dataTransfer.setData("application/x-finance-item", String(id));
  node.ondragover = e => e.preventDefault();
  node.ondrop = e => {
    e.preventDefault();
    move(e.dataTransfer.getData("application/x-finance-item"), id);
  };
}

export function reorder(title, labels, field, refresh) {
  const form = el("form", "arrange");
  const ids = ordered([...labels.keys()], prefs[field]);
  const hidden = new Set(prefs.hidden);
  function draw() {
    form.replaceChildren();
    for (const [i,id] of ids.entries()) {
      const row = el("div", "arrange-row");
      const label = el("label", "", labels.get(id));
      if (field === "layout") {
        const check = el("input");
        check.type = "checkbox";
        check.checked = !hidden.has(id);
        check.onchange = () => check.checked ? hidden.delete(id) : hidden.add(id);
        label.prepend(check);
      }
      if (field === "walletOrder") row.dataset.walletId = id;
      else draggable(row, id, from => {
        const index = ids.findIndex(v => String(v) === from);
        if (index >= 0) move(index, i);
      });
      row.append(label);
      for (const step of [-1,1]) {
        const arrow = button(step < 0 ? "↑" : "↓", () => move(i, i + step));
        arrow.disabled = ids[i + step] === undefined;
        arrow.setAttribute("aria-label", labels.get(id) + (step < 0 ? " up" : " down"));
        row.append(arrow);
      }
      form.append(row);
    }
    const save = el("button", "pri", "Save order");
    form.append(save);
    if (field === "walletOrder" && ids.length > 1) walletDrag(form, nodes => {
      ids.splice(0, ids.length, ...nodes.map(node => Number(node.dataset.walletId)));
      draw();
    });
    if (field === "layout") form.append(button("Reset layout", () => {
      prefs.layout = [];
      prefs.hidden = ["trend","heat","largest"];
      done();
    }));
  }
  function move(i,j) {
    ids.splice(j,0,ids.splice(i,1)[0]);
    draw();
    form.children[j].querySelector("button:not(:disabled)")?.focus();
  }
  function done() {
    const edits = {[field]:prefs[field]};
    if (field === "layout") edits.hidden = prefs.hidden;
    sharePreferences(edits);
    modal.close();
    refresh();
  }
  form.onsubmit = e => {
    e.preventDefault();
    if (field === "layout") {
      if (ids.every(id => hidden.has(id))) return toast("Choose at least one card.");
      prefs.hidden = [...hidden];
    }
    prefs[field] = ids;
    done();
  };
  draw();
  const modal = openModal(title, form);
}

export function sharePreferences(detail) {
  document.dispatchEvent(new CustomEvent("account-change", {detail}));
}

export function amountToggle(section, root, refresh) {
  const key = section + "AmountsHidden";
  const hidden = Boolean(prefs[key]);
  const toggle = button("", () => {
    prefs[key] = !hidden;
    sharePreferences({[key]: !hidden});
    refresh();
    root.querySelector(".amount-toggle")?.focus({preventScroll:true});
  }, "amount-toggle");
  toggle.title = (hidden ? "Show " : "Hide ") + section + " amounts";
  toggle.setAttribute("aria-label", toggle.title);
  toggle.append(icon(hidden ? "eye-off" : "eye"));
  return toggle;
}
