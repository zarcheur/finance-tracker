import {pie} from "../pie.js";
import {api} from "../api.js";
import {el} from "../transaction-ui.js";
import {longDate, money, monthLabel, today} from "../format.js";
import {toast} from "../toast.js";

export function home(state) {
  const root = el("div");
  root.id = "hc";
  const heading = el("div", "today");
  heading.append(el("div", "eyebrow", "Today"), el("h2", "", longDate(today())));
  state.composer.hidden = false;
  state.charts = el("div", "home-charts");
  root.append(heading, state.composer, state.charts);
  return root;
}

export function refreshCharts(state) {
  const target = state.charts;
  const month = state.month;
  const cash = el("section", "home-pie");
  const expenses = el("section", "home-pie");
  target.replaceChildren(cash, expenses);

  async function load(panel, title, period, request, empty) {
    panel.append(el("div", "eyebrow", period), el("h3", "", title));
    const body = el("div", "skel");
    panel.append(body);
    try {
      const rows = await request();
      if (panel.isConnected) body.replaceWith(pie(title, rows, empty));
    } catch {
      const retry = el("button", "", "Retry");
      retry.onclick = () => state.refresh();
      body.replaceWith(el("p", "muted", "Couldn’t load this chart."), retry);
    }
  }

  load(cash, "Available cash", "Right now", async () => {
    const data = await state.walletReady;
    if (!data) throw Error("Wallets unavailable");
    if (state.masked) return null;
    return data.items.filter(w => !w.archived && w.classification === "liquid" && w.available > 0)
      .map(w => ({name: w.name, value: w.available, color: w.color}))
      .sort((a, b) => b.value - a.value);
  }, "No spendable cash in your wallets yet.");

  load(expenses, "Total expenses", monthLabel(month), async () => {
    const summary = await api("summary?month=" + month);
    return summary.by_category.filter(row => row.expense_centavos > 0).map(row => ({
      name: state.categories.get(row.category).label, value: row.expense_centavos, color: row.category,
    }));
  }, "No expenses recorded this month.");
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
