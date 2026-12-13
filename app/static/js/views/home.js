import {api} from "../api.js";
import {el} from "../transaction-ui.js";
import {amount, money, monthLabel, shortMonth, signed} from "../format.js";
import {toast} from "../toast.js";

function tone(value) {
  return value > 0 ? "ok" : value < 0 ? "bad" : "";
}

function summary(data) {
  const strip = el("div", "home-summary");
  for (const [label, value, color] of [
    ["Monthly net", signed(data.net_centavos), tone(data.net_centavos)],
    ["Income", amount(data.income_centavos), ""],
    ["Expenses", amount(data.expense_centavos), ""],
    ["All-time net", signed(data.balance_centavos), tone(data.balance_centavos)],
  ]) {
    const cell = el("div");
    cell.append(el("small", "eyebrow", label), el("b", color, value));
    strip.append(cell);
  }
  return strip;
}

function netChart(state, series) {
  const chart = el("section", "net-chart");
  const header = el("div", "net-header");
  const heading = el("div");
  heading.append(el("h3", "", "Net cash flow"), el("small", "", "Income minus expenses"));
  const ranges = el("div", "seg");
  for (const count of [6, 12]) {
    const button = el("button", count === state.netRange ? "on" : "", count + "M");
    button.setAttribute("aria-label", count + " months");
    button.setAttribute("aria-pressed", String(count === state.netRange));
    button.onclick = () => {
      state.netRange = count;
      const next = netChart(state, series);
      chart.replaceWith(next);
      next.querySelector("[aria-pressed=true]").focus({preventScroll: true});
    };
    ranges.append(button);
  }
  header.append(heading, ranges);
  chart.append(header);
  const rows = series.slice(-state.netRange);
  const values = rows.map(row => row.income_centavos - row.expense_centavos);
  const high = Math.max(0, ...values);
  const low = Math.min(0, ...values);
  const span = high - low || 1;
  const plot = el("div", "net-plot");
  plot.style.setProperty("--zero", (-low / span * 100) + "%");
  const detail = el("div", "net-detail");
  detail.setAttribute("aria-live", "polite");
  rows.forEach((row, index) => {
    const value = values[index];
    const title = monthLabel(row.month);
    const button = el("button", "net-row");
    button.setAttribute("aria-label", title + " net " + signed(value));
    const track = el("span", "net-track");
    const bar = el("span", "net-bar " + tone(value));
    bar.style.setProperty("--start", ((Math.min(0, value) - low) / span * 100) + "%");
    bar.style.setProperty("--size", (Math.abs(value) / span * 100) + "%");
    track.append(bar);
    const label = shortMonth(row.month) + " ’" + row.month.slice(2, 4);
    button.append(el("span", "", label), track, el("b", tone(value), value ? signed(value) : amount(0)));
    function select() {
      for (const child of plot.children) child.setAttribute("aria-pressed", String(child === button));
      detail.replaceChildren(el("strong", "", title),
        el("span", "", "Income " + amount(row.income_centavos)),
        el("span", "", "Expenses " + amount(row.expense_centavos)));
    }
    button.onclick = select;
    plot.append(button);
    if (index === rows.length - 1) select();
  });
  chart.append(plot, detail);
  return chart;
}

export async function refreshHome(state) {
  if (state.route !== "#/home") return;
  const request = ++state.request;
  const month = state.month;
  const target = state.overview;
  target.setAttribute("aria-busy", "true");
  if (target.dataset.month !== month) target.replaceChildren(el("div", "skel"));
  try {
    const count = month < "0001-12" ? Number(month.slice(-2)) : 12;
    const [data, series] = await Promise.all([
      api("summary?month=" + month), api("trend?month=" + month + "&months=" + count),
    ]);
    if (request !== state.request) return;
    target.dataset.month = month;
    const heading = el("div", "today");
    heading.append(el("div", "eyebrow", "Monthly overview"), el("h2", "", monthLabel(month)));
    target.replaceChildren(heading, summary(data), netChart(state, series.items));
  } catch {
    if (request !== state.request) return;
    const error = el("div", "load-error", "Couldn’t load your overview. ");
    const retry = el("button", "", "Retry");
    retry.onclick = () => refreshHome(state);
    error.append(retry);
    target.replaceChildren(error);
  } finally {
    if (request === state.request) target.removeAttribute("aria-busy");
  }
}

export function home(state) {
  state.netRange ??= 6;
  state.overview = el("div");
  state.overview.id = "hc";
  refreshHome(state);
  return state.overview;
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
