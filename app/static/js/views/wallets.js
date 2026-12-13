import {api} from "../api.js";
import {el} from "../transaction-ui.js";
import {action, walletForm, assignHistory, transferForm, quickEntry, reconcile, groups, kinds} from "../wallet-forms.js";
import {amount, percent, signed, monthLabel} from "../format.js";
import {toast} from "../toast.js";
import {icon} from "../icons.js";

function show(state, cents) {
  return state.masked ? "••••" : amount(cents);
}

function history(state, w) {
  state.filterWallet = String(w.id);
  location.hash = "#/transactions";
}

function tile(state, w, compact) {
  const card = el("article", "wallet-tile");
  card.style.setProperty("--tone", "var(--c-" + w.color + ")");
  const head = el("div", "wallet-line");
  head.append(el("span", "wallet-icon", w.icon), el("strong", "", w.name));
  if (w.default) head.append(el("small", "wallet-tag", "Default"));
  const subtitle = el("small", "muted", kinds[w.kind] + " · " + groups[w.classification]);
  card.append(head, subtitle, el("b", "wallet-amount", show(state, w.current)));
  const status = w.current < 0 ? "Negative balance" : w.current < w.maintaining_centavos ? "Below maintaining" :
    w.low_balance_centavos !== null && w.current <= w.low_balance_centavos ? "Low balance" : "";
  if (status) card.append(el("small", "bad", status));
  if (w.classification === "liquid") card.append(el("small", "muted", show(state, w.available) + " available"));
  else card.append(el("small", "muted", "Excluded from available cash"));
  if (!compact && w.maintaining_centavos) card.append(el("small", "muted", "Maintaining " + show(state, w.maintaining_centavos)));
  const actions = el("div", "wallet-tools");
  actions.append(action("Income", () => quickEntry(state, w, "income")),
    action("Expense", () => quickEntry(state, w, "expense")));
  if (state.wallets.filter(row => !row.archived).length > 1) {
    actions.append(action("Transfer", () => transferForm(state, {source_id: w.id})));
  }
  card.append(actions);
  if (!compact) {
    const more = el("div", "wallet-tools");
    more.append(action("History", () => history(state, w)), action("Reconcile", () => reconcile(state, w)),
      action("Edit", () => walletForm(state, w)));
    card.append(more);
  }
  return card;
}

function totals(state, data) {
  const strip = el("div", "wallet-totals");
  for (const [key, label] of [["available","Available cash"], ["total","Total funds"], ["reserved","Reserved"],
    ["savings","Savings"], ["restricted","Restricted"]]) {
    const cell = el("div");
    cell.append(el("small", "muted", label), el("b", "", show(state, data.totals[key])));
    strip.append(cell);
  }
  return strip;
}

function insights(state, data) {
  const section = el("section", "wallet-panel");
  section.append(el("h2", "", "Wallet insights"), totals(state, data),
    el("p", "muted", "Current balances · Payments in " + monthLabel(state.month) + " compared with the previous month"));
  const sum = data.items.reduce((v, w) => v + (w.archived ? 0 : Math.max(0, w.current)), 0);
  for (const w of data.items) {
    if (w.archived && !w.spent && !w.previous) continue;
    const line = el("div", "wallet-insight");
    const part = sum && !w.archived ? percent(Math.max(0, w.current), sum) : "0%";
    const meter = el("div", "wallet-meter");
    meter.style.setProperty("--share", state.masked ? "0%" : part);
    meter.style.setProperty("--tone", "var(--c-" + w.color + ")");
    line.append(el("strong", "", w.icon + " " + w.name), meter,
      el("small", "", w.archived ? "Archived" : state.masked ? "••••" : part + " of funds"),
      el("small", "", w.payments + " payments · " + show(state, w.spent)),
      el("small", "muted", state.masked ? "••••" : signed(w.spent - w.previous) + " vs prior"));
    section.append(line);
  }
  section.append(el("p", "muted", "Transfer fees this month · " + show(state, data.fees)));
  return section;
}

function render(state, root, data) {
  const active = data.items.filter(w => !w.archived);
  const compact = state.route === "#/home";
  root.replaceChildren();
  if (state.route === "#/insights") {
    if (data.items.length) root.append(insights(state, data));
    return;
  }
  const bar = el("div", "wallet-line wallet-header");
  bar.append(el("h2", "", compact ? "Wallets" : "Current balances"));
  const eye = action("", () => {
    state.masked = !state.masked;
    try { localStorage.setItem("ft.masked", String(state.masked)); } catch { /* Session only. */ }
    render(state, root, data);
  });
  eye.append(icon(state.masked ? "eye-off" : "eye"));
  eye.title = state.masked ? "Show balances" : "Hide balances";
  eye.setAttribute("aria-label", eye.title);
  if (active.length) bar.append(eye);
  if (compact && data.items.length) {
    const manage = el("a", "more", "Manage");
    manage.href = "#/wallets";
    bar.append(manage);
  } else bar.append(action("New wallet", () => walletForm(state), "pri"));
  root.append(bar);
  if (active.length) {
    const cards = el("div", compact ? "wallet-rail" : "wallet-grid");
    if (compact) cards.tabIndex = 0;
    for (const w of active) cards.append(tile(state, w, compact));
    root.append(totals(state, data), cards);
  } else root.append(el("p", "muted", "Set up your own wallets to track available cash, savings and restricted funds."));
  if (compact) return;
  if (data.unassigned && active.length) {
    root.append(action("Assign previous transactions (" + data.unassigned + ")", () => assignHistory(state)));
  }
  const archived = data.items.filter(w => w.archived);
  if (archived.length) root.append(el("h3", "", "Archived · excluded from totals"));
  for (const w of archived) {
    const line = el("div", "wallet-line");
    line.append(el("strong", "", w.icon + " " + w.name), el("span", "", show(state, w.current)),
      action("History", () => history(state, w)), action("Restore", async () => {
        try { await api("wallets/" + w.id, "PATCH", {archived: false}); state.refresh(); }
        catch (error) { toast(error.message, {variant: "bad"}); }
      }));
    root.append(line);
  }
}

export async function refreshWallets(state) {
  const revision = state.walletRevision = (state.walletRevision ?? 0) + 1;
  const root = document.querySelector("#wallet-panel");
  try {
    const data = await api("wallets?month=" + state.month);
    if (revision !== state.walletRevision) return;
    state.wallets = data.items;
    try {
      localStorage.setItem("ft.wallets", JSON.stringify(data.items.filter(w => !w.archived)
        .map(({id, name, default: primary, opening_date}) => ({id, name, default: primary, opening_date}))));
    } catch { /* Storage disabled. */ }
    state.history?.updateWallets?.();
    if (root) render(state, root, data);
  } catch (error) {
    if (revision === state.walletRevision && root) root.replaceChildren(
      el("p", "muted", error.message), action("Retry wallets", () => refreshWallets(state)));
  }
}
