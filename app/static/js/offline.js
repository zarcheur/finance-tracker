import {cachedWallets, enabled as canSave, captureOnly} from "./offline-key.js";
import {centavos, formatPesoInput, today} from "./format.js";
import {enqueue, setupSync} from "./queue.js";

const form = document.querySelector("#quick-form");
const amount = document.querySelector("#quick-amount");
const type = document.querySelector("#quick-type");
const category = document.querySelector("#quick-category");
const date = document.querySelector("#quick-date");
const description = document.querySelector("#quick-description");
const wallet = document.querySelector("#quick-wallet");
const target = document.querySelector("#quick-target");
const fee = document.querySelector("#quick-fee");
formatPesoInput(amount);
formatPesoInput(fee);
let wallets;
function loadWallets() {
  wallets = cachedWallets();
  wallet.replaceChildren();
  target.replaceChildren();
  wallet.add(new Option("Unassigned", ""));
  target.add(new Option("Choose wallet", ""));
  for (const w of wallets) {
    wallet.add(new Option(w.name, w.id, w.default, w.default));
    target.add(new Option(w.name, w.id));
  }
  type.querySelector("option[value=transfer]").disabled = wallets.length < 2;
  filter();
}
const feedback = document.querySelector("#quick-feedback");
const button = form.querySelector("button");

let wasLocked = false;
function connection() {
  const locked = captureOnly();
  const enabled = locked || canSave();
  if (locked && !wasLocked) {
    // Never reinterpret an income or transfer draft as an expense on timeout.
    if (type.value !== "expense") {
      form.reset();
      date.value = date.max = today();
      feedback.textContent = "Session ended. Draft cleared. Only new expenses can be saved while locked.";
    } else if (wallet.value && (amount.value || description.value)) {
      feedback.textContent = "Session ended. Check this expense before saving without a wallet.";
    }
    target.replaceChildren();
    type.value = "expense";
    wallet.replaceChildren(new Option("Unassigned",""));
    filter();
  }
  wasLocked = locked;
  button.textContent = locked ? "Save expense on this device" : "Save transaction";
  const hint = document.querySelector("#wallet-hint");
  if (hint) hint.hidden = locked;
  type.parentElement.hidden = wallet.parentElement.hidden = locked;
  if (!enabled) {
    form.reset();
    wallet.replaceChildren();
    target.replaceChildren();
  }
  form.hidden = !enabled;
  if (document.querySelector("#return")) document.querySelector("#return").hidden = !navigator.onLine;
  document.querySelector("#connection").textContent = !enabled ? "Log in online to enable offline entry." :
    locked ? "Expense only. Sign in when online to sync, then assign a wallet." :
    navigator.onLine ? "Connected. Entries will sync to your tracker." :
      "Offline. Enter the details manually, then reconnect to sync.";
}

function filter() {
  const transfer = type.value === "transfer";
  category.parentElement.hidden = category.disabled = transfer;
  target.parentElement.hidden = fee.parentElement.hidden = !transfer;
  target.required = wallet.required = transfer;
  if (transfer) return;
  for (const option of category.options) {
    option.disabled = option.hidden = !["both", type.value].includes(option.dataset.kind);
  }
  if (category.selectedOptions[0]?.disabled) category.value = "general";
}

date.value = date.max = today();
type.addEventListener("change", filter);
form.addEventListener("submit", async event => {
  event.preventDefault();
  const previous = wasLocked;
  connection();
  if (previous !== wasLocked || button.disabled || form.hidden) return;
  const cents = centavos(amount.value);
  if (!cents || !description.value.trim()) {
    feedback.textContent = "Enter a positive amount up to ₱10,000,000 and a description.";
    return;
  }
  button.disabled = true;
  form.inert = true;
  try {
    const common = {amount_centavos: cents, occurred_on: date.value, description: description.value.trim()};
    if (type.value === "transfer") {
      const charge = centavos(fee.value);
      if (wallet.value === target.value || (!charge && fee.value && !/^0+([.]0{1,2})?$/.test(fee.value))) {
        throw Error("Choose different wallets and a valid fee.");
      }
      if (wallets.some(w => [Number(wallet.value), Number(target.value)].includes(w.id) && date.value < w.opening_date)) {
        throw Error("Check both opening dates.");
      }
      await enqueue([{...common, source_id: Number(wallet.value), target_id: Number(target.value),
        fee_centavos: charge}], crypto.randomUUID(), true);
    } else {
      await enqueue([{...common, wallet_id: Number(wallet.value) || null, type: type.value, category: category.value}]);
    }
    form.reset();
    date.value = date.max = today();
    filter();
    feedback.textContent = captureOnly() ? "Expense saved on this device." : "Entry saved.";
  } catch (error) {
    feedback.textContent = error.message;
  } finally {
    button.disabled = false;
    form.inert = false;
    amount.focus();
  }
});
for (const event of ["online", "offline", "storage", "pageshow"]) window.addEventListener(event, connection);
loadWallets();
connection();
const manual = document.querySelector("#manual-settings");
if (manual) {
  manual.addEventListener("toggle",()=>{
    if (manual.open && !amount.value && !description.value) loadWallets();
  });
} else {
  setupSync();
  setInterval(connection, 1000);
  document.addEventListener("visibilitychange", connection);
}
