import {amountToggle, prefs} from "../preferences.js";
import {panel} from "./dashboard.js";
import {icon} from "../icons.js";
import {api} from "../api.js";
import {amount, pesos, today} from "../format.js";
import {action, field, input, currency, choice, dialog} from "../wallet-forms.js";
import {walletName, picker, projectedBalance} from "../wallet-data.js";
import {el} from "../transaction-ui.js";
import {openModal} from "../modal.js";
import {toast} from "../toast.js";

const cycles = {once: "One time", monthly: "Monthly", weekly: "Weekly"};
const held = p => p.allocations.reduce((total, a) => total + a.amount, 0);
const portion = (p, id) => p.allocations.find(a => a.wallet_id === id)?.amount ?? 0;
const active = p => !p.cancelled && p.remaining > 0;
const liquid = state => state.wallets.filter(w => !w.archived && w.classification === "liquid");
const dueDate = day => new Date(day + "T00:00Z").toLocaleDateString("en-PH",
  {timeZone: "UTC", month: "short", day: "numeric", year: "numeric"});
const path = p => "payables/" + p.id;
const write = (p, operation, data = {}) => api(path(p) + "/" + operation, "POST", {version: p.version, ...data});

function urgency(p) {
  if (!active(p)) return "";
  if (p.days < 0) return "Overdue by " + -p.days + (p.days === -1 ? " day" : " days");
  if (p.days === 0) return "Due today";
  if (p.days === 1) return "Due tomorrow";
  return p.days <= 7 ? "Due in " + p.days + " days" : "";
}

function repeatFields(form, p, date) {
  const cycle = choice(form, "Repeat", cycles, p.frequency ?? "once");
  const limit = choice(form, "Ends", {never: "No end date", date: "End on a date"}, p.end_on ? "date" : "never");
  const end = input(form, "End date", p.end_on ?? "", "date");
  end.removeAttribute("max");
  const hint = el("small", "wide muted", "Includes payments due on the end date. Each repeat uses the same amount.");
  form.append(hint);
  function update() {
    limit.parentElement.hidden = limit.disabled = cycle.value === "once";
    end.parentElement.hidden = end.disabled = limit.disabled || limit.value === "never";
    end.min = date?.value ?? p.due;
    hint.hidden = end.disabled;
  }
  cycle.onchange = limit.onchange = update;
  date?.addEventListener("input", update);
  update();
  return () => ({frequency: cycle.value, end_on: end.disabled ? null : end.value});
}

function editSchedule(state, p) {
  const form = el("form", "wallet-form");
  form.append(el("strong", "wide", p.name + " · Due " + dueDate(p.due)),
    el("small", "wide muted", "Choose One time to stop future repeats and keep this payable."));
  const schedule = repeatFields(form, p);
  dialog(state, form, "Repeat schedule", "Save schedule", async () => {
    await api(path(p), "PATCH", {version: p.version, ...schedule()});
    toast("Schedule updated");
  });
}

function terms(state, p = {}, done) {
  const form = el("form", "wallet-form");
  const name = input(form, "Payable name", p.name ?? "", "text", true);
  name.maxLength = 80;
  const payee = input(form, "Payee or creditor", p.payee ?? "");
  payee.maxLength = 100;
  payee.required = false;
  const kind = choice(form, "Type", {bill:"Bill", loan:"Loan principal"}, p.kind ?? "bill");
  const value = currency(form, "Amount due", p.amount_centavos ?? p.amount);
  const date = input(form, "Due date", p.due ?? today(), "date");
  date.removeAttribute("max");
  const categories = Object.fromEntries([...state.categories].filter(([, c]) => c.kind !== "income")
    .map(([key, c]) => [key, c.emoji + " " + c.label]));
  const category = choice(form, "Category", categories, p.category ?? "bills");
  const schedule = repeatFields(form, p, date);
  const notes = input(form, "Notes", p.notes ?? "", "text", true);
  notes.required = false;
  notes.maxLength = 500;
  const hint = el("small", "wide muted");
  form.append(hint);
  kind.onchange = () => {
    hint.textContent = kind.value === "loan" ?
      "Enter principal only. Interest and fees are spending in the selected category." :
      "Only payments count as spending. You can reserve funds after saving.";
  };
  kind.onchange();
  dialog(state, form, p.id ? "Edit payable" : "New payable", "Save payable", async () => {
    const data = {name: name.value.trim(), payee: payee.value.trim(), kind: kind.value, amount_centavos: value(),
      due: date.value, category: category.value, ...schedule(), notes: notes.value.trim()};
    if (p.id) await api(path(p), "PATCH", {...data, version: p.version});
    else await api("payables", "POST", data);
    state.payTab = "Open";
    done?.();
    toast("Payable saved");
  });
}

function walletForm(state, p, draft, done) {
  const paying = draft.action === "pay";
  const wallets = liquid(state);
  if (!wallets.length) {
    toast("Add a liquid wallet in Wallets first.", {variant: "bad"});
    return;
  }
  const form = el("form", "wallet-form");
  form.append(el("strong", "wide", p.name + " · " + dueDate(p.due)),
    el("span", "wide", amount(p.remaining) + " outstanding · " + amount(held(p)) + " set aside"));
  const first = draft.wallet_id ?? p.allocations[0]?.wallet_id ?? wallets.find(w => w.default)?.id ?? wallets[0].id;
  const wallet = field(form, paying ? "Pay from" : "Reserve from", picker(wallets, first, ""), true);
  wallet.required = true;
  const hint = el("small", "wide muted");
  form.append(hint);
  const value = currency(form, paying ? (p.kind === "loan" ? "Principal" : "Payment") : "New reserved total", null);
  const box = form.querySelector("input");
  box.setAttribute("aria-label", paying ? "Amount to pay" : "New reserved total");
  let charges = () => 0;
  let date;
  if (paying) {
    date = input(form, "Payment date", today(), "date");
    if (p.kind === "loan") charges = currency(form, "Interest and fees", 0, true);
    form.append(el("small", "wide muted", "Record money already paid. No bank transfer will be sent."));
  } else {
    form.append(el("small", "wide muted", "This replaces the amount held in this wallet. Enter zero to release it. Repeat for another wallet to split funding."));
  }
  function preset(initial) {
    const w = wallets.find(w => w.id === Number(wallet.value));
    const reserved = portion(p, w.id);
    const max = Math.min(p.remaining - held(p) + reserved, w.available + reserved);
    hint.textContent = amount(w.available) + " available · " + amount(reserved) + " reserved here" +
      (paying ? "" : " · Limit " + amount(max));
    let suggested = paying ? reserved || p.remaining : max;
    if (initial && draft.amount) suggested = draft.amount + (paying ? 0 : reserved);
    box.value = pesos(suggested);
    box.dispatchEvent(new Event("input", {bubbles:true}));
  }
  wallet.onchange = () => preset(false);
  preset(true);
  dialog(state, form, paying ? "Record payment" : "Allocate funds", paying ? "Record payment" : "Save allocation", async () => {
    const w = wallets.find(w => w.id === Number(wallet.value));
    const data = {wallet_id: w.id, amount_centavos: value()};
    if (paying) {
      data.date = date.value;
      data.charges = charges() ?? 0;
      const debit = data.amount_centavos + data.charges;
      const protectedFunds = w.maintaining_centavos + w.allocated - Math.min(portion(p, w.id), data.amount_centavos);
      if (w.current - debit < protectedFunds) {
        if (!confirm("This payment leaves " + amount(w.current - debit) + " in " + w.name +
          ", below the protected balance of " + amount(protectedFunds) + ". Continue anyway?")) return false;
        data.confirm = true;
      }
    }
    await write(p, draft.action, data);
    done?.();
    toast(paying ? "Payment recorded" : "Allocation updated");
  });
}

export async function reviewPayable(state, draft, done) {
  if (draft.action === "create") return terms(state, draft, done);
  const data = await api("payables/refresh", "POST");
  const p = data.items.find(item => item.id === draft.id && active(item));
  if (!p) throw Error("Choose an open payable.");
  walletForm(state, p, draft, done);
}

function displayAmount(cents) {
  return prefs.payableAmountsHidden ? "••••" : amount(cents);
}

function history(state, p) {
  const body = el("div", "payment-history");
  for (const x of p.payments) {
    const line = el("div", "payment-item");
    line.append(el("strong", "", displayAmount(x.amount) + (p.kind === "loan" ? " principal" : "")),
      el("small", "muted", dueDate(x.date) + " · " + walletName(state, x.wallet_id)));
    if (x.charges) line.append(el("small", "", "Interest and fees " + displayAmount(x.charges)));
    if (x.reversed) line.append(el("small", "muted", "Reversed"));
    else if (!p.cancelled) {
      const undo = action("Reverse", async () => {
        if (!confirm("Reverse this payment and restore the wallet balance? You can allocate the funds again afterward.")) return;
        undo.disabled = true;
        try {
          await write(p, "reverse", {payment_id:x.id});
          modal.close();
          state.payTab = "Open";
          state.refresh();
        } catch (err) {
          undo.disabled = false;
          toast(err.message, {variant:"bad"});
        }
      });
      line.append(undo);
    }
    body.append(line);
  }
  const modal = openModal(p.name + " · Payment history", body);
}

function compactAction(label, symbol, run, cls = "") {
  const button = action("", run, cls);
  button.title = label;
  button.setAttribute("aria-label", label);
  button.append(el("span", "", label), symbol ? icon(symbol, 18) : el("span", "", "Pay"));
  return button;
}

function card(state, p) {
  const panel = el("article", "obligation");
  panel.id = "payable-" + p.id;
  const head = el("div", "wallet-line");
  const status = p.cancelled ? "Cancelled" : !p.remaining ? "Paid" :
    p.remaining < p.amount_centavos ? "Partially paid" : "Unpaid";
  head.append(el("strong", "", p.name), el("span", "pill", status));
  panel.append(head, el("small", "muted", [p.payee, state.categories.get(p.category).label,
    p.kind === "loan" ? "Loan" : "Bill", p.frequency !== "once" ? cycles[p.frequency] + (p.end_on ? " through " + dueDate(p.end_on) : " · No end date") : ""].filter(Boolean).join(" · ")));
  const alert = urgency(p);
  panel.append(el("span", alert ? (p.days <= 1 ? "bad" : "due-soon") : "",
    dueDate(p.due) + (alert ? " · " + alert : "")));
  if (p.notes) panel.append(el("small", "muted", p.notes));
  if (active(p)) {
    const reserved = held(p);
    const label = !reserved ? "Unfunded" : reserved === p.remaining ? "Fully funded" : "Partially funded";
    panel.append(el("b", "wallet-amount", displayAmount(p.remaining) + " due"),
      el("small", "", label + " · " + displayAmount(reserved) + " set aside"));
    const meter = el("progress");
    meter.max = 1;
    meter.value = reserved / p.remaining;
    meter.setAttribute("aria-label", "Funding");
    panel.append(meter);
    panel.append(el("small", "muted", displayAmount(p.remaining - reserved) + " left to allocate"));
    for (const a of p.allocations) {
      panel.append(el("small", "", walletName(state, a.wallet_id) + " · " + displayAmount(a.amount)));
    }
  }
  panel.append(el("small", "muted", displayAmount(p.amount_centavos - p.remaining) + " paid of " + displayAmount(p.amount_centavos)));
  const tools = el("div", "pay-actions");
  if (active(p)) {
    tools.append(action("Allocate", () => walletForm(state, p, {action:"allocate"})),
      compactAction("Record payment", null, () => walletForm(state, p, {action:"pay"}), "pri"));
    if (!p.has_next) {
      if (p.allocations.length || p.payments.length) tools.append(compactAction("Schedule", "calendar", () => editSchedule(state, p), "schedule"));
      else tools.append(action("Edit", () => terms(state, p)));
    }
    tools.append(action("Cancel", async () => {
      if (!confirm("Cancel this payable and release its funds? Recorded payments remain in history." +
          (p.frequency !== "once" ? " This also stops future repeats." : ""))) return;
      try {
        await write(p, "cancel");
        state.refresh();
      } catch (err) { toast(err.message, {variant:"bad"}); }
    }));
  }
  if (p.payments.length) tools.append(compactAction("History", "list", () => history(state, p), "history-action"));
  panel.append(tools);
  return panel;
}

function render(state, root, items) {
  const bar = el("div", "wallet-line wallet-header");
  bar.append(el("h2", "", "Liabilities & payables"), amountToggle("payable", root, () => render(state, root, items)),
    action("New payable", () => terms(state), "pri"));
  root.replaceChildren(bar);
  const open = items.filter(active);
  const total = open.reduce((v, p) => v + p.remaining, 0);
  const reserved = open.reduce((v, p) => v + held(p), 0);
  const strip = el("div", "pay-summary");
  for (const [key, value] of [["Outstanding", total], ["Set aside", reserved], ["To allocate", total - reserved]]) {
    const cell = el("div");
    cell.append(el("small", "muted", key), el("b", "", displayAmount(value)));
    strip.append(cell);
  }
  const tabs = el("div", "seg");
  const grid = el("div", "pay-grid");
  if (state.payAccounts) {
    const projected = projectedBalance(state.payAccounts, items);
    const cell = el("div");
    cell.append(el("small", "muted", "After open payables"),
      el("b", projected < 0 ? "bad" : "", displayAmount(projected)));
    strip.append(cell);
  }
  root.append(strip, tabs, grid);
  state.payTab ??= "Open";
  for (const [key, rows] of [["Open", open], ["Paid", items.filter(p => !p.cancelled && !p.remaining)],
    ["Cancelled", items.filter(p => p.cancelled)]]) {
    const button = action(key + " (" + rows.length + ")", () => {
      state.payTab = key;
      render(state, root, items);
    }, state.payTab === key ? "on" : "");
    button.setAttribute("aria-pressed", String(key === state.payTab));
    tabs.append(button);
    if (state.payTab === key) {
      for (const p of rows) grid.append(card(state, p));
      if (!rows.length) grid.append(el("p", "muted", "No " + key.toLowerCase() + " payables."));
    }
  }
  root.append(el("small", "muted", "Try “Allocate 2000 from BDO for Electricity” in Add a transaction."));
}

export function upcoming(state, items) {
  const box = panel("Payment warnings", "upcoming", "View payables", "payables");
  const open = items.filter(active).sort((a,b) => a.due.localeCompare(b.due));
  const alerts = open.filter(p => p.days <= 7 || p.remaining > held(p));
  if (!alerts.length) box.append(el("small", "muted", "No payments due within 7 days or short of funds."));
  for (const p of alerts) {
    const row = el("a", "wallet-preview");
    row.href = "#/payables";
    row.onclick = () => { state.focusPayable = p.id; };
    const date = el("span", "due-stamp");
    date.append(el("small", "", new Date(p.due).toLocaleDateString("en-PH", {month:"short", timeZone:"UTC"})),
      el("b", "", p.due.slice(-2)));
    const details = el("span");
    const need = p.remaining - held(p);
    const note = need ? amount(need) + " still needed" : "Fully set aside";
    details.append(el("b", "", p.name), el("small", p.days < 0 ? "bad" : "", [urgency(p) || "Due "+dueDate(p.due), note].filter(Boolean).join(" · ")));
    row.append(date, details, el("b", "", amount(p.remaining)));
    box.append(row);
  }
  if (open.length) {
    const reserved = open.reduce((s,p) => s + held(p), 0);
    const due = open.reduce((s,p) => s + p.remaining, 0);
    const progress = el("progress");
    progress.max = 1;
    progress.value = reserved / due;
    progress.setAttribute("aria-label", "Share set aside for all open payables");
    box.append(progress, el("small", "", amount(reserved) + " set aside of " + amount(due) + " outstanding"));
  }
  return box;
}

export async function refreshPayables(state) {
  const revision = state.payRevision = (state.payRevision ?? 0) + 1;
  const root = document.querySelector("#payables");
  try {
    const [data, accounts] = await Promise.all([api("payables/refresh", "POST"), state.walletReady]);
    if (state.payRevision !== revision) return;
    const items = data.items;
    const reminders = items.filter(p => active(p) && (p.days <= 7 || p.remaining > held(p)));
    for (const link of document.querySelectorAll('a[href="#/payables"][data-tab]')) {
      link.classList.toggle("due-alert", Boolean(reminders.length));
    }
    if (root?.isConnected) {
      state.payAccounts = accounts;
      const selected = items.find(p => p.id === state.focusPayable);
      if (selected) state.payTab = selected.cancelled ? "Cancelled" : selected.remaining ? "Open" : "Paid";
      render(state, root, items);
      if (selected) {
        document.getElementById("payable-" + selected.id)?.scrollIntoView({block:"center"});
        if (state.showPaymentHistory && selected.payments.length) history(state, selected);
      }
      state.focusPayable = null;
      state.showPaymentHistory = false;
    }
    return items;
  } catch (error) {
    if (root?.isConnected) root.replaceChildren(el("p", "bad", error.message), action("Retry", () => state.refresh()));
    return null;
  }
}

export function payables(state) {
  state.payTab = "Open";
  const root = el("div", "wallet-panel");
  root.id = "payables";
  return root;
}
