import {prefs, sharePreferences, persist} from "./preferences.js";
import {icon} from "./icons.js";

// Mask rendered currency, including chart labels, tooltips and freshly loaded rows.
// Keep original text off the DOM. Editable fields are intentionally unaffected.
const currency = /[+−-]?₱\s?[\d,]+(?:\.\d+)?[KMBT]?/g;
const originals = new WeakMap();
let masked = false;
let held;

function conceal() {
  if (held) held.textContent = "••••";
  held = null;
}

function update(node) {
  if (node.nodeType === Node.TEXT_NODE) {
    const parent = node.parentElement;
    if (!masked || !parent || parent.closest(".private-value,textarea,script,style") ||
        !node.data.includes("₱")) return;
    const parts = [];
    let i = 0;
    for (const match of node.data.matchAll(currency)) {
      const span = parent.namespaceURI === "http://www.w3.org/2000/svg"
        ? document.createElementNS(parent.namespaceURI, "tspan") : document.createElement("span");
      span.classList.add("private-value");
      span.textContent = "••••";
      if (!parent.closest("button,a,input,select")) span.tabIndex = 0;
      originals.set(span, match[0]);
      parts.push(node.data.slice(i,match.index),span);
      i = match.index + match[0].length;
    }
    if (parts.length) node.replaceWith(...parts,node.data.slice(i));
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return;
  if (node.matches(".private-value")) {
    if (!masked && originals.has(node)) node.replaceWith(originals.get(node));
    return;
  }
  labels(node);
  for (const child of [...node.childNodes]) update(child);
}

function labels(node) {
  for (const key of ["aria-label","title"]) {
    const text = node.getAttribute(key);
    const saved = originals.get(node) || {};
    if (masked && text?.includes("₱")) {
      const safe = text.replace(currency,"••••");
      if (safe === text) continue;
      saved[key] = {text,safe};
      originals.set(node,saved);
      node.setAttribute(key,safe);
    } else if (saved[key] && (!masked || saved[key].safe !== text)) {
      if (saved[key].safe === text) node.setAttribute(key,saved[key].text);
      delete saved[key];
    }
  }
}

export function applyPrivacy(state) {
  const toggle = document.querySelector("#privacy");
  toggle.replaceChildren(icon(prefs.privacy ? "eye-off" : "eye"),"Privacy mode");
  toggle.setAttribute("aria-pressed", String(Boolean(prefs.privacy)));
  const next = Boolean(prefs.privacy || prefs[state.privacyField]);
  state.amountsMasked = next;
  conceal();
  if (next === masked) return;
  masked = next;
  update(document.body);
}

export function setupPrivacy(state) {
  const away = document.querySelector("#conceal-away");
  away.checked = Boolean(prefs.concealAway);
  away.onchange = () => { prefs.concealAway = away.checked; persist(); };
  function set(value) {
    prefs.privacy = value;
    applyPrivacy(state);
    sharePreferences({privacy:value});
  }
  document.querySelector("#privacy").onclick = () => set(!prefs.privacy);
  const observer = new MutationObserver(records => {
    if (!masked) return;
    for (const record of records) {
      if (record.type === "attributes") labels(record.target);
      else if (record.type === "characterData") update(record.target);
      else for (const node of record.addedNodes) if (node.isConnected) update(node);
    }
  });
  observer.observe(document.body,{subtree:true,childList:true,characterData:true,attributeFilter:["title","aria-label"]});
  document.addEventListener("keydown", event => {
    if (event.key !== " " || !event.target.matches(".private-value") || event.repeat) return;
    event.preventDefault();
    conceal();
    held = event.target;
    held.textContent = originals.get(held);
  });
  document.addEventListener("keyup",event=>{ if (event.key === " ") conceal(); });
  document.addEventListener("focusout",event=>{ if (event.target === held) conceal(); });
  document.addEventListener("pointerdown", event => {
    const value = event.target.closest(".private-value");
    if (!value || !originals.has(value) || event.button !== 0) return;
    conceal();
    held = value;
    value.textContent = originals.get(value);
    value.setPointerCapture(event.pointerId);
  },true);
  for (const event of ["pointerup","pointercancel","lostpointercapture"])
    document.addEventListener(event,conceal,true);
  document.addEventListener("click", event => {
    if (event.target.closest(".private-value")) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  },true);
  function leave() {
    conceal();
    if (away.checked && !prefs.privacy) set(true);
  }
  window.addEventListener("blur",leave);
  document.addEventListener("visibilitychange",()=>{ if (document.hidden) leave(); });
  document.addEventListener("account-change",()=>applyPrivacy(state));
}
