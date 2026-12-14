import {icon} from "../icons.js";
import {prefs, persist, ordered, reorder, draggable, amountToggle} from "../preferences.js";
import {entries} from "./report.js";
import {openModal} from "../modal.js";
import {api} from "../api.js";
import {el} from "../transaction-ui.js";
import {action, walletForm, assignHistory, transferForm, quickEntry, reconcile, groups, kinds} from "../wallet-forms.js";
import {amount, percent, signed, monthLabel} from "../format.js";
import {toast} from "../toast.js";


function show(state, cents) {
  return state.masked || prefs.walletAmountsHidden ? "••••" : amount(cents);
}

function history(state, w) {
  if (state.masked) return toast("Show balances first.");
  const body=el("div","wallet-history");
  body.append(el("p","",show(state,w.current)+" balance · "+show(state,w.available)+" available"),
    action("Filter transactions by wallet",()=>{
      state.filterWallet=String(w.id);
      location.hash="#/transactions";
    }));
  openModal(w.icon+" "+w.name+" · History",body);
  entries(state,body,"wallet="+w.id,50,prefs.walletAmountsHidden);
}

function walletMenu(state, w) {
  const menu = el("details", "wallet-menu");
  menu.name = "wallet-actions";
  const trigger = el("summary");
  trigger.setAttribute("aria-label", "More actions for " + w.name);
  trigger.append(icon("more"));
  const choices = el("div", "wallet-choices");
  function option(label, run) {
    choices.append(action(label, () => {
      menu.open = false;
      trigger.focus({preventScroll: true});
      run();
    }));
  }
  option("Edit", () => walletForm(state, w));
  option("Reconcile", () => reconcile(state, w));
  if (state.wallets.some(other => !other.archived && other.id !== w.id)) {
    option("Transfer", () => transferForm(state, {source_id: w.id}));
  }
  menu.append(trigger, choices);
  menu.addEventListener("keydown", event => {
    if (event.key === "Escape" && menu.open) {
      menu.open = false;
      trigger.focus();
    }
  });
  menu.addEventListener("focusout", event => {
    if (event.relatedTarget && !menu.contains(event.relatedTarget)) menu.open = false;
  });
  return menu;
}

document.addEventListener("click", event => {
  const menu = document.querySelector(".wallet-menu[open]");
  if (menu && !menu.contains(event.target)) menu.open = false;
});

function tile(state, w) {
  const card = el("article", "wallet-tile");
  const head = el("div", "wallet-line");
  head.append(el("span", "wallet-icon" + (state.masked ? "" : w.today_net > 0 ? " surplus" : w.today_net < 0 ? " deficit" : ""), w.icon), el("strong", "", w.name));
  if (w.default) head.append(el("small", "wallet-tag", "Default"));
  head.append(walletMenu(state, w));
  const subtitle = el("small", "muted", kinds[w.kind] + " · " + groups[w.classification]);
  card.append(head, subtitle, el("b", "wallet-amount", show(state, w.current)));
  const status = w.current < 0 ? "Negative balance" : w.current < w.maintaining_centavos ? "Below maintaining" :
    w.low_balance_centavos !== null && w.current <= w.low_balance_centavos ? "Low balance" : "";
  if (status) card.append(el("small", "bad", status));
  if (w.classification === "liquid") {
    if (!state.masked && w.current > 0) {
      const meter = el("progress");
      meter.max = 1;
      meter.value = w.available / w.current;
      meter.setAttribute("aria-label", "Spendable share of " + w.name);
      card.append(meter);
    }
    card.append(el("small", "muted", show(state, w.available) + " available"));
  }
  else card.append(el("small", "muted", "Excluded from available cash"));
  if (w.maintaining_centavos) card.append(el("small", "muted", "Maintaining " + show(state, w.maintaining_centavos)));
  if (w.allocated) {
    card.append(el("small", "muted", "For payables " + show(state, w.allocated)));
    if (w.current < w.allocated + w.maintaining_centavos) card.append(el("small", "bad", "Reserved funds shortfall"));
  }
  const actions = el("div", "wallet-tools");
  actions.append(action("Income", () => quickEntry(state, w, "income")),
    action("Expense", () => quickEntry(state, w, "expense")),
    action("History", () => history(state, w)));
  card.append(actions);
  return card;
}

function totals(state, data) {
  const strip = el("div", "wallet-totals");
  for (const [key, label] of [["available","Available to spend"], ["total","All balances"], ["reserved","Reserved"],
    ["savings","Savings"], ["restricted","Restricted"]]) {
    const cell = el("div");
    cell.append(el("small", "muted", label), el("b", "", show(state, data.totals[key])));
    strip.append(cell);
  }
  if (data.allocated) {
    const cell = el("div");
    cell.append(el("small", "muted", "For payables"), el("b", "", show(state, data.allocated)));
    strip.append(cell);
  }
  return strip;
}

function insights(state, data) {
  const section = el("section", "wallet-panel");
  section.append(el("h2", "", "Wallet insights"),
    el("p", "muted", "Current balances · Payments in " + monthLabel(state.month) + " compared with the previous month"));
  const sum = data.items.reduce((v, w) => v + (w.archived ? 0 : Math.max(0, w.current)), 0);
  for (const w of data.items) {
    if (w.archived && !w.spent && !w.previous) continue;
    const line = el("div", "wallet-insight");
    const part = sum && !w.archived ? percent(Math.max(0, w.current), sum) : "0%";
    const meter = el("div", "wallet-meter");
    meter.style.setProperty("--share", state.masked ? "0%" : part);
    line.append(el("strong", "", w.icon + " " + w.name), meter,
      el("small", "", w.archived ? "Archived" : state.masked ? "••••" : part + " of funds"),
      el("small", "", w.payments + " payments · " + show(state, w.spent)),
      el("small", "muted", state.masked || prefs.walletAmountsHidden ? "••••" : signed(w.spent - w.previous) + " vs prior"));
    section.append(line);
  }
  section.append(el("p", "muted", "Transfer fees this month · " + show(state, data.fees)));
  return section;
}

function render(state, root, data) {
  const active = data.items.filter(w => !w.archived);
  root.replaceChildren();
  const bar = el("div", "wallet-line wallet-header");
  bar.append(el("h2", "", "Current balances"),
    amountToggle("wallet", root, () => render(state, root, data)));

  bar.append(action("New wallet", () => walletForm(state), "pri"));
  root.append(bar);
  if (active.length) {
    const cards = el("div", "wallet-grid");
    const labels = new Map(active.map(w=>[w.id,w.icon+" "+w.name]));
    bar.append(action("Reorder",()=>reorder("Reorder wallets",labels,"walletOrder",()=>state.refresh())));
    for (const w of active) {
      const node=tile(state,w);
      draggable(node,w.id,(from,to)=>{
        const ids=[...labels.keys()];
        const index=ids.indexOf(Number(from));
        if(index<0 || Number(from)===to) return;
        const destination = ids.indexOf(to);
        ids.splice(index,1);
        ids.splice(destination,0,Number(from));
        prefs.walletOrder=ids;
        persist();
        state.refresh();
      });
      cards.append(node);
    }
    root.append(totals(state, data), cards);
  } else root.append(el("p", "muted", "Set up your own wallets to track available cash, savings and restricted funds."));
  if (data.unassigned && active.length) {
    root.append(action("Assign previous transactions (" + data.unassigned + ")", () => assignHistory(state)));
  }
  if (data.items.length) root.append(insights(state, data));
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
    const all = new Map(data.items.map(w=>[w.id,w]));
    data.items=ordered([...all.keys()],prefs.walletOrder).map(id=>all.get(id));
    state.wallets = data.items;
    try {
      localStorage.setItem("ft.wallets", JSON.stringify(data.items.filter(w => !w.archived)
        .map(({id, name, default: primary, opening_date}) => ({id, name, default: primary, opening_date}))));
    } catch { /* Storage disabled. */ }
    state.history?.updateWallets?.();
    if (root) render(state, root, data);
    return data;
  } catch (error) {
    if (revision === state.walletRevision && root) root.replaceChildren(
      el("p", "muted", error.message), action("Retry wallets", () => refreshWallets(state)));
  }
}
