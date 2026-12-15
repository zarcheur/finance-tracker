import {prefs,persist,button} from "../preferences.js";
import {openModal} from "../modal.js";
import {toast} from "../toast.js";
import {walletName} from "../wallet-data.js";
import {amount, centavos, formatPesoInput} from "../format.js";
import {api} from "../api.js";
import {dayLabel, money, signed} from "../format.js";
import {badge, edit, el, rowFocus} from "../transaction-ui.js";

const PAGE = 50;

function action(label, handler) {
  const button = el("button", "", label);
  button.type = "button";
  button.addEventListener("click", handler);
  return button;
}

function filters(state, list) {
  const saved = state.filterCategory || state.filterWallet || state.filterDay ? {} : state.transactionFilters || {};
  list.kind = saved.kind || "";
  const bar = el("div", "sbar");
  const search = el("input", "q");
  search.type = "search";
  search.value = saved.query || "";
  search.placeholder = "Search descriptions";
  search.maxLength = 200;
  search.setAttribute("aria-label", search.placeholder);
  const types = el("div", "seg");
  types.setAttribute("role", "group");
  types.setAttribute("aria-label", "Transaction type");
  const category = el("select", "q");
  category.setAttribute("aria-label", "Category");
  category.add(new Option("All categories", ""));
  for (const [slug, option] of state.categories) {
    category.add(new Option(option.emoji + " " + option.label, slug));
  }
  category.value = saved.category || "";
  if (state.filterCategory) {
    list.kind = "expense";
    category.value = state.filterCategory;
    state.filterCategory = "";
  }
  const wallet = el("select", "q");
  wallet.setAttribute("aria-label", "Filter by wallet");
  list.wallet = state.filterWallet || saved.wallet || "";
  state.filterWallet = "";
  list.updateWallets = () => {
    wallet.replaceChildren(new Option("All wallets", ""), new Option("Unassigned", "unassigned"));
    for (const w of state.wallets) wallet.add(new Option(w.name + (w.archived ? " (archived)" : ""), w.id));
    wallet.value = list.wallet;
  };
  list.updateWallets();
  wallet.onchange = () => { list.wallet = wallet.value; update(); };
  const day = el("button", "day-filter");
  list.day = state.filterDay || (saved.month === state.month && saved.day) || "";
  day.hidden = !list.day;
  state.filterDay = "";
  day.textContent = list.day ? dayLabel(list.day) + " ×" : "";
  list.resetDay = () => { list.day = ""; state.transactionFilters.day = ""; day.hidden = true; };
  day.onclick = () => { list.resetDay(); update(); };
  const range = el("div", "amount-range");
  const error = el("small", "bad");
  error.setAttribute("role", "alert");
  const bounds = ["Minimum", "Maximum"].map(label => {
    const field = el("input", "q");
    field.placeholder = label + " ₱";
    field.setAttribute("aria-label", label + " amount in pesos");
    field.value = saved[label] || "";
    formatPesoInput(field);
    field.oninput = () => update(250);
    range.append(field);
    return field;
  });
  range.append(error);
  const clear = action("Clear", () => {
    list.resetDay();
    list.wallet = wallet.value = category.value = search.value = "";
    list.kind = "";
    bounds.forEach(field => field.value = "");
    search.focus();
    update();
  });
  list.clearButton = clear;
  function update(delay = 0) {
    const values = bounds.map(field => {
      const text = field.value.trim();
      if (!text) return null;
      return centavos(text) || (/^0+(?:\.0{0,2})?$/.test(text) ? 0 : NaN);
    });
    [list.min, list.max] = values;
    list.error = values.some(Number.isNaN) ? "Enter a valid amount up to ₱10,000,000." :
      list.max !== null && list.min > list.max ? "Maximum must be at least the minimum." : "";
    error.textContent = list.error;
    list.query = search.value.trim();
    list.category = category.value;
    state.transactionFilters = {month:state.month, day:list.day, query:search.value, kind:list.kind,
      category:list.category, wallet:list.wallet, Minimum:bounds[0].value, Maximum:bounds[1].value};
    clear.hidden = !list.filtered();
    for (const button of types.children) {
      const on = button.value === list.kind;
      button.classList.toggle("on", on);
      button.setAttribute("aria-pressed", String(on));
    }
    list.dispose();
    list.limit = PAGE;
    list.timer = setTimeout(() => list.reload(), delay);
  }
  for (const label of ["All", "Income", "Expense", "Transfer", "Adjustment"]) {
    const button = action(label, () => {
      list.kind = button.value;
      if (["transfer", "adjustment"].includes(list.kind)) category.value = "";
      update();
    });
    button.value = label === "All" ? "" : label.toLowerCase();
    types.append(button);
  }
  search.addEventListener("input", () => update(250));
  category.addEventListener("change", () => {
    if (category.value && ["transfer", "adjustment"].includes(list.kind)) list.kind = "";
    update();
  });
  bar.append(day, search, wallet, types, category, range, clear);
  bar.addEventListener("focusin", event => {
    const bounds = bar.getBoundingClientRect();
    const target = event.target.getBoundingClientRect();
    if (target.left < bounds.left + 4) bar.scrollLeft += target.left - bounds.left - 4;
    else if (target.right > bounds.right - 4) bar.scrollLeft += target.right - bounds.right + 4;
  });
  list.clear = () => clear.click();
  update();
  return bar;
}

export function transactionRow(state, item, flash, repeating = false) {
  const {label, emoji} = state.categories.get(item.category) ?? {};
  const row = action("", () => edit(state, item, repeating));
  row.className = "tx-row" + (flash ? " flash" : "");
  row.dataset.id = item.id;
  const detail = el("span", "tx-detail");
  const meta = el("small", "muted");
  if (item.source_id) {
    const from = walletName(state, item.source_id);
    const title = item.target_id ? from + " → " + walletName(state, item.target_id) : from + (item.payable_id ? " · Loan payment" : " · Adjustment");
    detail.append(el("strong", "description", title), el("small", "muted", item.description +
      (item.fee_centavos ? " · Fee " + amount(item.fee_centavos) : "")));
    row.append(badge("general", item.target_id ? "⇄" : "≋"), detail,
      el("b", "amount", item.target_id ? amount(item.amount_centavos) : signed(item.amount_centavos)));
    return row;
  }
  const pill = el("span", "pill p-sub", label);
  pill.style.setProperty("--sc", "var(--c-" + item.category + ")");
  pill.style.setProperty("--tint", "var(--b-" + item.category + ")");
  meta.append(pill, " · " + walletName(state, item.wallet_id) + (item.included_in_opening ? " · Already counted" : ""));
  detail.append(el("strong", "description", item.description), meta);
  row.append(badge(item.category, emoji), detail, el("b", "amount " + item.type, money(item)));
  return row;
}

async function quickRepeat(state) {
  const body = el("div","report-list","Loading recent expenses…");
  openModal("Quick repeat",body);
  try {
    const {items} = await api("transactions?month=all&type=expense&include_moves=1&limit=200");
    const groups = new Map();
    for (const item of items) {
      if (item.movement || item.payable_id || item.source_id) continue;
      const key = JSON.stringify([item.description.trim().toLowerCase(),item.category,item.wallet_id]);
      if (!groups.has(key)) groups.set(key,{item,count:0});
      groups.get(key).count++;
    }
    body.textContent = groups.size ? "Choose an expense to review and add again." : "No recent expenses to repeat.";
    for (const {item,count} of [...groups.values()].sort((a,b)=>b.count-a.count).slice(0,8)) {
      const row = transactionRow(state,item,false,true);
      row.querySelector("small").append(" · "+count+"×");
      body.append(row);
    }
  } catch (error) { body.textContent = error.message; }
}

async function deleted(state) {
  const body=el("div","report-list");
  const modal=openModal("Recently deleted",body);
  try {
    const {items}=await api("recently-deleted");
    if (!items.length) body.append("No deleted entries.");
    for(const item of items) {
      const row=el("div","arrange-row");
      const restore=button("Restore",async()=>{
        restore.disabled=true;
        try {
          await api(item.kind+"/"+item.id+"/restore","POST");
          modal.close();
          toast("Restored "+item.description);
          state.refresh();
        } catch(error){restore.disabled=false;toast(error.message,{variant:"bad"});}
      });
      row.append(el("span","",item.description+" · "+dayLabel(item.occurred_on)+" · "+amount(item.amount_centavos)),restore);
      body.append(row);
    }
  } catch(error){body.textContent=error.message;}
}

function grouped(state, rows, limit, ids) {
  const fragment = document.createDocumentFragment();
  const totals = new Map();
  for (const item of rows) {
    const wallet = Number(state.history.wallet);
    let value = item.type === "income" ? item.amount_centavos : -item.amount_centavos;
    if (item.source_id) {
      // Fees already appear as expenses. Internal transfers cancel across wallets.
      value = !item.target_id ? item.amount_centavos : !wallet ? 0 :
        wallet === item.source_id ? -item.amount_centavos : item.amount_centavos;
      if(state.history.kind === "transfer" && (!wallet || wallet===item.source_id)) value-=item.fee_centavos;
    }
    totals.set(item.occurred_on, (totals.get(item.occurred_on) ?? 0) + value);
  }
  let day;
  for (const item of rows.slice(0, limit)) {
    if (!prefs.list && item.occurred_on !== day) {
      day = item.occurred_on;
      const label = dayLabel(day);
      const heading = el("h2", "tx-day eyebrow", ["Today","Yesterday"].includes(label)
        ? label+" · "+new Date(day).toLocaleDateString("en-PH",{timeZone:"UTC",day:"numeric",month:"short"}) : label);
      const net = totals.get(day);
      heading.append(el("span", "amount " + (net < 0 ? "expense" : "income"), signed(net)));
      fragment.append(heading);
    }
    const row=transactionRow(state,item,ids.includes(item.id));
    if(prefs.list) row.querySelector("small").prepend(dayLabel(item.occurred_on)+" · ");
    fragment.append(row);
  }
  return fragment;
}

function empty(list) {
  const block = el("div", "empty");
  if (list.filtered()) {
    block.append(el("p", "", "No matches."), action("Clear filters", list.clear));
  } else {
    block.textContent = "Nothing here yet. Type your first transaction above, try ‘spent 150 on lunch’.";
  }
  return block;
}

// Read through the last visible date so a page break never splits its net total.
async function readPage(list, params, append, current) {
  const rows = append ? list.rows.slice() : [];
  let data = append ? list.data : null;
  while (!data || (rows.length < data.total &&
    (rows.length < list.limit || rows.at(-1).occurred_on === rows[list.limit - 1].occurred_on))) {
    params.set("offset", rows.length);
    params.set("limit", Math.min(200, Math.max(PAGE, list.limit - rows.length + 1)));
    data = await api("transactions?" + params);
    if (!current()) return null;
    rows.push(...data.items);
    if (!data.items.length) break;
  }
  return {rows, data};
}

function skeleton() {
  const block = el("div", "tx-loading");
  block.setAttribute("aria-label", "Loading transactions");
  for (let i = 0; i < 3; i++) block.append(el("div", "skel"));
  return block;
}

export function transactions(state) {
  const root = el("section", "history");
  const summary = el("p", "tx-summary");
  summary.setAttribute("role", "status");
  const results = el("div", "tx-results");
  const footer = el("div", "tx-footer");
  const list = {
    kind: "", query: "", category: "", revision: 0, month: state.month, limit: PAGE,
    filtered() { return Boolean(this.min != null || this.max != null || this.day || this.wallet || this.kind || this.query || this.category); },
    dispose() {
      clearTimeout(this.timer);
      this.revision++;
      footer.replaceChildren();
    },
    reload: (ids = []) => load(ids, false),
  };
  state.history = list;
  const controls=el("div","report-bar");
  const modes=el("div","seg");
  function setMode(flat) {
    prefs.list=flat;
    persist();
    for(const [i,node] of Array.from(modes.children).entries()){
      node.setAttribute("aria-pressed",String(Boolean(i)===flat));
      node.classList.toggle("on",Boolean(i)===flat);
    }
    if(list.rows && !results.hasAttribute("aria-busy") && list.rows.length)
      results.replaceChildren(grouped(state,list.rows,list.limit,[]));
  }
  modes.append(button("Timeline",()=>setMode(false)),button("List",()=>setMode(true)));
  setMode(Boolean(prefs.list));
  controls.append(modes,button("Quick repeat",()=>quickRepeat(state)),button("Recently deleted",()=>deleted(state)));
  root.append(controls,filters(state, list), summary, results, footer);

  async function load(ids, append) {
    list.dispose();
    const revision = list.revision;
    const current = () => revision === list.revision;
    if (state.month !== list.month) {
      list.limit = PAGE;
      list.month = state.month;
      list.resetDay();
      list.clearButton.hidden = !list.filtered();
    }
    const params = new URLSearchParams({month: list.month, include_moves: "1"});
    if (list.error) {
      results.replaceChildren();
      results.removeAttribute("aria-busy");
      summary.textContent = "";
      list.rows = [];
      return;
    }
    if (list.min !== null) params.set("min_centavos", list.min);
    if (list.max !== null) params.set("max_centavos", list.max);
    if (list.day) params.set("day", list.day);
    if (list.wallet) params.set("wallet", list.wallet);
    if (list.query) params.set("q", list.query);
    if (list.kind) params.set("type", list.kind);
    if (list.category) params.set("category", list.category);
    const previousCount = results.querySelectorAll(".tx-row").length;
    if (!append && !ids.length) {
      summary.textContent = "";
      results.replaceChildren(skeleton());
    } else if (append) footer.append(skeleton());
    results.setAttribute("aria-busy", "true");
    try {
      const page = await readPage(list, params, append, current);
      await state.walletReady;
      if (!current()) return;
      Object.assign(list, page);
      const {total, sum_income_centavos: income, sum_expense_centavos: expense} = list.data;
      summary.replaceChildren(total + (total === 1 ? " transaction" : " transactions"),
        " · ", el("span", "", "Income " + signed(income)),
        " · ", el("span", "", "Expenses " + signed(-expense)));
      const restore = rowFocus(results);
      results.replaceChildren(total ? grouped(state, list.rows, list.limit, ids) : empty(list));
      footer.replaceChildren();
      if (total > list.limit) {
        footer.append(action("Load more", () => {
          list.limit += PAGE;
          load([], true);
        }));
      }
      const rows = results.querySelectorAll(".tx-row");
      if (append && document.activeElement === document.body) rows[previousCount]?.focus();
      else restore();
    } catch {
      if (!current()) return;
      const error = el("div", "card load-error", "Couldn’t load transactions. ");
      error.append(action("Retry", () => load(ids, append)));
      if (!append) results.replaceChildren();
      footer.replaceChildren(error);
    } finally {
      if (current()) results.removeAttribute("aria-busy");
    }
  }
  return root;
}
