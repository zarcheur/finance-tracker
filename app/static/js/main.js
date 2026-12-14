import {personalize} from "./personalization.js";
import {refreshPayables} from "./views/payables.js";
import {setupSync} from "./queue.js";
import {refreshInsights} from "./views/insights.js";
import {openAppearanceDialog} from "./appearance.js";
import {longDate, shiftMonth, today} from "./format.js";
import {openModal} from "./modal.js";
import {el} from "./transaction-ui.js";
import {icon} from "./icons.js";
import {phone, route, updateMonth} from "./router.js";
import {setupComposer} from "./composer.js";

import {saved, refreshCharts} from "./views/home.js";

import {refreshWallets} from "./views/wallets.js";
import {cachedWallets} from "./wallet-data.js";

const state = {
  wallets: cachedWallets(),
  refresh(ids = []) {
    state.walletReady = refreshWallets(state);
    state.payReady = refreshPayables(state);
    if (state.route === "#/home") refreshCharts(state);
    else if (state.route === "#/transactions") state.history.reload(ids);
    else if (state.route === "#/insights") refreshInsights(state);
  },
  month: today().slice(0, 7), request: 0, items: [], notices: [], busy: false,
  composer: document.querySelector("#composer"),
  categories: new Map(Array.from(document.querySelector("#categories").content.children,
    option => [option.value, option.dataset])),
};

setupComposer(state, items => saved(state, items, month => {
  state.month = month;
  if (state.route !== "#/transactions") location.hash = "#/transactions";
  else {
    updateMonth(state);
    state.refresh(items.map(item => item.id));
  }
}));
const nav = document.querySelector("#nav");
const menu = document.querySelector("#menu");
const backdrop = document.querySelector("#backdrop");
const top = document.querySelector("#btop");

for (const node of document.querySelectorAll("[data-icon]")) {
  node.prepend(icon(node.dataset.icon));
}

const more = document.querySelector("#more-toggle");
const options = document.querySelector("#more-options");

const displayName = document.querySelector("#display-name");
let name = "";
try { name = localStorage.getItem("ft.displayName") || ""; } catch { /* Storage disabled. */ }
if (name) displayName.textContent = name;
const greeting = el("small", "greeting");
document.querySelector("#entry-dock").before(greeting);
const hourInManila = new Intl.DateTimeFormat("en-GB", {hour:"2-digit", timeZone:"Asia/Manila"});
state.greet = () => {
  greeting.hidden = !name || state.route !== "#/home";
  const hour = Number(hourInManila.format(new Date()));
  const period = hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening";
  greeting.textContent = "Good " + period + ", " + name + "!";
};
document.querySelector("#profile").addEventListener("click", () => {
  const form = el("form", "wallet-form");
  const label = el("label", "wide", "Display name");
  const input = el("input", "q");
  input.maxLength = 40;
  input.value = name;
  input.autocomplete = "nickname";
  label.append(input);
  const note = el("small", "muted wide", "Saved in this browser only. Leave blank to clear.");
  const save = el("button", "pri wide", "Save");
  form.append(label, note, save);
  const modal = openModal("Your profile", form);
  form.onsubmit = event => {
    event.preventDefault();
    const value = input.value.trim();
    try {
      if (value) localStorage.setItem("ft.displayName", value);
      else localStorage.removeItem("ft.displayName");
    } catch {
      note.textContent = "Allow browser storage to save a display name.";
      return;
    }
    name = value;
    state.greet();
    displayName.textContent = value || "Set your name";
    modal.close();
  };
});

function toggleOptions(open) {
  options.hidden = !open;
  more.setAttribute("aria-expanded", String(open));
  if (open) nav.scrollTop = nav.scrollHeight;
}

more.addEventListener("click", () => toggleOptions(options.hidden));
document.addEventListener("click", event => {
  if (!more.contains(event.target) && !options.contains(event.target)) toggleOptions(false);
});
function drawer(open) {
  if (!open) toggleOptions(false);
  const returnFocus = !open && phone.matches && nav.contains(document.activeElement);
  menu.setAttribute("aria-expanded", String(open));
  nav.classList.toggle("open", open);
  nav.inert = phone.matches && !open;
  backdrop.classList.toggle("show", open);
  document.querySelector("main").inert = open;
  document.querySelector("#bnav").inert = open;
  top.inert = open;
  if (open) nav.querySelector(".on").focus();
  else if (returnFocus) menu.focus();
}

menu.addEventListener("click", () => drawer(true));
backdrop.addEventListener("click", () => drawer(false));
nav.addEventListener("click", event => {
  if (phone.matches && event.target.closest("a")) drawer(false);
});
document.addEventListener("keydown", event => {
  if (document.querySelector("#modal").open) return;
  if (event.key === "Escape" && !options.hidden) {
    toggleOptions(false);
    more.focus();
    return;
  }
  if (!nav.classList.contains("open")) return;
  if (event.key === "Escape") drawer(false);
  if (event.key === "Tab") {
    const links = [...nav.querySelectorAll("a, button")].filter(node => node.getClientRects().length);
    const first = links[0], last = links[links.length - 1];
    if (document.activeElement === (event.shiftKey ? first : last)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  }
});
document.querySelector("#appearance").addEventListener("click", openAppearanceDialog);
document.querySelector("#theme-picker").addEventListener("click", openAppearanceDialog);
for (const [id, step] of [["prev", -1], ["next", 1]]) {
  document.getElementById(id).addEventListener("click", () => {
    state.month = shiftMonth(state.month, step);
    updateMonth(state);
    state.refresh();
  });
}
phone.addEventListener("change", () => {
  drawer(false);
  updateMonth(state);
});
window.addEventListener("hashchange", () => {
  drawer(false);
  document.querySelector("#modal[open]")?.close();
  route(state);
  document.querySelector(".title").focus({preventScroll: true});
});
top.addEventListener("click", () => {
  window.scrollTo(0, 0);
  document.querySelector(".title").focus();
});
window.addEventListener("scroll", () => {
  top.hidden = window.scrollY < 300;
  top.classList.toggle("show", !top.hidden);
});
function connection() {
  document.querySelector("#offline").hidden = navigator.onLine;
  document.querySelector(".entry-link").hidden = navigator.onLine;
}
window.addEventListener("online", connection);
window.addEventListener("offline", connection);
connection();
personalize(state,()=>route(state));
drawer(false);
route(state);

setupSync(() => state.refresh());
let lastDay = today();
const dateLabel = document.querySelector("#date-label");
dateLabel.textContent = longDate(lastDay);
function checkDay() {
  state.greet();
  if (!document.hidden && lastDay !== today()) {
    lastDay = today();
    dateLabel.textContent = longDate(lastDay);
    state.refresh();
  }
}
document.addEventListener("visibilitychange", checkDay);
setInterval(checkDay, 60000);
try { localStorage.setItem("ft.entry", "enabled"); } catch { /* Storage disabled. */ }
nav.querySelector("form").addEventListener("submit", () => {
  try { localStorage.removeItem("ft.entry"); localStorage.removeItem("ft.wallets"); } catch { /* Storage disabled. */ }
});

const install = document.querySelector("#install");
let prompt;
window.addEventListener("beforeinstallprompt", event => {
  event.preventDefault();
  prompt = event;
  install.hidden = false;
});
install.addEventListener("click", async () => {
  if (!prompt) return;
  const current = prompt;
  prompt = null;
  install.hidden = true;
  await current.prompt();
});
window.addEventListener("appinstalled", () => { install.hidden = true; });
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(() => {
    const link = document.querySelector(".entry-link");
    link.textContent = "Offline startup unavailable. Open manual entry while connected.";
    link.hidden = false;
  });
}
