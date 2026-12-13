import {api} from "./api.js";
import {amount, centavos, pesos, signed, today} from "./format.js";
import {openModal} from "./modal.js";
import {toast} from "./toast.js";
import {enqueue} from "./queue.js";
import {confirmBalances, picker} from "./wallet-data.js";
import {el} from "./transaction-ui.js";

export const kinds = {cash: "Physical cash", bank: "Bank", "e-wallet": "E-wallet", transit: "Transit card",
  shopping: "Shopping wallet", savings: "Savings account", prepaid: "Prepaid card", other: "Other"};
export const groups = {liquid: "Liquid cash", restricted: "Restricted", savings: "Savings"};

export function action(title, run, cls = "") {
  const button = el("button", cls, title);
  button.type = "button";
  button.addEventListener("click", run);
  return button;
}

function field(form, title, node, wide = false) {
  const label = el("label", "field" + (wide ? " wide" : ""), title);
  label.append(node);
  form.append(label);
  return node;
}

function input(form, label, value, type = "text", wide = false) {
  const node = el("input");
  node.type = type;
  node.required = true;
  node.value = value;
  if (type === "date") node.max = today();
  return field(form, label, node, wide);
}

function currency(form, label, value, optional = false) {
  const node = input(form, label + " (₱)", value == null ? "" : pesos(value));
  node.inputMode = "decimal";
  node.placeholder = "0.00";
  node.required = !optional;
  node.pattern = "[0-9]{1,8}([.][0-9]{1,2})?";
  return () => {
    if (!node.value && optional) return null;
    const cents = centavos(node.value);
    if (!cents && !/^0+(\.0{1,2})?$/.test(node.value)) throw Error("Check " + label.toLowerCase() + ".");
    return cents;
  };
}

function choice(form, label, options, value) {
  const select = el("select");
  for (const [key, title] of Object.entries(options)) select.add(new Option(title, key));
  select.value = value;
  return field(form, label, select);
}

function checkbox(form, title, checked) {
  const node = el("input");
  node.type = "checkbox";
  node.checked = checked;
  const label = el("label", "wide wallet-check");
  label.append(node, title);
  form.append(label);
  return node;
}

function dialog(state, form, title, submit, run, extra) {
  const alert = el("p", "bad wide");
  alert.setAttribute("role", "alert");
  const buttons = el("div", "actions wide");
  if (extra) buttons.append(extra);
  const save = el("button", "pri", submit);
  buttons.append(save);
  form.append(alert, buttons);
  const modal = openModal(title, form);
  async function perform(operation) {
    if (form.inert) return;
    form.inert = true;
    try {
      if (await operation() === false) return;
      if (modal.contains(form)) modal.close();
      state.refresh();
    } catch (error) {
      alert.textContent = error.message;
    } finally {
      form.inert = false;
    }
  }
  form.addEventListener("submit", event => {
    event.preventDefault();
    perform(run);
  });
  return perform;
}

export function walletForm(state, w = {}) {
  const form = el("form", "wallet-form");
  const name = input(form, "Wallet name", w.name ?? "", "text", true);
  name.maxLength = 80;
  const kind = choice(form, "Account type", kinds, w.kind ?? "cash");
  const group = choice(form, "Count as", groups, w.classification ?? "liquid");
  const tip = el("small", "muted wide");
  form.append(tip);
  const opening = currency(form, "Opening balance", w.opening_centavos ?? 0);
  const date = input(form, "Opening date", w.opening_date ?? today(), "date");
  form.append(el("small", "muted wide", "Earlier entries stay in history. Entries from this date affect the balance unless marked as already counted."));
  const reserve = currency(form, "Maintaining", w.maintaining_centavos ?? 0);
  const threshold = currency(form, "Low alert", w.low_balance_centavos, true);
  form.append(el("small", "muted wide", "Leave Low alert blank to turn it off."));
  const icon = input(form, "Icon or emoji", w.icon ?? "💵");
  icon.maxLength = 10;
  const color = choice(form, "Color", {salary: "Green", food: "Orange", transportation: "Blue",
    health: "Teal", shopping: "Rose", education: "Plum", general: "Neutral", bills: "Gold"}, w.color ?? "salary");
  const aliases = input(form, "Aliases, separated by commas", w.aliases?.join(", ") ?? "", "text", true);
  aliases.required = false;
  aliases.placeholder = "e.g. gc, g-cash";
  const primary = checkbox(form, "Use by default for new entries", w.default ?? false);
  function explain() {
    tip.textContent = group.value === "liquid" ? "Available cash excludes the maintaining balance." :
      "Included in total funds and excluded from available cash.";
    primary.parentElement.hidden = group.value !== "liquid";
    primary.disabled = Boolean(w.default);
  }
  kind.onchange = () => {
    group.value = ["transit", "shopping", "prepaid"].includes(kind.value) ? "restricted" :
      kind.value === "savings" ? "savings" : "liquid";
    if (!w.id) icon.value = {cash:"💵", bank:"🏦", transit:"🚆", savings:"🌱", shopping:"🛍️", "e-wallet":"📱"}[kind.value] ?? "💳";
    explain();
  };
  group.onchange = explain;
  explain();
  const archive = w.id && action("Archive", () => {
    if (confirm("Archive " + w.name + "? Its balance leaves totals. History stays intact.")) {
      perform(() => api("wallets/" + w.id, "PATCH", {archived: true}));
    }
  }, "bad");
  const perform = dialog(state, form, w.id ? "Edit wallet" : "New wallet", "Save wallet", () =>
    api(w.id ? "wallets/" + w.id : "wallets", w.id ? "PATCH" : "POST", {
      name: name.value, kind: kind.value, classification: group.value, opening_date: date.value,
      opening_centavos: opening(), maintaining_centavos: reserve(), low_balance_centavos: threshold(),
      icon: icon.value, color: color.value, aliases: aliases.value.split(",").map(a => a.trim()).filter(Boolean),
      default: group.value === "liquid" && primary.checked,
    }), archive);
}

function removeMovement(state, id) {
  return async () => {
    await api("movements/" + id, "DELETE");
    toast("Entry removed", {Undo: async () => {
      await api("movements/" + id + "/restore", "POST");
      state.refresh();
    }});
  };
}

export function transferForm(state, move = {}, onSaved) {
  const form = el("form", "wallet-form");
  const source = field(form, "From", picker(state.wallets, move.source_id, "Choose wallet"));
  const target = field(form, "To", picker(state.wallets, move.target_id, "Choose wallet"));
  source.required = target.required = true;
  const value = currency(form, "Amount", move.amount_centavos || null);
  const fee = currency(form, "Transfer fee", move.fee_centavos, true);
  const day = input(form, "Date", move.occurred_on ?? today(), "date");
  const description = input(form, "Description", move.description ?? "Transfer");
  description.maxLength = 200;
  form.append(el("p", "muted wide", "Only the fee counts as spending. It comes from the source wallet."));
  const remove = move.id && action("Delete", () => {
    if (confirmBalances(state, [], move)) perform(removeMovement(state, move.id));
  }, "bad");
  const perform = dialog(state, form, move.id ? "Edit transfer" : "Transfer", move.id ? "Save changes" : "Transfer funds", async () => {
    const data = {source_id: Number(source.value), target_id: Number(target.value), amount_centavos: value(),
      fee_centavos: fee() ?? 0, occurred_on: day.value, description: description.value.trim()};
    if (!data.amount_centavos || source.value === target.value || !data.description) throw Error("Choose different wallets, a positive amount and a description.");
    if (state.wallets.some(w => [data.source_id, data.target_id].includes(w.id) && w.opening_date > day.value)) throw Error("Check the opening dates of both wallets.");
    if (!confirmBalances(state, [data], move.id ? move : null)) return false;
    if (move.id) await api("movements/" + move.id, "PATCH", data);
    else {
      const key = crypto.randomUUID();
      const result = navigator.onLine ? await api("movements", "POST", data, key) : null;
      if (!result) {
        await enqueue([data], key, true);
        toast("Transfer queued on this device.");
      } else {
        toast("Transfer saved", {Undo: async () => {
          await api("movements/" + result.items[0].id, "DELETE");
          state.refresh();
        }});
      }
    }
    onSaved?.();
  }, remove);
}

export function reconcile(state, w) {
  const form = el("form", "wallet-form");
  form.append(el("p", "wide", w.name + " · Recorded " + amount(w.current)));
  const value = currency(form, "Actual balance", null);
  const reason = input(form, "Reason", "");
  reason.maxLength = 200;
  const difference = el("p", "muted wide", "Corrections do not change income or expenses.");
  form.append(difference);
  form.oninput = () => {
    try { difference.textContent = "Adjustment " + signed(value() - w.current); }
    catch { difference.textContent = "Enter your actual balance."; }
  };
  dialog(state, form, "Reconcile balance", "Record adjustment", () => api("movements", "POST", {
    source_id: w.id, occurred_on: today(), actual_centavos: value(), recorded_centavos: w.current,
    description: reason.value,
  }));
}

export function adjustment(state, move) {
  const form = el("form", "wallet-form");
  form.append(el("p", "wide", move.description + " · " + signed(move.amount_centavos)),
    el("p", "wide muted", "Remove this correction to reverse its effect on the wallet."));
  dialog(state, form, "Balance adjustment", "Remove adjustment", removeMovement(state, move.id));
}

export function quickEntry(state, w, type) {
  const form = el("form", "wallet-form");
  const value = currency(form, "Amount", null);
  const day = input(form, "Date", today(), "date");
  const options = {};
  for (const [key, category] of state.categories) {
    if ([type, "both"].includes(category.kind)) options[key] = category.emoji + " " + category.label;
  }
  const category = choice(form, "Category", options, "general");
  const wallet = field(form, "Wallet", picker(state.wallets, w.id));
  const note = input(form, "Description", "", "text", true);
  note.maxLength = 200;
  dialog(state, form, type === "income" ? "Add income" : "Add expense", "Save transaction", async () => {
    const item = {amount_centavos: value(), type, category: category.value, description: note.value.trim(),
      wallet_id: Number(wallet.value) || null, occurred_on: day.value};
    if (!item.amount_centavos || !item.description) throw Error("Enter a positive amount and description.");
    if (!confirmBalances(state, [item])) return false;
    const key = crypto.randomUUID();
    const result = navigator.onLine ? await api("transactions", "POST", {items: [item]}, key) : null;
    if (!result) await enqueue([item], key);
    toast(result ? "Transaction added" : "Saved on this device.");
  });
}

export async function assignHistory(state) {
  try {
    const data = await api("transactions?month=all&wallet=unassigned&limit=200");
    const form = el("form", "wallet-form");
    const wallet = field(form, "Assign to", picker(state.wallets, null, "Choose wallet"), true);
    wallet.required = true;
    const included = checkbox(form, "Already counted in opening balance", true);
    const all = checkbox(form, "Select all shown (" + data.items.length + " of " + data.total + ")", false);
    const list = el("div", "assignment-list wide");
    const choices = data.items.map(item => {
      const check = checkbox(list, item.occurred_on + " · " + item.description + " · " + amount(item.amount_centavos), false);
      check.value = item.id;
      return check;
    });
    all.onchange = () => choices.forEach(box => { box.checked = all.checked; });
    form.append(list);
    dialog(state, form, "Unassigned history", "Assign selected", () => {
      const ids = choices.filter(box => box.checked).map(box => Number(box.value));
      if (!ids.length) throw Error("Select at least one transaction.");
      const items = data.items.filter(item => ids.includes(item.id)).map(item => ({...item, wallet_id: Number(wallet.value)}));
      if (!included.checked && !confirmBalances(state, items)) return false;
      return api("wallets/assign", "POST", {wallet_id: Number(wallet.value), ids, included_in_opening: included.checked});
    });
  } catch (error) { toast(error.message, {variant: "bad"}); }
}
