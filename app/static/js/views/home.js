import {upcoming} from "./payables.js";
import {expenseDonut, fundsList} from "../pie.js";
import {api} from "../api.js";
import {el} from "../transaction-ui.js";
import {transactionRow} from "./transactions.js";
import {amount, dayLabel, longDate, money, monthLabel, percent, shiftMonth, today} from "../format.js";
import {toast} from "../toast.js";
import {privacyButton} from "../wallet-data.js";

export function home(state) {
  const root = el("div");
  root.id = "hc";
  const heading = el("div", "today");
  const date = el("div");
  date.append(el("div", "eyebrow", "Today"), el("h2", "", longDate(today())));
  heading.append(date, privacyButton(state, () => refreshCharts(state)));
  state.composer.hidden = false;
  state.charts = el("div", "home-charts");
  root.append(heading, state.composer, state.charts);
  return root;
}

function comparison(summary) {
  const prior = summary.previous.expense_centavos;
  const difference = summary.expense_centavos - prior;
  const month = monthLabel(shiftMonth(summary.month, -1));
  if (!prior) return "No spending in " + month;
  if (!difference) return "Same spending as " + month;
  const change = percent(Math.abs(difference), prior);
  return (change === "0%" ? "<1%" : change) + (difference > 0 ? " more" : " less") +
    " than all of " + month;
}

export function refreshCharts(state) {
  const target = state.charts;
  const month = state.month;
  target.replaceChildren();
  if (state.masked) {
    target.append(el("p", "muted wide", "Balances, spending and recent transactions are hidden."));
    return;
  }

  function panel(title, period, cls = "") {
    const section = el("section", "home-panel " + cls);
    section.append(el("div", "eyebrow", period), el("h3", "", title));
    target.append(section);
    return section;
  }

  async function load(section, render) {
    const body = el("div", "skel");
    section.append(body);
    try {
      const content = await render();
      if (section.isConnected) body.replaceWith(content);
    } catch {
      const retry = el("button", "", "Retry");
      retry.onclick = () => state.refresh();
      body.replaceWith(el("p", "muted", "Couldn’t load these details."), retry);
    }
  }

  load(panel("Total funds", "Right now"), async () => {
    const data = await state.walletReady;
    const rows = data.items.filter(w => !w.archived && w.classification === "liquid" && w.available > 0)
      .map(w => ({name: w.name, value: w.available, icon: w.icon, id: w.id}))
      .sort((a, b) => b.value - a.value);
    const list = fundsList(rows, data.totals.available, row => {
      state.filterWallet = String(row.id);
      location.hash = "#/transactions";
    });
    if (data.allocated) {
      const details = el("details", "funding-details");
      const summary = el("div", "funding-note");
      details.append(el("summary", "", "Available to spend · Breakdown"), summary);
      const liquid = data.totals.total - data.totals.savings - data.totals.restricted;
      for (const [label, value] of [["Liquid balances", liquid], ["Maintaining", data.totals.reserved],
        ["Set aside for payables", data.allocated], ["Available to spend", data.totals.available]]) {
        summary.append(el("span", "", label), el("b", "", amount(value)));
      }
      list.querySelector("small").replaceWith(details);
      if (data.items.some(w => w.allocated && w.current < w.maintaining_centavos + w.allocated)) {
        details.after(el("p", "bad", "Some reserved funds have been spent. Review Wallets."));
      }
    }
    return list;
  });

  load(panel("Total expenses", monthLabel(month)), async () => {
    const summary = await api("summary?month=" + month);
    const rows = summary.by_category.filter(row => row.expense_centavos > 0).map(row => ({
      name: state.categories.get(row.category).label, value: row.expense_centavos, category: row.category,
    }));
    const body = expenseDonut(rows, summary.expense_centavos, row => {
      state.filterCategory = row.category;
      location.hash = "#/transactions";
    });
    if (month !== "0001-01") body.prepend(el("small", "comparison", comparison(summary)));
    return body;
  });

  const reminders = el("div", "wide");
  target.append(reminders);
  state.payReady.then(items => {
    if (!reminders.isConnected) return;
    if (items?.length) reminders.replaceWith(upcoming(state, items));
    else if (!items) reminders.textContent = "Couldn’t check payment reminders.";
    else reminders.remove();
  });

  const recent = panel("Recent transactions", monthLabel(month), "history wide");
  const all = el("a", "more", "View all transactions");
  all.href = "#/transactions";
  recent.append(all);
  load(recent, async () => {
    const [{items}] = await Promise.all([
      api("transactions?month=" + month + "&limit=5&include_moves=1"), state.walletReady,
    ]);
    const list = el("div", "recent-list");
    if (!items.length) list.append(el("p", "muted", "No transactions this month."));
    for (const item of items) {
      const row = transactionRow(state, item, false);
      row.querySelector(".tx-detail small").prepend(dayLabel(item.occurred_on) + " · ");
      list.append(row);
    }
    return list;
  });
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
