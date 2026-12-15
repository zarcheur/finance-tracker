(() => {
  const root = document.documentElement;
  const skins = ["warm", "sage", "sakura", "classic"];
  const modes = ["light", "dark", "system", "time"];
  const valid = value => skins.includes(value?.skin) && modes.includes(value?.mode);
  function resolveMode(mode, date = new Date()) {
    if (mode === "light" || mode === "dark") return mode;
    if (mode === "system") return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    return date.getHours() >= 6 && date.getHours() < 18 ? "light" : "dark";
  }
  let initial = {skin: "warm", mode: "time"};
  try {
    const stored = JSON.parse(localStorage.getItem("ft.appearance"));
    const owner = root.dataset.scope && localStorage.getItem("ft.appearance.owner");
    if ((!owner || owner === root.dataset.scope) && valid(stored)) initial = {skin: stored.skin, mode: stored.mode};
  } catch { /* Private browsing can block storage. */ }
  const shared = JSON.parse(root.dataset.shared || "{}");
  if (skins.includes(shared.skin)) initial.skin = shared.skin;
  if (modes.includes(shared.mode)) initial.mode = shared.mode;
  root.dataset.skin = initial.skin;
  root.dataset.theme = resolveMode(initial.mode);
  window.ftTheme = {initial, skins, modes, valid, resolveMode};
})();
