import {walletName} from "../wallet-data.js";
import {amount} from "../format.js";
import {api} from "../api.js";
import {badge, edit, el, rowFocus} from "../transaction-ui.js";
import {dayLabel, longDate, money, monthLabel, monthName, percent, shiftMonth, signed, today} from "../format.js";
import {toast} from "../toast.js";

function link(label, route) {
  const anchor = el("a", "more", label);
  anchor.href = "#/" + route;
  return anchor;
}

function stats(data) {
  const strip = el("div", "stat-strip");
  strip.tabIndex = 0;
  for (const [label, value, tone] of [
    ["Net (all time)", data.balance_centavos, ""],
    ["Income", data.income_centavos, "ok"],
    ["Expenses", -data.expense_centavos, "bad"],
    ["Net", data.net_centavos, data.net_centavos < 0 ? "bad" : "ok"],
  ]) {
    const cell = el("div", "stat-it");
    cell.append(el("small", "eyebrow", label), el("b", tone, signed(value)));
    strip.append(cell);
  }
  return strip;
}

function headline(data) {
  if (!data.expense_centavos) return "No spending logged yet this month.";
  let text = "Spent " + signed(-data.expense_centavos) + " so far.";
  if (data.previous.expense_centavos) {
    text += " " + monthName(shiftMonth(data.month, -1)) + " ended at " +
      signed(-data.previous.expense_centavos) + ".";
  }
  if (data.net_centavos < 0) text += " Spending is ahead of income by " + signed(data.net_centavos) + ".";
  return text.replaceAll("−₱", "−\u2060₱");
}

function spending(state, data) {
  const section = el("section");
  section.append(el("h3", "", "Where it went"));
  const rows = data.by_category.slice(0, 6);
  const rest = data.by_category.slice(6).reduce((sum, row) => sum + row.expense_centavos, 0);
  if (rest) rows.push({category: "general", expense_centavos: rest});
  const list = el("ul", "breakdown");
  rows.forEach(({category, expense_centavos: cost}, index) => {
    const {label, emoji} = state.categories.get(category);
    const row = el("li", "category-line");
    const name = el("span", "category-label", index === 6 ? "Everything else" : label);
    name.style.setProperty("--tone", "var(--c-" + category + ")");
    const track = el("span", "hc-track");
    track.style.setProperty("--sc", "var(--b-" + category + ")");
    const share = percent(cost, data.expense_centavos);
    const fill = el("b");
    fill.style.setProperty("--fill", share);
    track.append(fill);
    row.append(badge(category, index === 6 ? "…" : emoji), name, track,
      el("b", "amount", signed(-cost)), el("small", "", share));
    list.append(row);
  });
  if (!rows.length) section.append(el("p", "muted", "No expenses this month."));
  section.append(list, link("See all in Insights", "insights"));
  return section;
}

function spark(days) {
  const section = el("section");
  const bars = el("div", "hc-spark");
  bars.setAttribute("role", "group");
  bars.setAttribute("aria-label", "Daily expenses and income");
  const max = Math.max(1, ...days.map(day => day.expense_centavos));
  for (const day of days) {
    const button = el("button");
    const bar = el("span", "hc-bar");
    bar.style.setProperty("--height", percent(day.expense_centavos, max));
    const tip = [longDate(day.date), "Expenses " + signed(-day.expense_centavos),
                 "Income " + signed(day.income_centavos)].join("\n");
    button.setAttribute("aria-label", tip);
    bar.append(el("span", "hc-bar-tip", tip));
    button.append(bar, el("small", "", day.date.slice(-2)));
    bars.append(button);
  }
  section.append(el("h3", "", "Last 14 days"), bars);
  return section;
}

function kept(data) {
  const section = el("section");
  const ahead = data.net_centavos < 0;
  const rate = percent(Math.min(data.income_centavos, Math.max(0, data.net_centavos)), data.income_centavos);
  const group = el("div", "hc-performance");
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", "Savings rate");
  const ring = el("div", "hc-ring");
  ring.style.setProperty("--fill", rate);
  ring.style.setProperty("--tone", ahead ? "var(--bad)" : "var(--ok)");
  ring.append(el("b", "", rate));
  group.append(ring, el("span", "", ahead ? "spending is ahead of income" : "of income kept"));
  section.append(el("h3", "", "Kept this month"), group);
  return section;
}

function recent(state, items, ids) {
  const section = el("section");
  const head = el("div", "hc-head");
  head.append(el("h3", "", "Recent"), link("See all", "transactions"));
  section.append(head);
  for (const item of items) {
    const move = !!item.source_id;
    const category = state.categories.get(item.category) ?? {label: item.type, emoji: item.target_id ? "⇄" : "≋"};
    const line = el("button", "hc-fix tx-row");
    line.dataset.id = item.id;
    if (ids.includes(item.id)) line.classList.add("flash");
    const detail = el("span", "details");
    detail.append(el("span", "description", item.description),
      el("small", "", dayLabel(item.occurred_on) + " · " + category.label +
        (move || item.wallet_id ? " · " + walletName(state, item.source_id ?? item.wallet_id) : "")));
    line.append(badge(item.category ?? "general", category.emoji), detail,
      move ? el("b", "amount", item.target_id ? amount(item.amount_centavos) : signed(item.amount_centavos)) :
      el("b", "amount " + (item.type === "income" ? "ok" : "bad"), money(item)));
    line.addEventListener("click", () => edit(state, item));
    section.append(line);
  }
  return section;
}

function columns(state, data, items, days, ids) {
  const grid = el("div", "hc-columns");
  const left = el("section");
  left.append(spending(state, data), spark(days));
  const right = el("section");
  if (data.income_centavos) right.append(kept(data));
  right.append(recent(state, items, ids));
  grid.append(left, right);
  return grid;
}

export async function refreshHome(state, ids = []) {
  if (state.route !== "#/home") return;
  const request = ++state.request;
  const month = state.month;
  const target = state.overview;
  target.setAttribute("aria-busy", "true");
  if (target.dataset.month !== month) target.replaceChildren(el("div", "skel"));
  try {
    const [data, {items}] = await Promise.all([
      api("summary?month=" + month), api("transactions?month=all&limit=6&include_moves=1"),
    ]);
    let days = data.daily.slice(-14);
    if (items.length && days.length < 14 && month !== "0001-01") {
      const previous = await api("summary?month=" + shiftMonth(month, -1));
      days = previous.daily.concat(days).slice(-14);
    }
    await state.walletReady;
    if (request !== state.request) return;
    target.dataset.month = month;
    const restore = rowFocus(target);
    target.replaceChildren(stats(data), el("p", "headline", headline(data)),
      items.length ? columns(state, data, items, days, ids) :
        el("p", "empty", "Nothing here yet. Type your first transaction above, try ‘spent 150 on lunch’."));
    restore();
  } catch {
    if (request !== state.request) return;
    const error = el("div", "card load-error", "Couldn’t load your overview. ");
    const retry = el("button", "", "Retry");
    retry.addEventListener("click", () => refreshHome(state));
    error.append(retry);
    target.replaceChildren(error);
  } finally {
    if (request === state.request) target.removeAttribute("aria-busy");
  }
}

export function saved(state, items, view) {
  const modal = state.composer.closest("dialog[open]");
  if (modal) modal.close();
  const ids = items.map(item => item.id);
  const first = items[0];
  const outside = items.find(item => item.occurred_on.slice(0, 7) !== state.month);
  const month = outside?.occurred_on.slice(0, 7);
  const label = items.length === 1 ? money(first) + " · " + state.categories.get(first.category).label
    : items.length + " transactions";
  toast("Added " + label + (month ? " · Saved to " + monthLabel(month) : ""), {
    View: month ? () => view(month) : undefined,
    Undo: async () => {
      const results = await Promise.allSettled(ids.map(id => api("transactions/" + id, "DELETE")));
      state.refresh();
      if (results.some(result => result.status === "rejected")) toast("Couldn’t undo all entries.", {variant: "bad"});
    },
  });
  state.refresh(ids);
}

export function home(state) {
  const root = el("div");
  root.id = "hc";
  const heading = el("div", "today");
  heading.append(el("div", "eyebrow", "Today"), el("h2", "", longDate(today())));
  state.composer.hidden = false;
  state.overview = el("div", "overview");
  root.append(heading, state.composer, state.overview);
  refreshHome(state);
  return root;
}
