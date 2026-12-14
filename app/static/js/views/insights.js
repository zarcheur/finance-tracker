import {metrics} from "./home.js";
import {showPeriod, report, periodBar, dates, historyChart, heatmap, topRows, story} from "./report.js";
import {daily, categories, weekly} from "./dashboard.js";
import {api} from "../api.js";
import {signed, axisAmount, longDate, money, monthLabel, percent, shiftMonth, shortMonth, today} from "../format.js";
import {openModal} from "../modal.js";
import {badge, el} from "../transaction-ui.js";

function offset(day, days) {
  const date = new Date(day);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function period(month) {
  const first = month + "-01";
  const last = offset(shiftMonth(month, 1) + "-01", -1);
  const end = last < today() ? last : today();
  const weekday = day => new Date(day).getUTCDay();
  return {
    first: offset(first, -weekday(first)), last: offset(last, 6 - weekday(last)),
    start: offset(end, -175 - weekday(end)), end,
  };
}

function panel(title, ...children) {
  const section = el("section", "card");
  section.append(el("h2", "", title), ...children);
  return section;
}

function retry(target, action) {
  const message = el("div", "card load-error", "Couldn’t load this data. ");
  const button = el("button", "", "Retry");
  button.addEventListener("click", action);
  message.append(button);
  target.replaceChildren(message);
}

async function dayRows(state, day, list) {
  list.replaceChildren(el("div", "skel"));
  const rows = [];
  try {
    // Transactions arrive newest first. Stop once we pass the selected day.
    let skip = 0;
    while (list.isConnected) {
      const page = await api("transactions?month=" + day.slice(0, 7) + "&limit=200&offset=" + skip);
      rows.push(...page.items.filter(item => item.occurred_on === day));
      skip += page.items.length;
      if (!page.items.length || skip >= page.total || page.items.at(-1).occurred_on < day) break;
    }
    list.replaceChildren();
    if (!rows.length) list.append(el("p", "empty", "No transactions on this day."));
    for (const item of rows) {
      const {emoji, label} = state.categories.get(item.category);
      const line = el("div", "day-entry");
      const detail = el("div");
      detail.append(el("strong", "", item.description), el("small", "", label));
      line.append(badge(item.category, emoji), detail,
        el("b", "amount " + (item.type === "income" ? "ok" : "bad"), money(item)));
      list.append(line);
    }
  } catch {
    retry(list, () => dayRows(state, day, list));
  }
}

function showDay(state, day) {
  const body = el("div");
  const list = el("div");
  const add = el("button", "pri", "Add for this day");
  add.disabled = day > today();
  body.append(add, list);
  const title = longDate(day) + ", " + day.slice(0, 4);
  const modal = openModal(title, body);
  dayRows(state, day, list);
  add.addEventListener("click", () => {
    modal.addEventListener("close", () => {
      state.defaultDate = day;
      state.composer.hidden = false;
      state.composer.querySelector("textarea").dispatchEvent(new Event("input"));
      openModal("Add for " + title, state.composer).addEventListener("close", () => {
        state.defaultDate = undefined;
        document.querySelector("#entry-dock").append(state.composer);
      }, {once: true});
    }, {once: true});
    modal.close();
  });
}

function legend() {
  const key = el("div", "cal-leg");
  key.append(el("span", "ev-err", "− Expenses"), el("span", "ev-wk", "+ Income"));
  return key;
}

function calendar(state, range, days) {
  const grid = el("div", "cal-grid");
  for (const label of ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]) {
    grid.append(el("div", "cal-dow", label));
  }
  const now = today();
  for (let start = range.first; start <= range.last; start = offset(start, 7)) {
    const week = el("div", "cal-week");
    for (let i = 0; i < 7; i++) {
      const day = offset(start, i);
      const cell = el("button", "cal-cell");
      cell.classList.toggle("out", !day.startsWith(state.month));
      cell.classList.toggle("is-today", day === now);
      cell.append(el("span", "cal-num", String(Number(day.slice(-2)))));
      const labels = [longDate(day), day.slice(0, 4)];
      for (const [kind, cls, sign] of [["expense", "ev-err", "−"], ["income", "ev-wk", "+"]]) {
        const value = days.get(day)?.[kind + "_centavos"];
        if (!value) continue;
        cell.append(el("span", "cal-ev " + cls, sign + axisAmount(value)));
        labels.push(kind + " " + signed(kind === "income" ? value : -value));
      }
      cell.setAttribute("aria-label", labels.join(", "));
      cell.disabled = day < "0001-01-01";
      cell.addEventListener("click", () => showDay(state, day));
      week.append(cell);
    }
    grid.append(week);
  }
  return panel("Month at a glance", grid, legend());
}

function comparison(state, data) {
  const costs = rows => new Map(rows.map(row => [row.category, row.expense_centavos]));
  const current = costs(data.by_category);
  const previous = costs(data.previous.by_category);
  const list = el("ul", "breakdown");
  const categories = [...state.categories].filter(([, info]) => info.kind !== "income");
  categories.sort(([a], [b]) => (current.get(b) || 0) - (current.get(a) || 0));
  for (const [slug, info] of categories) {
    const value = current.get(slug) || 0;
    const prior = previous.get(slug);
    const share = percent(value, data.expense_centavos || 1);
    const row = el("li", "category-line");
    const label = el("span", "category-label", info.label);
    label.style.setProperty("--tone", "var(--c-" + slug + ")");
    const track = el("div", "hc-track");
    track.style.setProperty("--sc", "var(--b-" + slug + ")");
    track.style.setProperty("--fill", share);
    track.append(el("b"));
    const delta = el("small");
    if (prior) {
      const change = value - prior;
      delta.className = change > 0 ? "bad" : change < 0 ? "ok" : "";
      delta.textContent = (change > 0 ? "▲ " : change < 0 ? "▼ " : "") + percent(Math.abs(change), prior);
    }
    row.append(badge(slug, info.emoji), label, el("span", "amount", signed(-value)),
      el("small", "", share), delta, track);
    list.append(row);
  }
  return panel("Where it went", el("p", "compare-note", "Share of expenses · Change from previous period"), list);
}

function trend(items) {
  const chart = el("div", "six-months");
  chart.setAttribute("role", "group");
  chart.setAttribute("aria-label", "Monthly income and expenses");
  const peak = Math.max(1, ...items.flatMap(row => [row.income_centavos, row.expense_centavos]));
  for (const row of items) {
    const pair = el("div", "month-pair");
    pair.tabIndex = 0;
    pair.setAttribute("role", "group");
    const bars = el("div", "pair-bars");
    const lines = [monthLabel(row.month)];
    for (const [label, value] of [["Income", row.income_centavos], ["Expenses", row.expense_centavos]]) {
      const bar = el("i");
      bar.style.setProperty("--height", percent(value, peak));
      bars.append(bar);
      lines.push(label + " " + signed(label === "Income" ? value : -value));
    }
    pair.setAttribute("aria-label", lines.join(", "));
    pair.append(bars, el("span", "", shortMonth(row.month)), el("span", "hc-bar-tip", lines.join("\n")));
    chart.append(pair);
  }
  return panel("Six months", chart, legend());
}

// Compare four times each amount with interpolated quartiles to keep centavos exact.
function levels(values) {
  const sorted = values.filter(Boolean).sort((a, b) => a - b);
  function threshold(n) {
    const index = (sorted.length - 1) * n;
    const low = Math.floor(index / 4);
    const rem = index % 4;
    return sorted[low] * (4 - rem) + (sorted[low + 1] || 0) * rem;
  }
  const cuts = sorted.length ? [1, 2, 3].map(threshold) : [];
  return values.map(v => !v ? 0 : v * 4 < cuts[0] ? 1 : v * 4 <= cuts[1] ? 2 : v * 4 <= cuts[2] ? 3 : 4);
}

function rhythm(range, days) {
  const outer = el("div", "hm-outer hm-bad");
  const months = el("div", "hm-months");
  const wrap = el("div", "hm-wrap");
  const labels = [];
  const dates = [];
  for (let day = range.start; day <= range.end; day = offset(day, 1)) dates.push(day);
  const values = dates.map(day => days.get(day)?.expense_centavos || 0);
  const scale = levels(values);
  const now = today();
  const detail = el("p", "rhythm-detail", "Tap a day or use the arrow keys to see expenses.");
  wrap.setAttribute("role", "group");
  wrap.setAttribute("aria-label", "Daily expenses. Use arrow keys to move by day or week.");
  const cells = [];
  dates.forEach((day, i) => {
    if (i % 7 === 0) {
      wrap.append(el("div", "hm-col"));
      const newMonth = day.slice(-2) <= "07" && i+14 < dates.length;
      if (newMonth) labels.push({column: i/7 + 1, text: shortMonth(day.slice(0,7))});
    }
    const cell = el("span", "hm-cell" + (scale[i] ? " hm-" + scale[i] : ""));
    cell.classList.toggle("is-today", day === now);
    cell.setAttribute("role", "img");
    const label = day + " · " + signed(-values[i]);
    cell.setAttribute("aria-label", label);
    cell.tabIndex = day === range.end ? 0 : -1;
    cells.push(cell);
    cell.addEventListener("pointerenter", () => { detail.textContent = label; });
    cell.addEventListener("focus", () => {
      wrap.querySelector('[tabindex="0"]').tabIndex = -1;
      cell.tabIndex = 0;
      detail.textContent = label;
    });
    cell.addEventListener("keydown", event => {
      const step = {ArrowUp: -1, ArrowDown: 1, ArrowLeft: -7, ArrowRight: 7}[event.key];
      if (!step) return;
      event.preventDefault();
      cells[i + step]?.focus();
    });
    wrap.lastChild.append(cell);
  });
  months.style.gridTemplateColumns="repeat("+wrap.children.length+",minmax(0,1fr))";
  labels.forEach(({column,text},i)=>{
    const label=el("span","hm-m",text);
    label.style.gridColumn=column+" / "+(labels[i+1]?.column ?? -1);
    months.append(label);
  });
  outer.append(months, wrap);
  return panel("Spending rhythm", el("p", "compare-note", "26 weeks ending " + longDate(range.end)), outer, detail);
}

export async function refreshInsights(state) {
  const root = state.insights;
  const month = state.month;
  const request = ++state.request;
  if (state.masked) {
    root.replaceChildren(el("p","muted","Insights hidden. Show balances to continue."));
    return;
  }
  const range = period(month);
  const from = range.start < "0001-01-01" ? "0001-01-01" : range.start;
  const count = month < "0001-06" ? Number(month.slice(-2)) : 6;
  root.replaceChildren(el("div", "skel"));
  root.setAttribute("aria-busy", "true");
  try {
    const [summary, series, activity, monthly] = await Promise.all([
      report(state), api("trend?month=" + month + "&months=" + count),
      api("daily?from=" + from + "&to=" + range.last), api("summary?month="+month),
    ]);
    if (request !== state.request) return;
    const accounts = await state.walletReady;
    if (request !== state.request) return;
    const days = new Map(activity.items.map(row => [row.date, row]));
    root.replaceChildren(periodBar(state), dates(summary), accounts ? metrics(summary, accounts) : el("p","wide","Wallet balances unavailable."), story(state,summary),
      historyChart(state,summary), heatmap(state,summary), categories(state,summary,showPeriod), topRows(state,summary,true),
      daily(state,summary,showPeriod,true), comparison(state,summary),
      el("h2","wide","Monthly and long-term trends"), weekly(monthly), calendar(state, range, days),
      trend(series.items), rhythm(range, days));
  } catch {
    if (request === state.request) retry(root, () => refreshInsights(state));
  } finally {
    if (request === state.request) root.removeAttribute("aria-busy");
  }
}

export function insights(state) {
  state.insights = el("div", "insights overview");
  return state.insights;
}
