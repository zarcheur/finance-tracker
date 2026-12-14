// IndexedDB commits before the UI acknowledges an offline save.
let database;
function openQueue() {
  if (!database) database = new Promise((resolve, reject) => {
    const request = indexedDB.open("finance-pending", 1);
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
const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("finance-sync") : null;

function status(text, pending = false, login = false) {
  document.querySelector("#sync-login").hidden = !login;
  message.textContent = text;
  retry.hidden = !pending || !navigator.onLine;
  message.parentElement.hidden = !text;
}

export async function enqueue(items, key = crypto.randomUUID(), transfer = false) {
  try {
    await store("readwrite", entries => entries.put({items, key, transfer, time: Date.now()}));
  } catch {
    throw new Error("Couldn’t save on this device. Keep this page open and retry when connected.");
  }
  channel?.postMessage("pending");
  sync();
}

async function send(batch, token) {
  const response = await fetch(batch.transfer ? "/api/movements" : "/api/transactions", {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(15000),
    headers: {"Content-Type": "application/json", "X-CSRF-Token": token, "Idempotency-Key": batch.key},
    body: JSON.stringify(batch.transfer ? batch.items[0] : {items: batch.items}),
  });
  if (!response.ok) return response.status;
  const data = await response.json();
  if (!Array.isArray(data.items)) throw new Error("Missing confirmation");
  await store("readwrite", entries => entries.delete(batch.key));
  return response.status;
}

async function drain() {
  clearTimeout(timer);
  const pending = await store("readonly", entries => entries.getAll());
  if (!pending.length) {
    status("");
    return;
  }
  let count = pending.reduce((sum, batch) => sum + batch.items.length, 0);
  const waiting = () => count + " pending on this device. ";
  if (!navigator.onLine) {
    status(waiting() + "Keep or reopen the app online to sync.");
    return;
  }
  status(waiting() + "Syncing…");
  let synced = 0;
  try {
    const session = await fetch("/api/sync-session", {cache: "no-store", signal: AbortSignal.timeout(15000)});
    if (session.status === 401) {
      status(waiting() + "Log in again to sync.", true, true);
      return;
    }
    if (!session.ok) throw new Error("Unavailable");
    const {csrf_token: token} = await session.json();
    for (const batch of pending.sort((a, b) => a.time - b.time)) {
      const code = await send(batch, token);
      if (code === 401 || code === 403) {
        status(waiting() + "Log in again to sync.", true, true);
        return;
      }
      if (code === 422 || code === 413) continue;
      if (code !== 200 && code !== 201) throw new Error("Unavailable");
      synced += batch.items.length;
      count -= batch.items.length;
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
    status("Device storage unavailable. Offline saving is disabled.");
  });
  return active;
}

export function setupSync(refresh) {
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
