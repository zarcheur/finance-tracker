// The cached shell only needs the public key. Decryption stays on the server.
const marker = "ft.offline.v1";
const app = document.querySelector("#app[data-offline]");
const capture = "ft.expense-capture.v1";
function read(key = marker) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}
const ledger = app ? JSON.parse(app.dataset.offline) : read() || read(capture);
export const scope = ledger?.scope;
const lock = document.querySelector("#settings-lock")?.dataset;
const session = lock?.session || (app ? "local" : ledger?.session);
let wallets = [];
if (app) {
  try {
    localStorage.removeItem("ft.entry");
    localStorage.removeItem("ft.wallets");
    const old = read();
    const saved = read(capture);
    if (saved && (saved.scope !== scope || !lock || !(Number(lock.remembered) > Number(lock.now))))
      localStorage.removeItem(capture);
    const expires = lock && Number(lock.idle) ? Math.min(+lock.expires, +lock.active + Number(lock.idle)) : lock?.expires;
    const until = Date.now() + (lock ? (expires - lock.now)*1000 : 86400000);
    localStorage.setItem(marker, JSON.stringify({...ledger, session,
      until, wallets:old?.scope === scope ? old.wallets : []}));
  } catch { /* Online tracking remains available. */ }
}

// This marker contains only the public encryption key, scope and expiry.
// It never authenticates a user, unlocks wallets or authorizes queue delivery.
export function captureReady() {
  const saved = read(capture);
  return Boolean(scope && crypto.subtle && saved?.scope === scope &&
    saved.point === ledger.point && saved.until > Date.now());
}
export function setCapture(until) {
  if (!until) {
    if (read(capture)?.scope === scope) localStorage.removeItem(capture);
    return;
  }
  if (!app || !lock || !enabled() || !Number.isFinite(until) || until <= Date.now())
    throw Error("Remember this browser first.");
  localStorage.setItem(capture, JSON.stringify({scope, point:ledger.point, until}));
}
export function captureOnly() {
  return !app && !enabled() && captureReady();
}
function current() {
  const value = read();
  return scope && value?.scope === scope && value.session === session ? value : null;
}
export function enabled() {
  const value = current();
  if (value && value.until <= Date.now()) disableOffline();
  return Boolean(crypto.subtle && value?.until > Date.now());
}
export function disableOffline(signOut = false) {
  if (signOut) setCapture(0);
  wallets = [];
  if (current()) localStorage.removeItem(marker);
}
function update(fields) {
  const value = current();
  if (!value) return;
  try { localStorage.setItem(marker, JSON.stringify({...value, ...fields})); } catch { disableOffline(); }
}
export function setDeadline(until) { update({until}); }

export function rememberWallets(rows) {
  wallets = rows.filter(w=>!w.archived);
  // Never cache names, balances, aliases or notes in the offline shell.
  update({wallets:wallets.map(({id, icon, opening_date, default:primary}, i) =>
    ({id, name:icon+" Wallet "+(i+1)+(primary?" (default)":""), opening_date, default:primary}))});
}
export function cachedWallets() {
  return app ? wallets : (enabled() && current()?.wallets || []);
}

const curve = {name:"ECDH", namedCurve:"P-256"};
const encode = buffer => btoa(String.fromCharCode(...new Uint8Array(buffer)));
export async function seal(data, kind, key) {
  if (!enabled() && !(captureOnly() && kind === "transactions" && data.items?.length === 1 &&
      data.items[0].type === "expense" && data.items[0].wallet_id === null))
    throw Error("Offline entry unavailable");
  const subtle = crypto.subtle;
  const peer = await subtle.importKey("raw", Uint8Array.from(atob(ledger.point), c=>c.charCodeAt(0)), curve, false, []);
  const pair = await subtle.generateKey(curve, false, ["deriveBits"]);
  const bits = await subtle.deriveBits({name:"ECDH", public:peer}, pair.privateKey, 256);
  const secret = await subtle.importKey("raw", bits, "HKDF", false, ["deriveKey"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const info = new TextEncoder().encode("ft-v1/"+scope+"/"+kind+"/"+key);
  const aes = await subtle.deriveKey({name:"HKDF",hash:"SHA-256",salt:iv,info}, secret,
    {name:"AES-GCM",length:256}, false, ["encrypt"]);
  const payload = new TextEncoder().encode(JSON.stringify(data));
  const ciphertext = await subtle.encrypt({name:"AES-GCM",iv,additionalData:info}, aes, payload);
  return {point:encode(await subtle.exportKey("raw",pair.publicKey)),iv:encode(iv),ciphertext:encode(ciphertext)};
}
