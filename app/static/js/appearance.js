import {icon} from "./icons.js";
import {openModal} from "./modal.js";

const {initial, modes, skins, valid, resolveMode} = window.ftTheme;
export {resolveMode};

export function getAppearance() {
  return {...initial};
}

export function setAppearance(key, value, remote = false) {
  if (!["skin", "mode"].includes(key) || !valid({...initial, [key]: value})) return;
  initial[key] = value;
  try {
    const scope = document.documentElement.dataset.scope;
    if (scope) localStorage.setItem("ft.appearance.owner", scope);
    localStorage.setItem("ft.appearance", JSON.stringify(initial));
  } catch { /* Keep the choice for this page when storage is unavailable. */ }
  applyAppearance();
  for (const radio of document.querySelectorAll(".appearance-field input[name="+key+"]"))
    radio.checked = radio.value === value;
  if (!remote) document.dispatchEvent(new CustomEvent("account-change", {detail:{[key]:value}}));
}

export function applyAppearance() {
  const root = document.documentElement;
  const theme = resolveMode(initial.mode);
  root.dataset.skin = initial.skin;
  root.dataset.theme = theme;
  document.querySelector("#meta-theme").content = getComputedStyle(root).getPropertyValue("--bg").trim();
  for (const sample of document.querySelectorAll(".theme-sample")) sample.dataset.theme = theme;
  const toggle = document.querySelector("#bt");
  if (toggle) {
    toggle.replaceChildren(icon(theme === "light" ? "moon" : "sun"));
    toggle.title = theme === "light" ? "Switch to dark mode" : "Switch to light mode";
    toggle.setAttribute("aria-label", toggle.title);
  }
}

function choices(key, values) {
  const field = document.createElement("fieldset");
  field.className = "appearance-field";
  const legend = document.createElement("legend");
  legend.textContent = key === "skin" ? "Skin" : "Mode";
  const options = document.createElement("div");
  options.className = "appearance-choices";
  for (const value of values) {
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "radio";
    input.name = key;
    input.value = value;
    input.checked = initial[key] === value;
    input.addEventListener("change", () => setAppearance(key, value));
    const preview = () => {
      const root = document.documentElement;
      root.dataset.skin = key === "skin" ? value : initial.skin;
      root.dataset.theme = resolveMode(key === "mode" ? value : initial.mode);
    };
    label.onpointerenter = event => { if (event.pointerType === "mouse") preview(); };
    label.onpointerleave = applyAppearance;
    input.onfocus = preview;
    input.onblur = applyAppearance;
    label.append(input);
    if (key === "skin") {
      const dot = document.createElement("i");
      dot.className = "theme-sample";
      dot.dataset.skin = value;
      dot.dataset.theme = resolveMode(initial.mode);
      label.append(dot);
    }
    label.append(value === "time" ? "Time of day" : value[0].toUpperCase() + value.slice(1));
    options.append(label);
  }
  field.append(legend, options);
  return field;
}

export function appearanceControls() {
  const content = document.createDocumentFragment();
  content.append(choices("skin", skins), choices("mode", modes));
  return content;
}

export function openAppearanceDialog() {
  openModal("Appearance", appearanceControls());
}

document.addEventListener("close",applyAppearance,true);
applyAppearance();
document.querySelector("#bt")?.addEventListener("click", () => {
  setAppearance("mode", document.documentElement.dataset.theme === "dark" ? "light" : "dark");
});
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyAppearance);
setInterval(applyAppearance, 300000);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) applyAppearance();
});
