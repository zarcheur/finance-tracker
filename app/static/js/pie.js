import {amount, percent} from "./format.js";
import {el} from "./transaction-ui.js";

const ns = "http://www.w3.org/2000/svg";

function point(turn, radius) {
  const angle = turn * Math.PI * 2;
  return [100 + radius * Math.sin(angle), 100 - radius * Math.cos(angle)].join(" ");
}

function sector(start, end, single) {
  const shape = document.createElementNS(ns, single ? "circle" : "path");
  if (single) {
    shape.setAttribute("cx", 100);
    shape.setAttribute("cy", 100);
    shape.setAttribute("r", 82);
    shape.setAttribute("fill", "none");
    shape.setAttribute("stroke", "currentColor");
    shape.setAttribute("stroke-width", 28);
  } else {
    const large = end - start > 0.5 ? 1 : 0;
    shape.setAttribute("d", [
      `M${point(start, 96)} A96 96 0 ${large} 1 ${point(end, 96)}`,
      `L${point(end, 68)} A68 68 0 ${large} 0 ${point(start, 68)} Z`,
    ].join(" "));
  }
  return shape;
}

function share(value, total) {
  const label = percent(value, total);
  if (label === "0%") return "<1%";
  return label === "100%" && value < total ? ">99%" : label;
}

function breakdownRow(row, total, select) {
  const key = el("button", "breakdown-row");
  key.type = "button";
  key.onclick = () => select(row);
  key.append(el("span", "breakdown-name", row.name), el("b", "", amount(row.value)),
    el("span", "breakdown-share", share(row.value, total)));
  return key;
}

export function fundsList(rows, total, select) {
  const body = el("div", "funds-list");
  body.append(el("b", "funds-total", amount(total)),
    el("small", "", "Spendable now, excluding reserves, payables, savings and restricted funds."));
  if (!rows.length) body.append(el("p", "muted", "No spendable funds yet."));
  for (const row of rows) {
    const key = breakdownRow(row, total, select);
    const badge = el("span", "funds-icon", row.icon);
    badge.setAttribute("aria-hidden", "true");
    const track = el("span", "funds-track");
    track.style.setProperty("--share", (100 * row.value / total) + "%");
    key.prepend(badge);
    key.append(track);
    body.append(key);
  }
  return body;
}

export function expenseDonut(rows, total, select) {
  const body = el("div", "expense-body");
  const chart = el("div", "expense-ring");
  const plot = document.createElementNS(ns, "svg");
  plot.setAttribute("viewBox", "0 0 200 200");
  plot.setAttribute("aria-hidden", "true");
  const center = el("div", "ring-center");
  center.append(el("small", "", "Total"), el("b", "", amount(total)));
  chart.append(plot, center);
  const legend = el("div", "expense-list");
  body.append(chart, legend);
  if (!rows.length) {
    chart.classList.add("no-spend");
    legend.append(el("p", "muted", "No expenses in this period."));
    return body;
  }
  function highlight(index) {
    rows.forEach((_, i) => {
      plot.children[i].classList.toggle("dim", index !== null && i !== index);
      legend.children[i].classList.toggle("highlight", i === index);
    });
    const row = rows[index];
    center.firstChild.textContent = row?.name ?? "Total";
    center.lastChild.textContent = amount(row?.value ?? total);
  }
  let running = 0;
  rows.forEach((row, index) => {
    const start = running / total;
    running += row.value;
    const slice = sector(start, running / total, rows.length === 1);
    const key = breakdownRow(row, total, select);
    key.prepend(el("span", "expense-dot"));
    key.style.setProperty("--share",100*row.value/total+"%");
    slice.onclick = () => select(row);
    for (const node of [slice, key]) {
      node.style.setProperty("--slice", "var(--b-" + row.category + ")");
      node.onpointerenter = () => highlight(index);
      node.onpointerleave = () => highlight(null);
    }
    key.onfocus = () => highlight(index);
    key.onblur = () => highlight(null);
    plot.append(slice);
    legend.append(key);
  });
  return body;
}
