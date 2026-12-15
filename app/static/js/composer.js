import {openModal} from "./modal.js";
import {prefs, sharePreferences, button} from "./preferences.js";
import {reviewPayable} from "./views/payables.js";
import {picker, confirmBalances} from "./wallet-data.js";
import {transferForm} from "./wallet-forms.js";
import {enqueue} from "./queue.js";
import {api, confirmNew} from "./api.js";
import {centavos, formatPesoInput, pesos, today} from "./format.js";
import {toast} from "./toast.js";

const examples = [
  "BDO to GCash 1k", "500 gcash to maya fee 15", "pamasahe 25", "coffee 120, lunch 150, jeep 13",
  "spent 150 on lunch", "mom gave me 500 for allowance", "jeep fare 13 yesterday",
  "paid 1,250 for electricity bill", "bought coffee 95 and paid 20 for jeep",
  "nagbayad ako ng 25 sa jeep",
];
const sentence = document.querySelector("#sentence");
const preview = document.querySelector("#preview");
const cards = document.querySelector("#cards");
const analyze = document.querySelector("#analyze");
const add = document.querySelector("#add");
const discard = document.querySelector("#discard");
const issues = document.querySelector("#issues");

function field(title, control, flagged, hint = "Check this") {
  const label = document.createElement("label");
  label.className = "field";
  label.textContent = title;
  if (flagged) {
    const note = document.createElement("small");
    note.textContent = hint;
    label.append(note);
    label.classList.add("check");
    control.addEventListener("input", () => {
      label.classList.remove("check");
      note.remove();
    }, {once: true});
  }
  label.append(control);
  return label;
}

function input(type, value) {
  const control = document.createElement("input");
  control.type = type;
  control.value = value;
  control.required = true;
  return control;
}

function typePicker(item, index, update) {
  const group = document.createElement("fieldset");
  group.className = "seg";
  const legend = document.createElement("legend");
  legend.textContent = "Type";
  const hint = document.createElement("small");
  if (item.flags.type) {
    group.classList.add("check");
    hint.textContent = item.type === "unknown" ? "Choose one · Check this" : "Check this";
    legend.append(hint);
  }
  group.append(legend);
  for (const kind of ["income", "expense"]) {
    const label = document.createElement("label");
    const radio = input("radio", kind);
    radio.name = "kind-" + index;
    radio.checked = item.type === kind;
    radio.addEventListener("change", () => {
      item.type = kind;
      group.classList.remove("check");
      hint.remove();
      update();
    });
    label.append(radio, kind === "income" ? "Income" : "Expense");
    group.append(label);
  }
  return group;
}

function categories(select, item, options) {
  select.replaceChildren();
  for (const [slug, category] of options) {
    if (item.type !== "unknown" && !["both", item.type].includes(category.kind)) continue;
    const option = document.createElement("option");
    option.value = slug;
    option.textContent = category.emoji + " " + category.label;
    select.append(option);
  }
  select.value = item.category;
  if (!select.value) select.value = item.category = "general";
}

export function card(item, index, state, update) {
  const box = document.createElement("article");
  box.className = "preview-card";
  const amount = input("text", pesos(item.amount_centavos));
  formatPesoInput(amount);
  amount.className = "amount";
  const amountField = field("Amount", amount, item.flags.amount);
  const prefix = document.createElement("span");
  prefix.className = "peso";
  prefix.textContent = "₱";
  amountField.append(prefix);
  const select = document.createElement("select");
  const refresh = () => categories(select, item, state.categories);
  refresh();
  const type = typePicker(item, index, () => {
    refresh();
    update();
  });
  const date = input("date", item.occurred_on);
  date.max = today();
  const description = input("text", item.description);
  description.maxLength = 200;
  const detail = field("Description", description, false);
  detail.classList.add("wide");
  box.append(amountField, type, field("Category", select, item.flags.category),
             field("Date", date, item.flags.date), detail);
  if (state.wallets.length) {
    const wallet = picker(state.wallets, item.wallet_id);
    const label = field("Wallet", wallet, false);
    label.classList.add("wide");
    box.append(label);
    wallet.onchange = () => {
      item.wallet_id = Number(wallet.value) || null;
      if (included) included.checked = item.included_in_opening = false;
      update();
    };
    let included;
    if (index === "edit") {
      included = input("checkbox", "yes");
      included.required = false;
      included.checked = Boolean(item.included_in_opening);
      included.onchange = () => { item.included_in_opening = included.checked; };
      const check = document.createElement("label");
      check.className = "wide wallet-check";
      check.append(included, "Already counted in opening balance");
      box.append(check);
    }
  }
  box.addEventListener("input", () => {
    item.amount_centavos = centavos(amount.value);
    item.category = select.value;
    item.occurred_on = date.value;
    item.description = description.value.trim();
    update();
  });
  if (index === "edit" || index === "repeat") return box;
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "quiet remove";
  remove.textContent = "Remove";
  remove.addEventListener("click", () => {
    state.items.splice(state.items.indexOf(item), 1);
    box.remove();
    update();
  });
  box.append(remove);
  return box;
}

export function setupComposer(state, saved) {
  const examplesButton = button("?",()=>{
    const list=document.createElement("div");
    const modal=openModal("Try an entry",list);
    for(const phrase of ["BDO to GCash 1k","500 gcash to maya fee 15","lunch 150 gc",
      "pamasahe 25","received 2.5k allowance","coffee 120, lunch 150, jeep 13"]) {
      list.append(button(phrase,()=>{
        modal.close();
        sentence.value=phrase;
        sentence.dispatchEvent(new Event("input"));
        sentence.focus();
      },"entry-example"));
    }
  });
  examplesButton.setAttribute("aria-label","Entry examples");
  analyze.before(examplesButton);
  const originals = new WeakMap();
  function update() {
    analyze.disabled = state.busy || !sentence.value.trim();
    discard.disabled = state.busy;
    const count = state.items.length;
    issues.textContent = [
      ...state.notices,
      ...(count > 10 ? ["Remove items to save up to 10 at a time."] : []),
    ].join(" ");
    add.hidden = !count;
    add.textContent = count > 1 ? "Add " + count + " transactions" : "Add to tracker";
    add.disabled = state.busy || !count || count > 10 || state.items.some(item =>
      !item.amount_centavos || item.type === "unknown" || !item.description ||
      !item.occurred_on || item.occurred_on > today());
    for (const button of cards.querySelectorAll(".remove")) button.hidden = count < 2;
  }

  function reset() {
    state.items = [];
    cards.replaceChildren();
    state.notices = [];
    preview.hidden = true;
    update();
  }

  function resize() {
    sentence.rows = 1;
    while (sentence.rows < 5 && sentence.scrollHeight > sentence.clientHeight + 1) sentence.rows++;
  }

  async function run(action) {
    if (state.busy) return;
    state.busy = true;
    sentence.readOnly = true;
    cards.inert = true;
    update();
    try {
      await action();
    } catch (error) {
      toast(error.message, {variant: "bad"});
    } finally {
      state.busy = false;
      sentence.readOnly = false;
      cards.inert = false;
      update();
    }
  }

  const example = examples[Math.floor(Math.random() * examples.length)];
  const compact = matchMedia("(max-width: 1080px)");
  function hint() {
    sentence.placeholder = compact.matches ? "Enter transaction" : example;
  }
  hint();
  compact.addEventListener("change", hint);
  sentence.addEventListener("input", () => {
    reset();
    resize();
  });
  sentence.addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      if (!analyze.disabled) analyze.click();
    }
  });
  document.querySelector("#compose").addEventListener("submit", event => {
    event.preventDefault();
    if (analyze.disabled) return;
    run(async () => {
      const result = await api("parse", "POST", {text: sentence.value, default_date: state.defaultDate});
      await state.walletReady;
      reset();
      if (result.payable) {
        await reviewPayable(state, result.payable, () => { sentence.value = ""; reset(); resize(); });
        return;
      }
      if (result.transfer) {
        transferForm(state, result.transfer, () => { sentence.value = ""; reset(); resize(); });
        return;
      }
      preview.hidden = false;
      state.items = result.items;
      for (const item of state.items) {
        const words = item.segment.toLowerCase().match(/[\p{L}]+/gu) || [];
        const slug = words.map(w=>prefs.rules[w]).find(id=>state.categories.has(id));
        const match = state.categories.get(slug);
        if(match && (match.kind==="both" || match.kind===item.type)) item.category=slug;
        originals.set(item,{category:item.category,word:words[0]});
      }
      state.notices = result.issues.map(issue => issue.message);
      state.items.forEach((item, index) => cards.append(card(item, index, state, update)));
    });
  });
  discard.addEventListener("click", () => {
    reset();
    sentence.focus();
  });
  document.addEventListener("keydown", event => {
    if (preview.hidden || !preview.checkVisibility() || state.busy || event.isComposing ||
        document.querySelector("#modal[open]") && !preview.closest("dialog")) return;
    if (event.key === "Escape") {
      event.preventDefault();
      discard.click();
    }
    if (event.key === "Enter" && cards.contains(event.target) && !event.target.matches("button")) {
      event.preventDefault();
      if (!add.disabled) preview.requestSubmit(add);
    }
  });
  preview.addEventListener("submit", event => {
    event.preventDefault();
    if (add.disabled) return;
    run(async () => {
      const items = state.items.map(({segment, flags, ...item}) => ({...item, raw_text: segment}));
      if (!await confirmNew(items) || !confirmBalances(state, items)) return;
      const key = crypto.randomUUID();
      const result = navigator.onLine ? await api("transactions", "POST", {items}, key) : null;
      if (!result) await enqueue(items, key);
      if (prefs.learning) {
        const before = JSON.stringify(prefs.rules);
        for(const item of state.items) {
          const original=originals.get(item);
          if(original?.word && original.word.length<=80 && (Object.hasOwn(prefs.rules,original.word) || Object.keys(prefs.rules).length<500) && original.category!==item.category && !["i","paid","spent","received","bought"].includes(original.word))
            prefs.rules[original.word]=item.category;
        }
        if (before !== JSON.stringify(prefs.rules)) sharePreferences({rules:prefs.rules});
      }
      sentence.value = "";
      reset();
      resize();
      sentence.focus();
      if (result) saved(result.items);
      else {
        state.composer.closest("dialog[open]")?.close();
        toast("Saved on this device. Check sync status.");
      }
    });
  });
  update();
}
