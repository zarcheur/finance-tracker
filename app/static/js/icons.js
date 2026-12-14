const paths = {
  "search": "M17 10a7 7 0 1 1-14 0a7 7 0 1 1 14 0M15 15l6 6",
  "shield": "M12 2l9 4v5q0 7-9 11Q3 18 3 11V6z M8 12l3 3 5-6",
  "trend": "M3 17l6-6 4 4 8-10M15 5h6v6",
  "overview": "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  "exchange": "M3 7h17l-4-4 M21 17H4l4 4",
  "receipt": "M5 3h14v18l-4-2-3 2-3-2-4 2z M9 8h6 M9 12h5",
  "person": "M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2",
  "chevron-up": "M6 15l6-6 6 6",
  "settings": "M10 2h4l.6 2.5 2 .9 2.3-1.2 2 3.5-1.9 1.8v2.2l2.3 1.5-1.4 3.8-2.6-.2-1.6 1.5-.2 2.7-4 .7-1.1-2.4-2.2-.8-2.2 1.2-2.4-3.3 1.6-2.1-.5-2.2-2.3-1.4L3.6 7l2.7.1 1.6-1.7z M15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0",
  "more": "M4 12h.01M12 12h.01M20 12h.01",
  "wallet": "M20 8H4a2 2 0 010-4h14v4M2 6v12a2 2 0 002 2h16V8M21 12h-5a2 2 0 000 4h5z",
  "eye": "M2 12Q12 -3 22 12Q12 27 2 12ZM9 12a3 3 0 1 0 6 0a3 3 0 1 0 -6 0",
  "eye-off": "M3 3l18 18M2 12q3-5 5-5m4-2q6-1 11 7l-3 4m-4 2Q8 21 2 12",
  "palette": 'M12 3a9 9 0 1 0 0 18h1a2 2 0 0 0 1-3.7 1.7 1.7 0 0 1 1-3.1h3A3 3 0 0 0 21 11a9 9 0 0 0-9-8ZM7 10h.01M10 7h.01M15 7h.01M18 10h.01',
  "check": 'M4 12l5 5L20 6',
  "calendar": 'M4 5h16v16H4zM4 10h16M8 3v4m8-4v4',
  "chart": 'M3 3v18h18M7 16v-4m5 4V7m5 9v-6',
  "pencil": 'M3 21l1-6L16 3l5 5L9 20zM14 5l5 5',
  "plus": 'M12 5v14M5 12h14',
  "home": 'M3 11l9-8 9 8M5 10v10h14V10',
  "list": 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  "download": 'M12 4v12m-5-5l5 5 5-5M5 20h14',
  "logout": 'M9 4H5v16h4M16 8l4 4-4 4M20 12H9',
  "menu": 'M4 6h16M4 12h16M4 18h16',
  "x": 'M6 6l12 12M18 6L6 18',
  "trash": 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  "chevron-left": 'M15 6l-6 6 6 6',
  "chevron-right": 'M9 6l6 6-6 6',
  "sun": 'M12 8a4 4 0 1 0 .01 0ZM12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  "moon": 'M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5Z',
};

export function icon(name, size = 20) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  const attributes = {
    width: size, height: size, viewBox: "0 0 24 24", fill: "none",
    stroke: "currentColor", "stroke-width": 1.75, "stroke-linecap": "round",
    "stroke-linejoin": "round", "aria-hidden": true,
  };
  for (const [key, value] of Object.entries(attributes)) svg.setAttribute(key, value);
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", paths[name]);
  svg.append(path);
  return svg;
}
