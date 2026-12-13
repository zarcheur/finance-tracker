import {amount, percent} from "./format.js";
import {el} from "./transaction-ui.js";

const ns = "http://www.w3.org/2000/svg";
const palette = ["transportation", "food", "salary", "shopping", "bills", "education", "health", "entertainment", "general"];

function point(turn) {
  const angle = turn * Math.PI * 2;
  return [100 + 94 * Math.sin(angle), 100 - 94 * Math.cos(angle)].join(" ");
}

function sector(start, end, single) {
  const shape = document.createElementNS(ns, single ? "circle" : "path");
  if (single) {
    shape.setAttribute("cx", 100);
    shape.setAttribute("cy", 100);
    shape.setAttribute("r", 94);
  } else {
    const large = end - start > 0.5 ? 1 : 0;
    shape.setAttribute("d", `M100 100 L${point(start)} A94 94 0 ${large} 1 ${point(end)} Z`);
  }
  return shape;
}

export function pie(title, rows, empty) {
  const root = el("div", "pie-body");
  if (!rows) {
    const link = el("a", "", "Show balances in Wallets");
    link.href = "#/wallets";
    root.append(el("b", "pie-total", "••••"), link);
    return root;
  }
  const total = rows.reduce((sum, row) => sum + row.value, 0);
  root.append(el("b", "pie-total", amount(total)));
  if (!total) {
    root.append(el("p", "muted", empty));
    return root;
  }
  const plot = document.createElementNS(ns, "svg");
  plot.setAttribute("viewBox", "0 0 200 200");
  plot.setAttribute("aria-hidden", "true");
  const detail = el("div", "pie-detail");
  detail.setAttribute("role", "status");
  const legend = el("div", "pie-legend");
  legend.setAttribute("role", "group");
  legend.setAttribute("aria-label", title);
  const used = new Set();
  let running = 0;
  let pinned = null;
  function show(index) {
    const row = rows[index];
    detail.replaceChildren();
    if (row) {
      const share = percent(row.value, total);
      detail.append(el("strong", "", row.name), el("span", "", amount(row.value) + " · " +
        (share === "0%" ? "<1%" : share)));
    } else {
      detail.append(el("small", "", "Select a slice to see its breakdown"));
    }
    rows.forEach((_, i) => {
      plot.children[i].classList.toggle("dim", !!row && i !== index);
      legend.children[i].classList.toggle("highlight", i === index);
      legend.children[i].setAttribute("aria-pressed", String(i === pinned));
    });
  }
  rows.forEach((row, index) => {
    const start = running / total;
    running += row.value;
    const slice = sector(start, running / total, rows.length === 1);
    const key = el("button", "", row.name);
    key.type = "button";
    key.setAttribute("aria-label", row.name + ", " + amount(row.value) + " of " + amount(total));
    const color = used.has(row.color) ? palette.find(c => !used.has(c)) ?? row.color : row.color;
    used.add(color);
    for (const node of [slice, key]) {
      node.style.setProperty("--slice", "var(--b-" + color + ")");
      node.onpointerenter = event => { if (event.pointerType !== "touch") show(index); };
      node.onpointerleave = () => show(pinned);
      node.onclick = () => {
        pinned = pinned === index ? null : index;
        show(pinned);
      };
    }
    key.onfocus = () => show(index);
    key.onblur = () => show(pinned);
    plot.append(slice);
    legend.append(key);
  });
  legend.onkeydown = event => {
    if (event.key === "Escape") {
      pinned = null;
      show(null);
    }
  };
  show(null);
  root.append(plot, detail, legend);
  return root;
}
