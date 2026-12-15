import {amountToggle} from "./preferences.js";
import {applyPrivacy} from "./privacy.js";
import {monthLabel, shortMonth, today} from "./format.js";
import {transactions} from "./views/transactions.js";
import {refreshWallets} from "./views/wallets.js";
import {payables, refreshPayables} from "./views/payables.js";
import {home, refreshCharts} from "./views/home.js";
import {insights, refreshInsights} from "./views/insights.js";

export const phone = matchMedia("(max-width: 820px)");

const views = new Map([
  ["#/wallets", ["Wallets", () => document.createDocumentFragment()]],
  ["#/payables", ["Payables", payables]],
  ["#/home", ["Overview", home]],
  ["#/transactions", ["Transactions", transactions]],
  ["#/insights", ["Insights", insights]],
]);

export function updateMonth(state) {
  const month = document.querySelector("#month");
  month.dateTime = state.month;
  month.title = monthLabel(state.month);
  month.textContent = phone.matches ? shortMonth(state.month) : month.title;
  document.querySelector("#next").disabled = state.month >= today().slice(0, 7);
  document.querySelector("#prev").disabled = state.month === "0001-01";
}

export function route(state) {
  if (!views.has(location.hash)) history.replaceState(null, "", "#/home");
  state.history?.dispose();
  state.history = null;
  state.route = location.hash;
  const [title, render] = views.get(state.route);
  document.querySelector("#overview-privacy")?.remove();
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
  const section = title.toLowerCase();
  const top = document.querySelector(".top");
  function updatePrivacy() {
    applyPrivacy(state);
    const eye = amountToggle(section, top, () => {
      updatePrivacy();
      state.refresh();
    });
    eye.id = "overview-privacy";
    top.querySelector("#overview-privacy")?.remove();
    top.append(eye);
  }
  const separateToggle = ["#/wallets", "#/payables"].includes(state.route);
  state.privacyField = (separateToggle ? section.slice(0, -1) : section) + "AmountsHidden";
  state.refreshPrivacy = () => {
    if (!separateToggle) updatePrivacy();
    else applyPrivacy(state);
    state.refresh();
  };
  if (separateToggle) applyPrivacy(state);
  else updatePrivacy();
  state.greet();
  state.request++;
  state.chartRevision=(state.chartRevision||0)+1;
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
  if (state.route === "#/insights") refreshInsights(state);
  updateMonth(state);
  void view.offsetWidth;
  view.classList.add("anim-in");
  window.scrollTo(0, 0);
}
