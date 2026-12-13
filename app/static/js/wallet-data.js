import {icon} from "./icons.js";
import {amount} from "./format.js";

export function picker(rows, value, empty = "Unassigned") {
  const select = document.createElement("select");
  if (empty) select.add(new Option(empty, ""));
  for (const w of rows) {
    if (!w.archived || w.id === value) select.add(new Option(w.name, w.id));
  }
  select.value = value ?? "";
  return select;
}

export function cachedWallets() {
  try { return JSON.parse(localStorage.getItem("ft.wallets")) ?? []; }
  catch { return []; }
}

export function walletName(state, id) {
  return state.wallets?.find(w => w.id === id)?.name ?? "Unassigned";
}

export function confirmBalances(state, items, original) {
  const warnings = [];
  for (const w of state.wallets ?? []) {
    function delta(item) {
      if (!item || item.included_in_opening || item.occurred_on < w.opening_date) return 0;
      if (item.source_id === w.id) return -item.amount_centavos - item.fee_centavos;
      if (item.target_id === w.id) return item.amount_centavos;
      if (item.wallet_id !== w.id) return 0;
      return item.type === "income" ? item.amount_centavos : -item.amount_centavos;
    }
    const change = items.reduce((sum, item) => sum + delta(item), -delta(original));
    const next = w.current + change;
    if (change < 0 && w.allocated && next < w.maintaining_centavos + w.allocated) {
      warnings.push(w.name + " would use money set aside for payables." +
        (state.masked ? "" : " Remaining balance " + amount(next) + "."));
    } else if (change < 0 && (next < w.maintaining_centavos || next <= w.low_balance_centavos && w.low_balance_centavos !== null)) {
      const reason = next < 0 ? "negative" : next < w.maintaining_centavos ? "below maintaining balance" : "low";
      warnings.push(w.name + " will be " + reason + (state.masked ? "." : " (" + amount(next) + ")."));
    }
  }
  return !warnings.length || confirm(warnings.join("\n") + "\nContinue anyway?");
}

export function privacyButton(state, refresh) {
  const button = document.createElement("button");
  button.type = "button";
  function update() {
    if (state.masked) document.querySelectorAll(".due-alert").forEach(a => a.classList.remove("due-alert"));
    button.replaceChildren(icon(state.masked ? "eye-off" : "eye"));
    button.title = state.masked ? "Show balances" : "Hide balances";
    button.setAttribute("aria-label", button.title);
  }
  button.onclick = () => {
    state.masked = !state.masked;
    try { localStorage.setItem("ft.masked", String(state.masked)); } catch { /* Session only. */ }
    update();
    refresh();
  };
  update();
  return button;
}
