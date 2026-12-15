import {disableOffline, scope} from "./offline-key.js";
const token = document.querySelector('meta[name="csrf-token"]').content;

export async function api(path, method = "GET", data, key) {
  let response;
  try {
    response = await fetch("/api/" + path, {
      method,
      keepalive: path === "preferences" && method !== "GET" && new Blob([JSON.stringify(data)]).size < 64000,
      signal: key || path === "preferences" ? AbortSignal.timeout(15000) : undefined,
      headers: {"Content-Type": "application/json", "X-CSRF-Token": token,
        ...(scope ? {"X-Ledger-Scope":scope} : {}),
        ...(key ? {"Idempotency-Key": key} : {})},
      body: JSON.stringify(data),
    });
  } catch {
    if (key) return null;
    throw new Error("Couldn’t reach the server. Your text is still here, try again.");
  }
  if (response.status === 401) disableOffline();
  if (key && [408, 429].includes(response.status)) return null;
  if (key && response.status >= 500) return null;
  if (response.status === 401) {
    location.assign("/login");
    throw new Error("Please log in again.");
  }
  let result;
  try {
    result = await response.json();
  } catch {
    if (key && response.ok) return null;
    throw new Error("Unexpected response. Please try again.");
  }
  if (!response.ok) {
    throw new Error(Object.values(result.error.fields ?? {})[0] ?? result.error.message);
  }
  return result;
}

export async function confirmNew(items) {
  if (!navigator.onLine) return true;
  try {
    const result = await api("duplicates","POST",{items});
    return !result.duplicate || confirm("A similar entry exists on this date. Save again?");
  } catch {
    // The offline queue remains available during a connection failure.
    return confirm("Couldn’t check for duplicates. Save anyway?");
  }
}
