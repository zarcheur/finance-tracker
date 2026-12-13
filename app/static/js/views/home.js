import {api} from "../api.js";
import {el} from "../transaction-ui.js";
import {longDate, money, monthLabel, today} from "../format.js";
import {toast} from "../toast.js";

export function home(state) {
  const root = el("div");
  root.id = "hc";
  const heading = el("div", "today");
  heading.append(el("div", "eyebrow", "Today"), el("h2", "", longDate(today())));
  state.composer.hidden = false;
  root.append(heading, state.composer);
  return root;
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
