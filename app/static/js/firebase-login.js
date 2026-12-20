import {captureReady} from "./offline-key.js";
import {icon} from "./icons.js";
import {initializeApp, initializeAuth, inMemoryPersistence, browserPopupRedirectResolver,
  GoogleAuthProvider, signInWithEmailAndPassword, signInWithPopup, linkWithPopup,
  signOut, sendEmailVerification, sendPasswordResetEmail} from "../vendor/firebase-13.5.0.js";

const captureLink = document.querySelector("#capture-link");
if (captureLink) captureLink.hidden = !captureReady();
const byId = id => document.getElementById(id);
const form = byId("sign-in");
const email = byId("email");
const password = byId("password");
const message = byId("message");
const verify = byId("verify");
const auth = initializeAuth(initializeApp(JSON.parse(form.dataset.web)), {
  persistence: inMemoryPersistence, popupRedirectResolver: browserPopupRedirectResolver,
});
const google = new GoogleAuthProvider();
google.setCustomParameters({prompt: "select_account"});
byId("mark").append(icon("trend"));
const reveal = byId("reveal");
reveal.append(icon("eye"));
reveal.onclick = () => {
  const show = password.type === "password";
  password.type = show ? "text" : "password";
  reveal.replaceChildren(icon(show ? "eye-off" : "eye"));
  reveal.setAttribute("aria-label", show ? "Hide password" : "Show password");
};

const messages = {
  "auth/popup-closed-by-user": "Google sign-in was cancelled.",
  "auth/popup-blocked": "Allow pop-ups for this site to continue with Google.",
  "auth/unauthorized-domain": "This domain is not authorized for Google sign-in.",
  "auth/network-request-failed": "Check your connection and try again.",
  "auth/too-many-requests": "Too many requests. Try again later.",
  "auth/credential-already-in-use": "That account is already linked elsewhere.",
  "auth/account-exists-with-different-credential": "Sign in with email first to link Google.",
};
function busy(active) {
  for (const id of ["google", "submit", "forgot", "verify", "link", "skip"])
    byId(id).disabled = active;
  email.readOnly = password.readOnly = active;
}
async function run(action) {
  busy(true);
  message.textContent = "Please wait…";
  try {
    await action();
  } catch (err) {
    message.textContent = messages[err.code] || "Could not complete sign-in. Check your details and try again.";
  } finally {
    busy(false);
  }
}
async function enter() {
  await signOut(auth);
  location.replace("/");
}
async function exchange(result) {
  const user = result.user;
  password.value = "";
  let idle = 300;
  try { idle = Number(localStorage.getItem("ft.idle") ?? 300); } catch {}
  if (![60,300,900,1800,0].includes(idle)) idle = 300;
  const response = await fetch("/login", {
    method: "POST",
    headers: {"Content-Type": "application/json",
      "X-CSRF-Token": document.querySelector('meta[name="csrf-token"]').content},
    body: JSON.stringify({idle,idToken: await user.getIdToken()}),
  });
  const data = await response.json();
  if (!response.ok || !data.ok) {
    message.textContent = data.error?.message || "Sign-in failed. Reload and try again.";
    if (data.error?.code === "verify_email") verify.hidden = false;
    else await signOut(auth);
    return;
  }
  try { localStorage.removeItem("ft.locked"); } catch {}
  if (!user.providerData.some(provider => provider.providerId === "google.com")) {
    document.querySelector('meta[name="csrf-token"]').content = data.csrf;
    form.hidden = true;
    byId("link-options").hidden = false;
    document.querySelector(".auth-panel h1").textContent = "Link Google?";
    document.querySelector(".auth-panel p").textContent = "You’re signed in with email.";
    message.textContent = "";
    return;
  }
  await enter();
}
form.onsubmit = event => {
  event.preventDefault();
  if (byId("submit").disabled) return;
  verify.hidden = true;
  run(async () => exchange(await signInWithEmailAndPassword(auth, email.value.trim(), password.value)));
};
byId("google").onclick = () => {
  verify.hidden = true;
  run(async () => exchange(await signInWithPopup(auth, google)));
};
byId("link").onclick = () => run(async () => {
  const result = await linkWithPopup(auth.currentUser, google);
  await result.user.getIdToken(true);
  await exchange(result);
});
byId("skip").onclick = () => run(enter);
verify.onclick = () => run(async () => {
  await sendEmailVerification(auth.currentUser);
  verify.hidden = true;
  await signOut(auth);
  message.textContent = "Check your inbox, verify your email, then sign in again.";
});
byId("forgot").onclick = () => {
  if (!email.reportValidity()) return;
  run(async () => {
    try {
      await sendPasswordResetEmail(auth, email.value.trim());
    } catch (err) {
      if (err.code !== "auth/user-not-found") throw err;
    }
    message.textContent = "If this account exists, check your inbox for a reset link.";
  });
};
message.textContent = "";
busy(false);
