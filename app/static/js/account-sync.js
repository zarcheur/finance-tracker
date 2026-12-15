import {api} from "./api.js";
import {setAppearance} from "./appearance.js";
import {prefs, persist} from "./preferences.js";
import {scope} from "./offline-key.js";

const sections = ["overview","transactions","wallet","payable","insights"];
const masks = sections.map(section => section+"AmountsHidden");
const fields = ["skin","mode","displayName","avatar","privateStart",...masks];

// Bring forward only choices a browser actually has. Server-side defaults must
// not prevent a later login from the device holding the original profile.
function existingChoices() {
  const seed = {};
  for (const key of ["displayName","avatar",...masks]) if (prefs[key]) seed[key] = prefs[key];
  try {
    const appearance = JSON.parse(localStorage.getItem("ft.appearance"));
    if (window.ftTheme.valid(appearance) && [null,scope].includes(localStorage.getItem("ft.appearance.owner"))) {
      seed.skin = appearance.skin;
      seed.mode = appearance.mode;
    }
    if (localStorage.getItem("ft.private-start") === "true") seed.privateStart = true;
  } catch { /* Local storage is optional. */ }
  return seed;
}

export function setupAccountSync(state) {
  const root = document.documentElement;
  const shared = JSON.parse(root.dataset.shared);
  delete root.dataset.shared;
  const seed = prefs.importedPreferences ? {} : existingChoices();
  const pending = prefs.pendingPreferences ||= {};
  const status = document.querySelector("#preference-sync");
  const message = "Theme, profile and amount visibility sync across your devices.";
  let running = false;
  let again = false;

  function apply(values, first = false) {
    let profile = false, refresh = false, changed = false;
    for (const key of fields) {
      if (!(key in values) || (!first && (key in pending || shared[key] === values[key]))) continue;
      const value = values[key];
      if (!first) shared[key] = value;
      if (key === "skin" || key === "mode") {
        setAppearance(key, value, true);
        continue;
      }
      if (prefs[key] === value) continue;
      prefs[key] = value;
      changed = true;
      if (key === "privateStart") {
        const input = document.querySelector("#private-start");
        if (input) input.checked = value;
      }
      if (key === "avatar" || key === "displayName") profile = true;
      if (key === state.privacyField) refresh = true;
    }
    if (first) return;
    if (changed) persist();
    if (profile) state.updateProfile();
    if (refresh) state.refreshPrivacy();
  }

  apply({...seed,...shared,...pending}, true);
  for (const key of Object.keys(seed)) if (key in shared || key in pending) delete seed[key];
  function report() {
    const waiting = Object.keys(pending).length || Object.keys(seed).length;
    const text = waiting ? (navigator.onLine ? "Syncing preferences…" : "Offline. Changes will sync when connected.") : message;
    if (status.textContent !== text) status.textContent = text;
  }
  async function sync(pull = true) {
    if (running) { again = true; return; }
    if (!navigator.onLine || root.hidden) return report();
    running = true;
    try {
      const edits = {...pending};
      const saving = Object.keys(edits).length > 0;
      const importing = !saving && Object.keys(seed).length > 0;
      if (!saving && !importing && !pull) return;
      const result = saving ? await api("preferences","PATCH",edits) :
        importing ? await api("preferences","POST",seed) : await api("preferences");
      for (const [key,value] of Object.entries(edits)) {
        if (pending[key] === value) delete pending[key];
      }
      for (const key of Object.keys(result)) delete seed[key];
      apply(result);
      if (saving || importing || !prefs.importedPreferences) {
        prefs.importedPreferences = !Object.keys(seed).length;
        if (prefs.importedPreferences && "privateStart" in result) {
          try { localStorage.removeItem("ft.private-start"); } catch { /* Storage disabled. */ }
        }
        persist();
      }
      report();
      if (saving && Object.keys(seed).length) again = true;
    } catch {
      status.textContent = "Couldn’t sync preferences. Retrying automatically.";
    } finally {
      running = false;
      if (again) { again = false; sync(); }
    }
  }
  document.addEventListener("account-change", ({detail}) => {
    for (const key of fields) if (Object.hasOwn(detail,key)) {
      pending[key] = detail[key];
      delete seed[key];
    }
    persist();
    report();
    sync(false);
  });
  const resume = () => { if (!document.hidden) sync(); };
  window.addEventListener("focus", resume);
  window.addEventListener("online", resume);
  document.addEventListener("visibilitychange", resume);
  setInterval(resume, 30000);
  report();
  sync(false);
}
