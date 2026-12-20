import {disableOffline, setDeadline, captureReady, setCapture} from "./offline-key.js";
import {prefs, sharePreferences} from "./preferences.js";
import {el} from "./transaction-ui.js";
import {api} from "./api.js";

const byId = id => document.getElementById(id);
const stamp = seconds => new Date(seconds * 1000).toLocaleString("en-PH", {
  timeZone:"Asia/Manila", dateStyle:"medium", timeStyle:"short",
});
function read(key) {
  try {return localStorage.getItem("ft."+key);} catch {return null;}
}
function write(key,value) {
  try {localStorage.setItem("ft."+key,String(value));} catch { /* Current page only. */ }
}
function row(title,detail,action,click) {
  const line=el("div","settings-row");
  const info=el("div");
  info.append(el("b","",title),el("small","",detail));
  line.append(info);
  if (action) {
    const button=el("button","",action);
    button.onclick=click;
    line.append(button);
  }
  return line;
}

export function setupAccess(trigger,dialog,confirm) {
  const panel=byId("settings-lock");
  if (!panel) return;
  const session=panel.dataset.session;
  const delay=byId("lock-delay");
  const csrf=document.querySelector('meta[name="csrf-token"]').content;
  // Express server deadlines on this device's clock, including devices with clock skew.
  const offset=Date.now()-Number(panel.dataset.now)*1000;
  const expires=Number(panel.dataset.expires)*1000+offset;
  const capture=byId("allow-capture");
  const captureStatus=byId("capture-status");
  function updateTrust(seconds) {
    const until=Number(seconds)*1000+offset;
    const trusted=Boolean(seconds && until>Date.now());
    byId("capture-options").hidden=!trusted;
    if (!trusted) { setCapture(0); captureStatus.textContent=""; }
    capture.checked=trusted && captureReady();
  }
  updateTrust(+panel.dataset.remembered);
  capture.onchange=async()=>{
    capture.disabled=true;
    try {
      if (capture.checked) {
        const ready=await navigator.serviceWorker.getRegistration();
        if (!ready?.active || ready.waiting || !await caches.match("/offline") || !window.indexedDB)
          throw Error("Close all tracker tabs, reopen online and allow site storage before trying again.");
        const current=await api("security/presence");
        if (!current.remembered_until) throw Error("Remember this browser first.");
        setCapture(current.remembered_until*1000+offset);
      } else setCapture(0);
      captureStatus.textContent=capture.checked ? "Ready for offline expenses on this browser." : "Locked entry turned off.";
    } catch (error) {
      capture.checked=captureReady();
      captureStatus.textContent=error.message;
    } finally { capture.disabled=false; }
  };
  const away=byId("lock-away");
  const privacy=byId("private-start");
  away.checked=read("lock-away")==="true";
  privacy.checked=Boolean(prefs.privateStart);
  away.onchange=()=>write("lock-away",away.checked);
  privacy.onchange=()=>{
    prefs.privateStart = privacy.checked;
    sharePreferences({privateStart:privacy.checked});
  };
  let first=true;
  try {
    first=sessionStorage.getItem("ft.start")!==session;
    sessionStorage.setItem("ft.start",session);
  } catch {}
  if (first && privacy.checked) {
    for(const area of ["overview","insights","transactions","wallet","payable"])
      prefs[area+"AmountsHidden"]=true;
  }

  let locked=false;
  let last=Number(panel.dataset.active)*1000+offset;
  let timeout=Number(delay.value);
  let lastSent=0;
  let timer;
  function conceal() {
    locked=true;
    document.documentElement.hidden=true;
    clearTimeout(timer);
    disableOffline();
  }
  async function lock() {
    if (locked) return;
    conceal();
    write("locked",session);
    try {
      await fetch("/api/security/lock",{method:"POST", keepalive:true,
        headers:{"X-CSRF-Token":csrf},signal:AbortSignal.timeout(3000)});
    } catch { /* Keep the local lock until a fresh login. */ }
    location.replace("/login");
  }
  function schedule() {
    clearTimeout(timer);
    const deadline=timeout ? Math.min(expires,last+timeout*1000) : expires;
    setDeadline(deadline);
    if (deadline<=Date.now()) return lock();
    timer=setTimeout(schedule,deadline-Date.now());
  }
  async function presence(active) {
    if (locked) return;
    try {
      const result=await api("security/presence",active?"POST":"GET");
      updateTrust(result.remembered_until);
      if (timeout!==result.idle) {
        timeout=result.idle;
        delay.value=String(timeout);
        schedule();
      }
    } catch { /* The local deadline continues during connection loss. */ }
  }
  function activity() {
    const now=Date.now();
    if (locked || now-last<1000) return;
    if (now>=expires || (timeout && now-last>=timeout*1000)) return lock();
    last=now;
    schedule();
    if (now-lastSent>=10000) {
      lastSent=now;
      write("active",session+" "+now);
      presence(true);
    }
  }
  for (const event of ["pointerdown","keydown","wheel","touchstart","pointermove"])
    document.addEventListener(event,activity,{passive:true,capture:true});
  window.addEventListener("storage",event=>{
    if (event.key==="ft.locked" && event.newValue===session) {
      conceal();
      // Wait for the lock response to clear the shared cookie before reading a new CSRF token.
      setTimeout(()=>location.replace("/login"),3200);
    }
    if (event.key==="ft.active" && event.newValue?.startsWith(session+" ")) {
      last=Date.now();
      schedule();
    }
  });
  document.addEventListener("visibilitychange",()=>{
    if (document.hidden && away.checked) lock();
    if (!document.hidden) {schedule();presence(false);}
  });
  window.addEventListener("pageshow",event=>{
    if(event.persisted){conceal(); location.reload();}
  });
  window.addEventListener("pagehide",()=>{document.documentElement.hidden=true;});
  dialog.querySelector(".settings-rail form").addEventListener("submit",()=>write("locked",session));
  setInterval(()=>{if(!document.hidden)presence(false);},45000);
  byId("lock-now").onclick=lock;
  if(read("locked")===session) lock();
  else schedule();

  function manage(action,target) {
    confirm(action,target,()=>{
      if(action==="timeout") {
        timeout=target;
        write("idle",target);
        delay.value=String(target);
        last=Date.now();
        schedule();
      }
      refresh();
    });
  }
  delay.onchange=()=>{
    const requested=Number(delay.value);
    delay.value=String(timeout);
    manage("timeout",requested);
  };
  async function refresh() {
    const status=byId("access-status");
    status.textContent="Checking sessions…";
    try {
      const data=await api("security/sessions");
      status.textContent="";
      const sorted=data.items.sort((a,b)=>Number(b.current)-Number(a.current));
      byId("device-list").replaceChildren(...sorted.map(item=>row(
        item.label+(item.current?" · This session":"")+(item.trusted?" · Remembered":""),
        "Last active "+stamp(item.active),item.current?null:"Sign out",()=>manage("revoke",item.id)
      )));
      byId("end-others").hidden=sorted.length<2;
      byId("trusted-list").replaceChildren(...data.trusted.map(item=>row(
        item.label+(item.current?" · This browser":""),"Until "+stamp(item.until),"Forget",()=>manage("forget",item.id)
      )));
      const current=data.trusted.find(item=>item.current);
      byId("remember-device").hidden=Boolean(current);
      updateTrust(current?.until);
      byId("activity-list").replaceChildren(...data.events.map(item=>row(item.event,item.label+" · "+stamp(item.at))));
    } catch {status.textContent="Unable to load security activity. Reopen Settings to retry.";}
  }
  byId("end-others").onclick=()=>manage("others");
  byId("remember-device").onclick=()=>manage("trust");
  trigger.addEventListener("click",refresh);
  dialog.addEventListener("security-refresh",refresh);
  dialog.addEventListener("ledger-restored",refresh);
}
