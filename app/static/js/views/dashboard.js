import {amount, axisAmount, monthLabel, percent, shiftMonth, signed, today} from "../format.js";
import {el} from "../transaction-ui.js";
import {expenseDonut} from "../pie.js";

export function panel(title, cls = "", link, route) {
  const node = el("section", "home-panel " + cls);
  const head = el("div", "dash-head");
  head.append(el("h2", "", title));
  if (link) {
    const a = el("a", "dash-link", link + " →");
    a.href = "#/" + route;
    head.append(a);
  }
  node.append(head);
  return node;
}

export function flow(data, prior = false) {
  const month = prior ? shiftMonth(data.month, -1) : data.month;
  const {income_centavos: income, expense_centavos: spent} = prior ? data.previous : data;
  const label = month === today().slice(0,7) ? "This month" : monthLabel(month);
  const box = panel(label, "flow");
  box.firstChild.append(el("small", "", "Net flow"));
  const bar = el("div", "flow-track");
  if (income + spent) {
    for (const value of [income, spent]) {
      const part = el("i");
      part.style.flexGrow = value;
      bar.append(part);
    }
  }
  const values = el("div", "flow-values");
  values.append(el("span", "ok", "Income " + amount(income)), el("span", "bad", "Spent " + amount(spent)));
  box.append(el("strong", "", signed(income - spent)), bar, values);
  return box;
}

export function categories(state, data) {
  const box = panel("Expenses by category", "category-box");
  const rows = data.by_category.filter(r => r.expense_centavos > 0).map(r => ({
    name: state.categories.get(r.category).label, value: r.expense_centavos, category: r.category,
  }));
  box.append(expenseDonut(rows, data.expense_centavos, row => {
    state.filterCategory = row.category;
    location.hash = "#/transactions";
  }));
  return box;
}

const total = days => days.reduce((sum, row) => sum + row.expense_centavos, 0);
const dateText = (day, options) => new Date(day).toLocaleDateString("en-PH", {timeZone:"UTC", ...options});
const brief = day => dateText(day, {month:"short", day:"numeric"});

export function daily(state, data, insights = false) {
  const days = data.recent_days.slice(-7);
  const box = panel("Daily spending", "daily", insights ? null : "Insights", "insights");
  const max = Math.max(1, ...days.map(d => d.expense_centavos));
  const note = el("div", "daily-total");
  note.append(el("b", "", amount(total(days))), el("small", "", brief(days[0].date) + " – " + brief(days.at(-1).date)));
  const chart = el("div", "day-bars");
  for (const {date, income_centavos: income, expense_centavos: spent} of days) {
    const button = el("button", spent > income ? "deficit" : "surplus");
    button.title = date + " · Income " + amount(income) + " · Spent " + amount(spent) + " · Net " + signed(income - spent);
    button.setAttribute("aria-label", button.title);
    const bar = el("i");
    bar.style.height = (spent / max * 70) + "%";
    button.append(el("span", "", axisAmount(spent)), bar,
      el("small", "", dateText(date, {weekday:"short"})));
    button.onclick = () => {
      state.month = date.slice(0, 7);
      state.filterDay = date;
      location.hash = "#/transactions";
    };
    chart.append(button);
  }
  const key = el("div", "chart-key");
  key.append(el("small", "surplus", "Income covered spending"), el("small", "deficit", "Spent more than received"));
  box.append(note, chart, key);
  return box;
}

export function weekly(data) {
  const days = data.recent_days;
  const box = panel("Weekly comparison", "weekly wide");
  const current = total(days.slice(-7));
  const previous = total(days.slice(0,-7));
  const peak = days.slice(-7).reduce((a,b) => a.expense_centavos >= b.expense_centavos ? a : b);
  const metrics = [["Daily average this month", amount(Math.round(total(data.daily) / data.daily.length))],
    ["Highest day · last 7 days", peak.expense_centavos ? brief(peak.date) + " · " + amount(peak.expense_centavos) : "No spending"],
    ["Last 7 days", amount(current)]];
  if (days.length === 14) {
    metrics.push(["Previous 7 days", amount(previous)], ["Change", signed(current - previous) +
      (previous ? " (" + percent(Math.abs(current - previous), previous) + ")" : "")]);
  }
  const strip = el("div", "week-strip");
  for (const [label, value] of metrics) {
    const cell = el("div");
    cell.append(el("small", "", label), el("b", "", value));
    strip.append(cell);
  }
  box.append(strip);
  return box;
}
