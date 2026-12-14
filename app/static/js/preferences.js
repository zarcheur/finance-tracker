import {icon} from "./icons.js";
import {el} from "./transaction-ui.js";
import {openModal} from "./modal.js";
import {toast} from "./toast.js";

const key = "ft.custom.v1";
export const prefs = {hidden: ["trend","heat","largest"], layout: [], walletOrder: [], emoji: {}, rules: {}, learning: true};
try { Object.assign(prefs, JSON.parse(localStorage.getItem(key))); } catch { /* Browser defaults */ }

// Carry forward the previous global privacy preference on upgrade.
try {
  if (localStorage.getItem("ft.masked") === "true") {
    for (const section of ["wallet", "payable", "overview", "transactions", "insights"])
      prefs[section + "AmountsHidden"] = true;
    localStorage.setItem(key, JSON.stringify(prefs));
    localStorage.removeItem("ft.masked");
  }
} catch { /* Browser storage unavailable. */ }

export function persist() {
  try { localStorage.setItem(key, JSON.stringify(prefs)); }
  catch { toast("Browser storage unavailable. Preferences last only this session."); }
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
      draggable(row, id, from => {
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
  function done() { persist(); modal.close(); refresh(); }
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

export function amountToggle(section, root, refresh) {
  const key = section + "AmountsHidden";
  const hidden = Boolean(prefs[key]);
  const toggle = button("", () => {
    prefs[key] = !hidden;
    persist();
    refresh();
    root.querySelector(".amount-toggle")?.focus({preventScroll:true});
  }, "amount-toggle");
  toggle.title = (hidden ? "Show " : "Hide ") + section + " amounts";
  toggle.setAttribute("aria-label", toggle.title);
  toggle.append(icon(hidden ? "eye-off" : "eye"));
  return toggle;
}
