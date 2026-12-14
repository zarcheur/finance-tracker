import {projectedBalance} from "../wallet-data.js";
import {upcoming} from "./payables.js";
import {categories, daily, flow, panel} from "./dashboard.js";
import {api} from "../api.js";
import {el} from "../transaction-ui.js";
import {prefs, ordered, reorder, button} from "../preferences.js";
import {showPeriod, report, periodBar, dates, story, historyChart, heatmap, topRows} from "./report.js";

import {amount, money, monthLabel} from "../format.js";
import {toast} from "../toast.js";
import {openModal} from "../modal.js";

export function home(state) {
  const root = el("div", "overview");
  state.charts = root;
  return root;
}

function breakdown(data, bills) {
  const body = el("div", "balance-details");
  const t = data.totals;
  for (const [label, value] of [
    ["All balances", t.total], ["Savings", t.savings], ["Restricted", t.restricted],
    ["Liquid balances", t.total - t.savings - t.restricted], ["Maintaining", t.reserved],
    ["Set aside for payables", data.allocated], ["Available to spend", t.available],
  ]) {
    const row = el("div");
    row.append(el("span", "", label), el("b", "", amount(value)));
    body.append(row);
  }
  if (bills) {
    const projected = projectedBalance(data, bills);
    const row = el("div");
    row.append(el("span", "", "After open payables"), el("b", projected < 0 ? "bad" : "", amount(projected)));
    body.append(row, el("p", "muted", "Subtracts the unfunded portion of all open bills and loans. Future repeats are excluded."));
  }
  body.append(el("p", "muted", "Each liquid wallet contributes only its positive balance after reserves and payables."));
  openModal("Balance breakdown", body);
}

function funds(data, bills) {
  const hero = panel("Available to spend", "spendable");
  const button = el("button", "", "Balance breakdown →");
  button.onclick = () => breakdown(data, bills);
  hero.append(el("strong", "", amount(data.totals.available)), button);
  if (data.items.some(w => !w.archived && w.allocated && w.current < w.maintaining_centavos + w.allocated)) {
    hero.firstChild.append(el("small", "", "Reserved funds are short. Review Wallets."));
  }
  return hero;
}

function wallets(state, data) {
  const box = panel("Wallets", "wallet-overview", "View wallets", "wallets");
  const active = data.items.filter(w => !w.archived);
  if (!active.length) box.append(el("p", "muted", "Add a wallet to track your balances."));
  for (const w of active) {
    const row = el("a", "wallet-preview");
    row.href = "#/transactions";
    row.onclick = () => { state.filterWallet = String(w.id); };
    const icon = el("span", "wallet-icon" + (w.today_net > 0 ? " surplus" : w.today_net < 0 ? " deficit" : ""), w.icon);
    icon.title = "Today’s net " + amount(w.today_net);
    const held = w.maintaining_centavos + w.allocated;
    let note = held ? amount(held) + " reserved" : "";
    if (w.classification !== "liquid") note = w.classification === "savings" ? "Savings" : "Restricted";
    row.append(icon, el("b", "", w.name), el("small", "", note), el("b", "", amount(w.current)));
    box.append(row);
  }
  return box;
}

const labels = new Map(Object.entries({
  metrics:"Balances & cash flow", story:"Financial summary", bills:"Payment warnings",
  daily:"Daily spending", wallets:"Wallets", categories:"Expenses by category",
  recent:"Recent transactions", trend:"Balance history", heat:"Spending heatmap", largest:"Largest expenses"
}));

export function metrics(data, accounts, bills) {
  const row = el("div","dash-metrics wide");
  const savings = panel("Savings rate","flow");
  const income = data.income_centavos;
  savings.append(el("strong","",income ? Math.round(100*(income-data.expense_centavos)/income)+"%" : "—"),
    el("small","muted",income?"Income retained":"No income"),
    el("small","muted","Prior spend · "+amount(data.previous.expense_centavos)));
  row.append(funds(accounts, bills),flow(data),savings);
  return row;
}

export async function refreshCharts(state) {
  const target = state.charts;
  const revision = state.chartRevision = (state.chartRevision || 0)+1;
  target.replaceChildren();
  const controls = periodBar(state,()=>reorder("Customize overview",labels,"layout",()=>refreshCharts(state)));
  target.append(controls,el("div","skel"));
  try {
    const [data,accounts,bills] = await Promise.all([report(state),state.walletReady,state.payReady]);
    if (revision!==state.chartRevision || !target.isConnected) return;
    const retry=()=>button("Retry loading this card",()=>state.refresh(),"home-panel");
    const build = {
      metrics:()=>accounts?metrics(data,accounts,bills):retry(), story:()=>story(state,data),
      bills:()=>bills?upcoming(state,bills):retry(), daily:()=>daily(state,data,showPeriod),
      wallets:()=>accounts?wallets(state,accounts):retry(), categories:()=>categories(state,data,showPeriod),
      recent:()=>topRows(state,data), trend:()=>historyChart(state,data), heat:()=>heatmap(state,data),
      largest:()=>topRows(state,data,true)
    };
    target.replaceChildren(controls,dates(data));
    let single;
    for (const id of ordered([...labels.keys()],prefs.layout)) {
      if (prefs.hidden.includes(id)) continue;
      const card = build[id]();
      if (card.classList.contains("wide")) {
        single?.classList.add("wide");
        single=null;
      } else single=single?null:card;
      target.append(card);
    }
    single?.classList.add("wide");
  } catch(error) {
    if(revision===state.chartRevision) target.replaceChildren(controls,button("Retry overview",()=>state.refresh()));
    console.error(error);
  }
}

export function saved(state, items, view) {
  const modal = state.composer.closest("dialog[open]");
  if (modal) modal.close();
  const ids = items.map(item => item.id);
  const first = items[0];
  const outside = items.find(item => item.occurred_on.slice(0, 7) !== state.month);
  const month = outside?.occurred_on.slice(0, 7);
  const label = items.length === 1 ? money(first) + " · " + state.categories.get(first.category).label
    : items.length + " transactions";
  toast("Added " + label + (month ? " · Saved to " + monthLabel(month) : ""), {
    View: month ? () => view(month) : undefined,
    Undo: async () => {
      const results = await Promise.allSettled(ids.map(id => api("transactions/" + id, "DELETE")));
      state.refresh();
      if (results.some(result => result.status === "rejected")) toast("Couldn’t undo all entries.", {variant: "bad"});
    },
  });
  state.refresh(ids);
}
