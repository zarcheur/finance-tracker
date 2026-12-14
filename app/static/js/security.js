import {icon} from "./icons.js";
import {pendingCount} from "./queue.js";
import {today} from "./format.js";
import {initializeApp, initializeAuth, inMemoryPersistence, browserPopupRedirectResolver,
  GoogleAuthProvider, signInWithEmailAndPassword, signInWithPopup, linkWithPopup,
  signOut, updatePassword} from "../vendor/firebase-13.5.0.js";

const byId = id => document.getElementById(id);
const auth = initializeAuth(initializeApp(JSON.parse(document.querySelector(".center").dataset.web)), {
  persistence: inMemoryPersistence, popupRedirectResolver: browserPopupRedirectResolver,
});
const google = new GoogleAuthProvider();
google.setCustomParameters({prompt:"select_account"});
const dialog = byId("verify");
const form = byId("challenge");
const csrf = document.querySelector('meta[name="csrf-token"]').content;
const month = byId("month-choice");
month.value = new URLSearchParams(location.search).get("month") || "";
if (!month.value) month.value = today().slice(0,7);
for (const element of document.querySelectorAll("[data-symbol]")) element.prepend(icon(element.dataset.symbol));
for (const time of document.querySelectorAll("time")) {
  time.textContent = new Date(Number(time.dataset.time)*1000).toLocaleString("en-PH", {
    timeZone:"Asia/Manila",dateStyle:"medium", timeStyle:"short",
  });
}
function switchTab() {
  const tab = ["#account","#data"].includes(location.hash) ? location.hash : "#security";
  for (const panel of document.querySelectorAll(".panes section")) panel.hidden = "#" + panel.id !== tab;
  for (const link of document.querySelectorAll(".workspace nav a")) {
    if (link.hash === tab) link.setAttribute("aria-current","page");
    else link.removeAttribute("aria-current");
  }
  byId("status").textContent = "";
  window.scrollTo(0,0);
}
window.addEventListener("hashchange",switchTab);
switchTab();

const prompts = {
  password:"Confirm before setting a new password.",
  link:"Enter your password to link a Google account.",
  month:"Export transactions for the selected month.",
  all:"Export all transactions.",
  backup:"Download your full ledger, including deleted entries.",
  restore:"Replace your ledger using the selected backup.",
};
let action, stage, busy, snapshot, confirmedAt;
function reveal(input, show) {
  input.type = show ? "text" : "password";
  const button = input.nextElementSibling;
  button.replaceChildren(icon(show ? "eye-off" : "eye"));
  button.setAttribute("aria-label", show ? "Hide password" : "Show password");
}
for (const input of form.querySelectorAll("input")) {
  input.nextElementSibling.onclick = () => reveal(input, input.type === "password");
}
function display(step) {
  stage = step;
  const change = step === "password";
  byId("heading").textContent = change ? "Set password" : step === "link" ? "Link Google" : "Confirm your identity";
  byId("reason").textContent = change ? "Use at least 12 characters. You’ll sign in again after saving."
    : step === "link" ? "Choose the Google account you want to use to access your finances." : prompts[action];
  for (const input of form.querySelectorAll("input")) {
    input.disabled = input.id === "current" ? step !== "confirm" : !change;
    input.value = "";
    byId(input.id + "-field").hidden = input.disabled;
    reveal(input,false);
  }
  byId("failure").textContent = "";
  byId("submit").textContent = change ? "Save password" : step === "link" ? "Choose Google account" : "Confirm";
  if (byId("google")) byId("google").hidden = step !== "confirm";
  if (!dialog.open) dialog.showModal();
  form.querySelector("input:enabled, #submit").focus();
}
function begin(name) {
  if (name === "month" && !month.reportValidity()) return;
  action = name;
  byId("status").textContent = "";
  display("confirm");
}
for (const button of document.querySelectorAll("[data-action]")) button.onclick = () => begin(button.dataset.action);
byId("restore").onsubmit = async event => {
  event.preventDefault();
  try {
    if (await pendingCount()) throw Error("Sync pending entries before restoring.");
    const file = byId("file").files[0];
    if (file.size > 16*1024*1024) throw Error("Choose a backup under 16 MB.");
    const data = JSON.parse(await file.text());
    if (data?.snapshot?.format !== "finance-ledger-v2") throw Error("Choose a signed 2.4 ledger backup.");
    snapshot = {snapshot:data.snapshot,signature:data.signature,confirm:"RESTORE"};
    begin("restore");
  } catch (err) {
    byId("status").textContent = err instanceof SyntaxError ? "Invalid backup file." : err.message;
  }
};

async function authorized(path, user, method="GET", body) {
  const response = await fetch(path, {method, redirect:"error", headers:{
    Authorization:"Bearer " + await user.getIdToken(true), "X-CSRF-Token":csrf,
    "Content-Type":"application/json",
  },body:JSON.stringify(body)});
  if (!response.ok) {
    const data = await response.json();
    if (data.error?.code === "unauthorized") location.replace("/login");
    throw Error(data.error?.fields?.backup || data.error?.message || "Confirmation failed.");
  }
  return response;
}
async function perform(useGoogle) {
  if (stage !== "confirm" && Date.now() - confirmedAt > 90000) {
    await signOut(auth);
    display("confirm");
    throw Error("Confirmation expired. Please confirm again.");
  }
  if (stage === "password") {
    const next = byId("next").value;
    if (next.length < 12) throw Error("Use at least 12 characters.");
    if (next !== byId("repeat").value) throw Error("Passwords do not match.");
    await authorized("/api/security/confirm",auth.currentUser,"POST");
    await updatePassword(auth.currentUser,next);
    await signOut(auth);
    document.querySelector(".workspace nav form").submit();
    return;
  }
  if (stage === "link") {
    await linkWithPopup(auth.currentUser,google);
    await signOut(auth);
    document.querySelector(".workspace nav form").submit();
    return;
  }
  const {user} = useGoogle ? await signInWithPopup(auth,google)
    : await signInWithEmailAndPassword(auth,byId("email").textContent,byId("current").value);
  byId("current").value = "";
  if (action === "password" || action === "link") {
    await authorized("/api/security/confirm",user,"POST");
    confirmedAt = Date.now();
    display(action);
    return;
  }
  if (action === "restore") {
    if (await pendingCount()) throw Error("Sync pending entries before restoring.");
    await authorized("/api/backup/restore",user,"POST",snapshot);
    location.replace("/");
    return;
  }
  const backup = action === "backup";
  const query = action === "month" ? "?month=" + encodeURIComponent(month.value) : "";
  const response = await authorized(backup ? "/api/backup" : "/api/export.csv"+query,user);
  const download = document.createElement("a");
  download.href = URL.createObjectURL(await response.blob());
  download.download = backup ? "finance-ledger.json" : "transactions.csv";
  download.click();
  setTimeout(() => URL.revokeObjectURL(download.href),30000);
  dialog.close();
}
async function run(useGoogle) {
  if (busy) return;
  busy = true;
  form.inert = true;
  form.setAttribute("aria-busy","true");
  byId("failure").textContent = "";
  try {
    await perform(useGoogle);
  } catch (err) {
    const messages = {
      "auth/popup-closed-by-user":"Google sign-in cancelled.",
      "auth/popup-blocked":"Allow pop-ups for Google sign-in.",
      "auth/credential-already-in-use":"That Google account is already linked elsewhere.",
      "auth/weak-password":"Choose a stronger password.",
      "auth/too-many-requests":"Too many attempts. Try again later.",
      "auth/requires-recent-login":"Close this window and confirm your identity again.",
    };
    byId("failure").textContent = err.code ? messages[err.code] || "Check your credentials and try again." : err.message;
    if (stage === "confirm") await signOut(auth);
  } finally {
    busy = false;
    form.inert = false;
    form.removeAttribute("aria-busy");
    if (dialog.open) form.querySelector("input:enabled, #submit").focus();
  }
}
form.onsubmit = event => {event.preventDefault(); run(false);};
if (byId("google")) byId("google").onclick = () => run(true);
byId("cancel").onclick = () => dialog.close();
dialog.oncancel = event => {if (busy) event.preventDefault();};
dialog.onclose = () => {
  form.reset();
  snapshot = null;
  signOut(auth);
};
window.addEventListener("pageshow",event => {if (event.persisted) location.reload();});
