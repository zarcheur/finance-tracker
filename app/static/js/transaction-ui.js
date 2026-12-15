import {confirmBalances} from "./wallet-data.js";
import {transferForm, adjustment} from "./wallet-forms.js";
import {api, confirmNew} from "./api.js";
import {card} from "./composer.js";
import {today} from "./format.js";
import {openModal} from "./modal.js";
import {toast} from "./toast.js";

export function el(tag, cls = "", text = "") {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = text;
  return node;
}

export function badge(category, emoji) {
  const node = el("span", "cat-badge", emoji);
  node.setAttribute("aria-hidden", "true");
  node.style.setProperty("--sc", "var(--b-" + category + ")");
  return node;
}

export function added(state, items, message = "Transaction added", View) {
  toast(message, {View, Undo: async () => {
    const results = await Promise.allSettled(items.map(({id}) => api("transactions/" + id, "DELETE")));
    state.refresh();
    if (results.some(result => result.status === "rejected"))
      toast("Couldn’t undo all entries.", {variant: "bad"});
  }});
}

export function edit(state, item, repeating = false) {
  if (item.payable_id) {
    state.focusPayable = item.payable_id;
    state.showPaymentHistory = true;
    location.hash = "#/payables";
    return;
  }
  if (item.movement || item.type === "transfer") return transferForm(state, item.movement ?? item);
  if (item.type === "adjustment") return adjustment(state, item);
  const {id, created_at, ...fields} = item;
  const draft = {...fields, flags: {}};
  if (repeating) {
    draft.occurred_on = today();
    draft.included_in_opening = false;
    if (state.wallets.some(w => w.id === draft.wallet_id && w.archived)) draft.wallet_id = null;
  }
  const path = "transactions/" + id;
  const form = el("form", "edit");
  const actions = el("div", "actions");
  const save = el("button", "pri", "Save");
  const cancel = el("button", "", "Cancel");
  const remove = el("button", "bad", "Delete");
  cancel.type = remove.type = "button";
  if (repeating) save.textContent = "Add transaction";
  else {
    const repeat = el("button", "", "Repeat");
    repeat.type = "button";
    repeat.onclick = () => edit(state, item, true);
    actions.append(remove, repeat);
  }
  actions.append(cancel, save);
  form.append(card(draft, repeating ? "repeat" : "edit", state, () => {
    save.disabled = !draft.amount_centavos || !draft.description ||
      !draft.occurred_on || draft.occurred_on > today();
  }), actions);
  const modal = openModal(repeating ? "Repeat transaction" : "Edit transaction", form);
  cancel.addEventListener("click", () => modal.close());
  const repeatKey = repeating ? crypto.randomUUID() : null;
  async function submit(deleting) {
    if (form.inert) return;
    if (!confirmBalances(state, deleting ? [] : [draft], repeating ? null : item)) return;
    form.inert = true;
    try {
      const {flags, ...data} = draft;
      if (repeating) {
        if (!await confirmNew([data])) {
          form.inert = false;
          return;
        }
        const result = await api("transactions", "POST", {items:[data]}, repeatKey);
        if (!result) throw Error("Save could not be confirmed. Retry this draft when connected.");
        if (modal.contains(form)) modal.close();
        state.refresh(result.items.map(row => row.id));
        added(state,result.items);
        return;
      }
      await api(path, deleting ? "DELETE" : "PATCH", deleting ? undefined : data);
      if (deleting) {
        toast("Deleted", {Undo: async () => {
          await api(path + "/restore", "POST");
          state.refresh([id]);
        }});
      }
      if (form.isConnected && modal.contains(form)) modal.close();
      state.refresh([id]);
    } catch (error) {
      form.inert = false;
      let message = form.querySelector("[role=alert]");
      if (!message) {
        message = el("p", "bad");
        message.setAttribute("role", "alert");
        form.insertBefore(message, actions);
      }
      message.textContent = error.message;
    }
  }
  remove.addEventListener("click", () => submit(true));
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (!save.disabled) submit(false);
  });
}

// Keep keyboard position when a refresh replaces the edited row or removes it.
export function rowFocus(container) {
  const active = document.activeElement;
  const index = [...container.querySelectorAll(".tx-row")].indexOf(active);
  return () => {
    if (index < 0 || document.activeElement !== document.body) return;
    const rows = [...container.querySelectorAll(".tx-row")];
    const next = rows.find(row => row.dataset.id === active.dataset.id) ??
      rows[index] ?? rows.at(-1) ?? document.querySelector(".sbar input, #sentence");
    next?.focus({preventScroll: true});
  };
}
