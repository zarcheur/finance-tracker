import {icon} from "./icons.js";

export function openModal(title, content) {
  const modal = document.querySelector("#modal");
  const trigger = document.activeElement;
  const heading = document.createElement("h2");
  heading.id = "modal-title";
  heading.textContent = title;
  const close = document.createElement("button");
  close.type = "button";
  close.setAttribute("aria-label", "Close");
  close.append(icon("x"));
  close.addEventListener("click", () => modal.close());
  modal.querySelector("header").replaceChildren(heading, close);
  modal.querySelector(".modal-body").replaceChildren(content);
  modal.addEventListener("close", () => {
    modal.classList.remove("show");
    modal.querySelector(".modal-body").replaceChildren();
    trigger?.focus();
  }, {once: true});
  modal.classList.add("show");
  modal.showModal();
  (modal.querySelector("input:checked, input:not([type=radio]), textarea, select") ?? close).focus();
  return modal;
}

document.querySelector("#modal")?.addEventListener("click", event => {
  if (event.target === event.currentTarget) event.currentTarget.close();
});
