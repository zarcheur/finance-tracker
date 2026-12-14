import {appearanceControls} from "./appearance.js";
import {icon} from "./icons.js";

export function setupSettings(trigger, dialog) {
  const find = selector => dialog.querySelector(selector);
  const menu = find(".settings-menu");
  const search = find("input[type=search]");
  const scroll = find(".settings-scroll");
  const panes = [...dialog.querySelectorAll("[data-pane]")];
  const jumps = [...dialog.querySelectorAll("[data-jump]")];
  const mobile = matchMedia("(max-width: 700px)");

  function profile() {
    const name = document.querySelector("#display-name").textContent;
    for (const label of dialog.querySelectorAll(".settings-name"))
      label.textContent = name === "Set your name" ? "My profile" : name;
    for (const avatar of dialog.querySelectorAll(".settings-avatar"))
      avatar.replaceChildren(document.querySelector("#avatar").textContent || icon("person",26));
  }

  function toggleRail(open) {
    dialog.classList.toggle("browse",open);
    menu.setAttribute("aria-expanded", String(open));
    if (open) search.focus({preventScroll:true});
  }

  function filter() {
    const query = search.value.trim().toLowerCase();
    for (const button of [...panes,...jumps]) {
      const keywords = button.textContent + " " + (button.dataset.terms || "");
      button.hidden = !keywords.toLowerCase().includes(query);
    }
    const account = find('[data-pane="account"]');
    if (query && !account.hidden) for (const button of jumps) button.hidden = false;
    if (jumps.some(button=>!button.hidden)) account.hidden = false;
    find(".settings-sub").hidden = !query && !account.hasAttribute("aria-current");
    find(".settings-rail p").hidden = panes.some(button=>!button.hidden);
  }

  function select(page, jump="info") {
    for (const pane of panes) {
      if (pane.dataset.pane === page) {
        pane.setAttribute("aria-current","page");
        find("#settings-title").textContent = pane.textContent;
      } else pane.removeAttribute("aria-current");
    }
    for (const button of jumps) {
      if (button.dataset.jump === jump) button.setAttribute("aria-current","location");
      else button.removeAttribute("aria-current");
    }
    for (const panel of dialog.querySelectorAll("[data-page]")) panel.hidden = panel.dataset.page !== page;
    search.value = "";
    filter();
    toggleRail(false);
    if (mobile.matches && dialog.open) menu.focus({preventScroll:true});
    scroll.scrollTop = 0;
    if (page === "account" && jump !== "info") {
      const section = find("#settings-"+jump);
      scroll.scrollTop = section.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 12;
      section.animate([{backgroundColor:"var(--acc-soft)"},{backgroundColor:"transparent"}],600);
    }
  }

  for (const pane of panes) pane.onclick = () => select(pane.dataset.pane);
  for (const button of jumps) button.onclick = () => select("account",button.dataset.jump);
  search.oninput = filter;
  search.onkeydown = event => {
    if (event.key === "Enter") {
      event.preventDefault();
      const match = jumps.find(b=>!b.hidden && !b.parentElement.hidden) || panes.find(b=>!b.hidden);
      match?.click();
    }
  };
  trigger.addEventListener("click", () => {
    profile();
    find("#profile-editor").hidden = true;
    find("#settings-theme").replaceChildren(appearanceControls());
    select("account");
    dialog.showModal();
    find(".settings-rail").scrollTop = 0;
  });
  for (const button of dialog.querySelectorAll("[data-edit-name]")) button.onclick = () => {
    select("account");
    find("#profile-editor").hidden = false;
    find("#profile-name").focus();
  };
  find("#profile-cancel").onclick = () => {
    find("#profile-editor").reset();
    find("#profile-editor").hidden = true;
  };
  dialog.addEventListener("profile-saved",profile);
  menu.onclick = () => toggleRail(!dialog.classList.contains("browse"));
  find(".settings-close").onclick = () => dialog.close();
  dialog.onclick = event => { if (event.target === dialog) dialog.close(); };
  dialog.oncancel = event => {
    if (event.defaultPrevented) return;
    if (dialog.classList.contains("browse")) {
      event.preventDefault();
      toggleRail(false);
      menu.focus();
    }
  };
  mobile.addEventListener("change",()=>toggleRail(false));
}
