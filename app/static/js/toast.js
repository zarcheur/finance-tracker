let timeout;

export function toast(message, {Undo, View, variant = "ok"} = {}) {
  const box = document.querySelector("#toast");
  // A native dialog is above every element outside it, including fixed toasts.
  const modal = document.querySelector("#modal[open], #more-options[open]");
  if (modal) {
    modal.append(box);
    modal.addEventListener("close", () => document.body.append(box), {once: true});
  }
  clearTimeout(timeout);
  box.className = variant === "bad" ? "bad" : "ok";
  box.textContent = message;
  const hide = () => box.classList.remove("show");
  if (View) {
    const view = document.createElement("button");
    view.textContent = "View";
    view.addEventListener("click", () => {
      View();
      view.remove();
    });
    box.append(view);
  }
  if (Undo) {
    const button = document.createElement("button");
    button.textContent = "Undo";
    button.addEventListener("click", async () => {
      hide();
      try {
        await Undo();
      } catch {
        toast("Couldn’t undo this change.", {variant: "bad"});
      }
    }, {once: true});
    box.append(button);
  }
  box.classList.add("show");
  timeout = setTimeout(hide, 6000);
}
