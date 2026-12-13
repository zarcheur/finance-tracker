import {monthLabel, shortMonth, today} from "./format.js";
import {transactions} from "./views/transactions.js";
import {refreshWallets} from "./views/wallets.js";
import {payables, refreshPayables} from "./views/payables.js";
import {home, refreshCharts} from "./views/home.js";
import {insights} from "./views/insights.js";

export const phone = matchMedia("(max-width: 820px)");

const views = new Map([
  ["#/wallets", ["Wallets", () => document.createDocumentFragment()]],
  ["#/payables", ["Payables", payables]],
  ["#/home", ["Home", home]],
  ["#/transactions", ["Transactions", transactions]],
  ["#/insights", ["Insights", insights]],
]);

export function updateMonth(state) {
  const month = document.querySelector("#month");
  month.dateTime = state.month;
  month.title = monthLabel(state.month);
  month.textContent = phone.matches ? shortMonth(state.month) : month.title;
  document.querySelector("#export").href = "/api/export.csv?month=" + state.month;
  document.querySelector("#next").disabled = state.month >= today().slice(0, 7);
  document.querySelector("#prev").disabled = state.month === "0001-01";
}

export function route(state) {
  if (!views.has(location.hash)) history.replaceState(null, "", "#/home");
  state.history?.dispose();
  state.history = null;
  state.route = location.hash;
  const [title, render] = views.get(state.route);
  document.querySelector(".top [data-add]").hidden = state.route === "#/home";
  document.querySelector(".month-picker").hidden = state.route === "#/payables";
  document.title = title + " · Finance Tracker";
  document.querySelector(".title").textContent = title;
  for (const link of document.querySelectorAll('nav a[href^="#/"]')) {
    const active = link.hash === state.route;
    link.classList.toggle("on", active);
    if (active) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }

  const view = document.querySelector("#view");
  view.classList.remove("anim-in");
  view.replaceChildren(render(state));
  if (state.route === "#/wallets") {
    const panel = document.createElement("section");
    panel.id = "wallet-panel";
    panel.className = "wallet-panel";
    view.append(panel);
  }
  state.walletReady = refreshWallets(state);
  state.payReady = refreshPayables(state);
  if (state.route === "#/home") refreshCharts(state);
  updateMonth(state);
  void view.offsetWidth;
  view.classList.add("anim-in");
  window.scrollTo(0, 0);
}
