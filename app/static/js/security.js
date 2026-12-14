import {icon} from "./icons.js";
import {pendingCount} from "./queue.js";
import {initializeApp, initializeAuth, inMemoryPersistence, browserPopupRedirectResolver,
  GoogleAuthProvider, signInWithEmailAndPassword, signInWithPopup, linkWithPopup,
  signOut, updatePassword} from "../vendor/firebase-13.5.0.js";

const byId = id => document.getElementById(id);
const auth = initializeAuth(initializeApp(JSON.parse(byId("verify").dataset.web)), {
  persistence: inMemoryPersistence, popupRedirectResolver: browserPopupRedirectResolver,
});
const google = new GoogleAuthProvider();
google.setCustomParameters({prompt:"select_account"});
const dialog = byId("verify");
const form = byId("challenge");
const csrf = document.querySelector('meta[name="csrf-token"]').content;
// This document isolates the Firebase SDK from the ledger page.
let month, finish;
const prompts = {
  password:"Confirm before setting a new password.",
  revoke:"Sign out the selected browser session and forget its remembered status.",
  others:"Sign out all other sessions and forget those browsers.",
  trust:"Remember this browser for 30 days. Only do this on a private device.",
  forget:"Remove this browser from the remembered list.",
  timeout:"Change your automatic lock interval.",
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

  form.querySelector("input:enabled, #submit").focus();
}
window.startConfirmation = (request, done) => {
  action = request.action;
  month = request.month;
  snapshot = request.snapshot;
  finish = done;
  display("confirm");
};

async function authorized(path, user, method="GET", body) {
  const response = await fetch(path, {method, redirect:"error", headers:{
    Authorization:"Bearer " + await user.getIdToken(true), "X-CSRF-Token":csrf,
    "Content-Type":"application/json",
  },body:JSON.stringify(body)});
  if (!response.ok) {
    const data = await response.json();
    if (data.error?.code === "unauthorized") throw Error("Session expired. Sign in again.");
    throw Error(data.error?.fields?.backup || data.error?.message || "Confirmation failed.");
  }
  return response;
}
async function reportChange(proof) {
  // Firebase may rotate credentials during the change. Use the recent pre-change proof.
  try {
    await authorized("/api/security/manage",{getIdToken:()=>proof},"POST",{action});
  } catch {
    throw Error("The sign-in method changed, but sessions could not be cleared. Sign out all other sessions.");
  }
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
    const proof = await auth.currentUser.getIdToken();
    await updatePassword(auth.currentUser,next);
    await reportChange(proof);
    await signOut(auth);
    finish("logout");
    return;
  }
  if (stage === "link") {
    const proof = await auth.currentUser.getIdToken();
    await linkWithPopup(auth.currentUser,google);
    await reportChange(proof);
    await signOut(auth);
    finish("logout");
    return;
  }
  const {user} = useGoogle ? await signInWithPopup(auth,google)
    : await signInWithEmailAndPassword(auth,dialog.dataset.email,byId("current").value);
  byId("current").value = "";
  if (action === "password" || action === "link") {
    await authorized("/api/security/confirm",user,"POST");
    confirmedAt = Date.now();
    display(action);
    return;
  }
  if (["revoke","others","trust","forget","timeout"].includes(action)) {
    await authorized("/api/security/manage",user,"POST",{action,target:snapshot});
    await signOut(auth);
    finish("managed");
    return;
  }
  if (action === "restore") {
    if (await pendingCount()) throw Error("Sync pending entries before restoring.");
    await authorized("/api/backup/restore",user,"POST",snapshot);
    finish("restored");
    return;
  }
  const backup = action === "backup";
  const query = action === "month" ? "?month=" + encodeURIComponent(month) : "";
  const response = await authorized(backup ? "/api/backup" : "/api/export.csv"+query,user);
  finish("download",await response.blob());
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
    if (dialog.isConnected) form.querySelector("input:enabled, #submit").focus();
  }
}
form.onsubmit = event => {event.preventDefault(); run(false);};
if (byId("google")) byId("google").onclick = () => run(true);
byId("cancel").onclick = () => finish("cancel");
document.addEventListener("keydown",event=>{
  if(event.key==="Escape" && !busy) {
    event.preventDefault();
    finish("cancel");
  }
});
