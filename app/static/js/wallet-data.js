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
        " Remaining balance " + amount(next) + ".");
    } else if (change < 0 && (next < w.maintaining_centavos || next <= w.low_balance_centavos && w.low_balance_centavos !== null)) {
      const reason = next < 0 ? "negative" : next < w.maintaining_centavos ? "below maintaining balance" : "low";
      warnings.push(w.name + " will be " + reason + " (" + amount(next) + ").");
    }
  }
  return !warnings.length || confirm(warnings.join("\n") + "\nContinue anyway?");
}
// Available funds already exclude allocations. Count only reserves still
// backed by liquid balances after protecting each wallet's maintaining amount.
export function projectedBalance(accounts, items) {
  const due = items.filter(p => !p.cancelled && p.remaining > 0).reduce((sum, p) => sum + p.remaining, 0);
  const covered = accounts.items.reduce((sum, w) => {
    if (w.archived || w.classification !== "liquid") return sum;
    return sum + Math.min(w.allocated, Math.max(0, w.current - w.maintaining_centavos));
  }, 0);
  return accounts.totals.available - Math.max(0, due - covered);
}
