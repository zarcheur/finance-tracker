import {centavos, today} from "./format.js";
import {enqueue, setupSync} from "./queue.js";

const form = document.querySelector("#quick-form");
const amount = document.querySelector("#quick-amount");
const type = document.querySelector("#quick-type");
const category = document.querySelector("#quick-category");
const date = document.querySelector("#quick-date");
const description = document.querySelector("#quick-description");
const feedback = document.querySelector("#quick-feedback");
const button = form.querySelector("button");

function connection() {
  let enabled = false;
  try { enabled = localStorage.getItem("ft.entry") === "enabled"; } catch { /* Storage disabled. */ }
  form.hidden = !enabled;
  document.querySelector("#return").hidden = !navigator.onLine;
  document.querySelector("#connection").textContent = !enabled ? "Log in online to enable offline entry." :
    navigator.onLine ? "Connected. Entries will sync to your tracker." :
      "Offline. Enter the details manually, then reconnect to sync.";
}

function filter() {
  for (const option of category.options) {
    option.disabled = option.hidden = !["both", type.value].includes(option.dataset.kind);
  }
  if (category.selectedOptions[0]?.disabled) category.value = "general";
}

date.value = date.max = today();
type.addEventListener("change", filter);
form.addEventListener("submit", async event => {
  event.preventDefault();
  if (button.disabled || form.hidden) return;
  const cents = centavos(amount.value);
  if (!cents || !description.value.trim()) {
    feedback.textContent = "Enter a positive amount up to ₱10,000,000 and a description.";
    return;
  }
  button.disabled = true;
  form.inert = true;
  try {
    await enqueue([{amount_centavos: cents, type: type.value, category: category.value,
      occurred_on: date.value, description: description.value.trim()}]);
    form.reset();
    date.value = date.max = today();
    filter();
    feedback.textContent = "Entry saved.";
  } catch (error) {
    feedback.textContent = error.message;
  } finally {
    button.disabled = false;
    form.inert = false;
    amount.focus();
  }
});
for (const event of ["online", "offline", "storage", "pageshow"]) window.addEventListener(event, connection);
filter();
connection();
setupSync();
