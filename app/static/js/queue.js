import {scope, enabled, disableOffline, seal, captureOnly} from "./offline-key.js";
// IndexedDB commits before the UI acknowledges an offline save.
let database;
function openQueue() {
  if (!database) database = new Promise((resolve, reject) => {
    const request = indexedDB.open("finance-sealed-" + scope, 1);
    request.onupgradeneeded = () => request.result.createObjectStore("entries", {keyPath: "key"});
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return database;
}

async function store(mode, operation) {
  const db = await openQueue();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction("entries", mode);
    const request = operation(transaction.objectStore("entries"));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error);
  });
}

const message = document.querySelector("#sync-status");
const retry = document.querySelector("#sync-retry");
let active;
let refreshed;
let timer;
const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("finance-sync-" + scope) : null;

function status(text, pending = false, login = false, phase = pending ? "failed" : "ok") {
  document.dispatchEvent(new CustomEvent("queue-status",{detail:phase}));
  document.querySelector("#sync-login").hidden = !login;
  message.textContent = text;
  retry.hidden = !pending || !navigator.onLine;
  message.parentElement.hidden = !text;
}

export async function enqueue(items, key = crypto.randomUUID(), transfer = false) {
  try {
    const kind = transfer ? "movements" : "transactions";
    const envelope = await seal(transfer ? items[0] : {items}, kind, key);
    if (!enabled() && !captureOnly()) throw Error("Session changed");
    await store("readwrite", entries => entries.put({envelope, key, kind, count:items.length, time:Date.now()}));
  } catch {
    throw new Error("Couldn’t save on this device. Keep this page open and retry when connected.");
  }
  channel?.postMessage("pending");
  sync();
}

async function send(batch, token) {
  if (!enabled() || !["movements","transactions"].includes(batch.kind)) return 403;
  const response = await fetch("/api/sync/" + batch.kind, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(15000),
    headers: {"Content-Type": "application/json", "X-CSRF-Token": token, "Idempotency-Key": batch.key, "X-Ledger-Scope":scope},
    body: JSON.stringify(batch.envelope),
  });
  if (!response.ok) return response.status;
  const data = await response.json();
  if (!Array.isArray(data.items)) throw new Error("Missing confirmation");
  await store("readwrite", entries => entries.delete(batch.key));
  if (batch.kind === "transactions" && data.items.length && Date.now()-batch.time < 15000)
    document.dispatchEvent(new CustomEvent("entries-saved",{detail:data.items}));
  return response.status;
}

async function drain() {
  clearTimeout(timer);
  if (!enabled()) {
    if (captureOnly() && await pendingCount())
      return status("Saved on this device. Sign in online to sync.", false, navigator.onLine, "pending");
    return status("");
  }
  const pending = await store("readonly", entries => entries.getAll());
  if (!pending.length) {
    status("");
    return;
  }
  let count = pending.reduce((sum, batch) => sum + batch.count, 0);
  const waiting = () => count + " pending on this device. ";
  if (!navigator.onLine) {
    status(waiting() + "Keep or reopen the app online to sync.",false,false,"pending");
    return;
  }
  status(waiting() + "Syncing…",false,false,"pending");
  let synced = 0;
  try {
    const session = await fetch("/api/sync-session", {headers:{"X-Ledger-Scope":scope}, cache: "no-store", signal: AbortSignal.timeout(15000)});
    if ([401,403].includes(session.status)) {
      disableOffline();
      status(waiting() + "Log in again to sync.", true, true);
      return;
    }
    if (!session.ok) throw new Error("Unavailable");
    const {csrf_token: token} = await session.json();
    for (const batch of pending.sort((a, b) => a.time - b.time)) {
      const code = await send(batch, token);
      if (code === 401 || code === 403) {
        disableOffline();
        status(waiting() + "Log in again to sync.", true, true);
        return;
      }
      if (code === 422 || code === 413) continue;
      if (code !== 200 && code !== 201) throw new Error("Unavailable");
      synced += batch.count;
      count -= batch.count;
    }
    if (count) status(waiting() + "Some entries were rejected. Check dates, restore any archived wallets and retry.", true);
    else status("Synced " + synced + (synced === 1 ? " transaction." : " transactions."));
  } catch {
    status(waiting() + "Connection interrupted. Will retry.", true);
    timer = setTimeout(sync, 30000);
  } finally {
    if (synced) {
      refreshed?.();
      channel?.postMessage("synced");
    }
  }
}

export function sync() {
  // Serialize drains in this tab. The server handles simultaneous retries from other tabs.
  active = Promise.resolve(active).then(drain).catch(() => {
    status("Device storage unavailable. Offline saving is disabled.",false,false,"failed");
  });
  return active;
}

// Previous releases used an unscoped store. Never guess who owns those rows.
function warnLegacy() {
  const request = indexedDB.open("finance-pending");
  request.onupgradeneeded = () => request.transaction.abort();
  request.onsuccess = () => {
    const db = request.result;
    if (db.objectStoreNames.contains("entries")) {
      const count = db.transaction("entries").objectStore("entries").count();
      count.onsuccess = () => {
        if (!count.result) return;
        const warning = document.createElement("p");
        warning.textContent = "Older offline entries are paused on this device. Keep site data and sync them in the previous version with the original account.";
        message.parentElement.before(warning);
      };
    }
    db.close();
  };
}

export function setupSync(refresh) {
  try { if (scope && window.indexedDB) warnLegacy(); } catch { /* Storage disabled. */ }
  window.addEventListener("storage", event => {
    if (event.key === "ft.offline.v1" && !enabled()) {
      status("");
      if (event.newValue && JSON.parse(event.newValue).scope !== scope && document.querySelector("#app")) location.reload();
    }
  });
  refreshed = refresh;
  retry.addEventListener("click", sync);
  window.addEventListener("online", sync);
  window.addEventListener("offline", sync);
  window.addEventListener("pageshow", event => { if (event.persisted) sync(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) sync(); });
  channel?.addEventListener("message", event => {
    if (event.data === "synced") refreshed?.();
    sync();
  });
  sync();
}

export function pendingCount() {
  return store("readonly", entries => entries.count());
}
