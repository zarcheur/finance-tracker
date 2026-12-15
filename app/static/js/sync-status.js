import {scope} from "./offline-key.js";
import {sync as drain} from "./queue.js";

export function setupSyncStatus(pull,refresh) {
  const status = document.querySelector("#sync-info");
  const time = document.querySelector("#last-sync");
  const button = document.querySelector("#sync-now");
  const key = "ft.last-sync."+scope;
  let last;
  try { last = Number(localStorage.getItem(key)); } catch {}
  let queue = "pending", account = "pending";
  function render() {
    const failed = queue === "failed" || account === "failed";
    const pending = queue === "pending" || account === "pending";
    const phase = failed ? "failed" : pending || !navigator.onLine ? "pending" : "ok";
    if (phase === "ok") {
      last = Date.now();
      try { localStorage.setItem(key,String(last)); } catch {}
    }
    status.dataset.phase = phase;
    status.textContent = failed ? "Sync failed" : pending ? "Pending changes" :
      navigator.onLine ? "All changes synced" : "Offline";
    time.textContent = last ? "Last synced "+new Date(last).toLocaleString() : "No successful sync yet";
  }
  document.addEventListener("queue-status", event => { queue = event.detail; render(); });
  window.addEventListener("offline",render);
  button.onclick = async () => {
    button.disabled = true;
    button.textContent = "Syncing…";
    try {
      if (navigator.onLine) { account = "pending"; render(); }
      await Promise.all([drain(),pull()]);
      if (navigator.onLine) refresh();
    } finally {
      button.disabled = false;
      button.textContent = "Sync now";
    }
  };
  return phase => { account = phase; render(); };
}
