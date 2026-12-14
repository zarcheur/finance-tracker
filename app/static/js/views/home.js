import {upcoming} from "./payables.js";
import {categories, daily, flow, panel} from "./dashboard.js";
import {api} from "../api.js";
import {el} from "../transaction-ui.js";
import {transactionRow} from "./transactions.js";
import {amount, dayLabel, money, monthLabel} from "../format.js";
import {toast} from "../toast.js";
import {privacyButton} from "../wallet-data.js";
import {openModal} from "../modal.js";

export function home(state) {
  const root = el("div", "overview");
  const privacy = privacyButton(state, () => state.refresh());
  privacy.id = "overview-privacy";
  document.querySelector(".top").append(privacy);
  state.charts = root;
  return root;
}

function breakdown(data) {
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
  body.append(el("p", "muted", "Each liquid wallet contributes only its positive balance after reserves and payables."));
  openModal("Balance breakdown", body);
}

function funds(data) {
  const hero = panel("Available to spend", "spendable");
  const button = el("button", "", "Balance breakdown →");
  button.onclick = () => breakdown(data);
  hero.append(el("strong", "", amount(data.totals.available)), button);
  if (data.items.some(w => !w.archived && w.allocated && w.current < w.maintaining_centavos + w.allocated)) {
    hero.append(el("b", "", "Reserved funds are short. Review Wallets."));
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

export function refreshCharts(state) {
  const target = state.charts;
  const month = state.month;
  target.replaceChildren();
  if (state.masked) {
    target.append(el("p", "muted wide", "Balances, spending and recent transactions are hidden."));
    return;
  }
  const summary = api("summary?month=" + month);
  const walletData = state.walletReady;
  async function load(parent, build) {
    const slot = el("div", "skel");
    parent.append(slot);
    try {
      const content = await build();
      if (slot.isConnected) slot.replaceWith(content);
    } catch {
      const retry = el("button", "", "Retry");
      retry.onclick = () => state.refresh();
      slot.className = "home-panel";
      slot.append("Couldn’t load these details. ", retry);
    }
  }
  const metrics = el("div", "dash-metrics wide");
  target.append(metrics);
  load(metrics, async () => funds(await walletData));
  load(metrics, async () => flow(await summary));
  if (month !== "0001-01") load(metrics, async () => flow(await summary, true));
  load(target, async () => daily(state, await summary));
  load(target, async () => categories(state, await summary));
  load(target, async () => wallets(state, await walletData));
  load(target, async () => upcoming(state, await state.payReady));
  const recent = panel("Recent transactions", "wide recent history", "View all", "transactions");
  target.append(recent);
  load(recent, async () => {
    const [{items}] = await Promise.all([
      api("transactions?month=" + month + "&limit=5&include_moves=1"), walletData,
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
