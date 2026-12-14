import {amount, axisAmount, percent, signed} from "../format.js";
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

export function flow(data) {
  const {income_centavos: income, expense_centavos: spent} = data;
  const box = panel("Net cash flow", "flow");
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

export function categories(state, data, showPeriod) {
  const box = panel("Expenses by category", "category-box");
  const rows = data.by_category.filter(r => r.expense_centavos > 0).map(r => ({
    name: state.categories.get(r.category).label, value: r.expense_centavos, category: r.category,
  }));
  box.append(expenseDonut(rows, data.expense_centavos, row => {
    showPeriod(state, data.daily, "&category="+row.category+"&type=expense",row.name+" · "+amount(row.value));
  }));
  return box;
}

const total = days => days.reduce((sum, row) => sum + row.expense_centavos, 0);
const dateText = (day, options) => new Date(day).toLocaleDateString("en-PH", {timeZone:"UTC", ...options});
const brief = day => dateText(day, {month:"short", day:"numeric"});

export function daily(state, data, showPeriod, insights = false) {
  const days = [];
  const step = data.daily.length > 7 ? 5 : 1;
  for (let i=0;i<data.daily.length;i+=step) {
    const group=data.daily.slice(i,i+step);
    days.push({date:group[0].date,group,expense_centavos:total(group),
      income_centavos:group.reduce((sum,d)=>sum+d.income_centavos,0)});
  }
  const box = panel(step===1?"Daily spending":"Spending by date", "daily", insights ? null : "Insights", "insights");
  const max = Math.max(1, ...days.map(d => d.expense_centavos));
  const note = el("div", "daily-total");
  note.append(el("b", "", amount(total(days))), el("small", "", brief(days[0].date) + " – " + brief(data.daily.at(-1).date)+(step>1?" · 5-day groups":"")));
  const chart = el("div", "day-bars");
  for (const {date, group, income_centavos: income, expense_centavos: spent} of days) {
    const button = el("button", spent > income ? "deficit" : "surplus");
    button.title = date + (step>1?" – "+group.at(-1).date:"") + " · Income " + amount(income) + " · Spent " + amount(spent) + " · Net " + signed(income - spent);
    button.setAttribute("aria-label", button.title);
    const bar = el("i");
    bar.style.height = (spent / max * 70) + "%";
    button.append(el("span", "", axisAmount(spent)), bar,
      el("small", "", step>1?date.slice(-2):dateText(date, {weekday:"short"})));
    button.onclick = () => showPeriod(state,group);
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
