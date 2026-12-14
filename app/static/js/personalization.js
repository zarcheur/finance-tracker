import {prefs, persist} from "./preferences.js";
import {api} from "./api.js";
import {pendingCount} from "./queue.js";
import {el} from "./transaction-ui.js";
import {openModal} from "./modal.js";
import {toast} from "./toast.js";

function field(form, title, input) {
  const label=el("label","",title);
  label.append(input);
  form.append(label);
  return input;
}

function appearance(state) {
  document.body.classList.toggle("compact",Boolean(prefs.compact));
  document.documentElement.classList.toggle("large-type",Boolean(prefs.large));
  for(const [id,category] of state.categories) {
    if(prefs.emoji[id]) category.emoji=prefs.emoji[id];
  }
  document.querySelector("#profile svg")?.toggleAttribute("hidden", Boolean(prefs.avatar));
  document.querySelector("#avatar").textContent=prefs.avatar || "";
}

function settings(state,refresh) {
  const form=el("form","wallet-form");
  const avatar=field(form,"Profile emoji",el("input","q"));
  avatar.maxLength=12;
  avatar.value=prefs.avatar || "";
  const start=field(form,"Start on",el("select","q"));
  for(const link of document.querySelectorAll("#nav a[data-tab]")) {
    start.add(new Option(link.textContent.trim(),link.hash));
  }
  start.value=prefs.start || "#/home";
  const wallet=field(form,"Default wallet",el("select","q"));
  wallet.add(new Option("Use existing default",""));
  for(const w of state.wallets.filter(w=>!w.archived && w.classification==="liquid")) {
    wallet.add(new Option(w.icon+" "+w.name,w.id,false,w.default));
  }
  const checks={};
  for(const [id,label] of [["compact","Compact spacing"],["large","Larger text"],["learning","Remember category corrections"]]){
    const check=field(form,label,el("input"));
    check.type="checkbox";
    check.checked=Boolean(prefs[id]);
    checks[id]=check;
  }
  const details=el("details","wide");
  details.append(el("summary","","Category emojis and keywords"));
  const edits=new Map();
  for(const [id,category] of state.categories) {
    const row=el("div","arrange-row");
    const emoji=el("input","q");
    emoji.value=category.emoji;
    emoji.maxLength=12;
    emoji.setAttribute("aria-label",category.label+" emoji");
    const words=el("input","q");
    words.placeholder="Keywords, comma separated";
    words.setAttribute("aria-label",category.label+" keywords");
    words.value=Object.keys(prefs.rules).filter(k=>prefs.rules[k]===id).join(", ");
    row.append(el("span","",category.label),emoji,words);
    details.append(row);
    edits.set(id,{emoji,words});
  }
  const error=el("small","bad wide");
  form.append(details,el("small","wide muted","Preferences stay in this browser. Your default wallet is shared across devices."),error,el("button","pri wide","Save preferences"));
  const modal=openModal("Personalization",form);
  form.onsubmit=async event=>{
    event.preventDefault();
    const rules=Object.create(null),icons={};
    for(const [id,{emoji,words}] of edits) {
      icons[id]=emoji.value.trim() || state.categories.get(id).emoji;
      for(const word of words.value.toLowerCase().split(",").map(w=>w.trim()).filter(Boolean)) {
        if(rules[word] && rules[word]!==id){
          error.textContent="Choose one category for "+word;
          return;
        }
        rules[word]=id;
      }
    }
    form.inert=true;
    try{
      if(wallet.value && !state.wallets.find(w=>w.default && w.id===Number(wallet.value))) {
        await api("wallets/"+wallet.value,"PATCH",{default:true});
      }
      Object.assign(prefs,{rules,emoji:icons,start:start.value,avatar:avatar.value.trim()});
      for(const [key,check] of Object.entries(checks)) prefs[key]=check.checked;
      persist();
      appearance(state);
      modal.close();
      refresh();
    }catch(e){error.textContent=e.message;}
    finally{form.inert=false;}
  };
}

function backup() {
  const form=el("form","wallet-form");
  const download=el("a","wide dash-link","Download ledger backup (JSON)");
  download.href="/api/backup";
  download.download="finance-ledger.json";
  form.append(download,el("p","wide","Keep this file private. It contains your financial records, including deleted entries. Browser preferences and pending entries are excluded."),
    el("h3","wide","Restore a backup"),el("p","wide","This replaces the entire ledger. Download a current copy and finish syncing on all devices first. Only signed backups made with this installation’s current secret key are accepted."));
  const file=field(form,"Backup file",el("input"));
  file.type="file";
  file.accept=".json";
  file.required=true;
  const confirmText=field(form,"Type RESTORE to replace all records",el("input","q"));
  confirmText.required=true;
  confirmText.pattern="RESTORE";
  const error=el("p","bad wide");
  form.append(error,el("button","wide","Restore ledger"));
  openModal("Backup and recovery",form);
  form.onsubmit=async event=>{
    event.preventDefault();
    form.inert=true;
    try {
      if(await pendingCount()) throw Error("Sync pending entries before restoring.");
      const data=JSON.parse(await file.files[0].text());
      if(!data.snapshot?.tables?.transactions) throw Error("Choose a Finance Tracker ledger backup.");
      if(!confirm("Replace all ledger data with the backup from "+data.snapshot.created+"?"))return;
      await api("backup/restore","POST",{...data,confirm:confirmText.value});
      location.reload();
    }catch(e){error.textContent=e.message;}
    finally{form.inert=false;}
  };
}

export function personalize(state, refresh) {
  appearance(state);
  if(!location.hash && prefs.start && [...document.querySelectorAll("#nav a[data-tab]")].some(a=>a.hash===prefs.start))
    history.replaceState(null,"",prefs.start);
  document.querySelector("#personalize").onclick=()=>settings(state,refresh);
  document.querySelector("#backups").onclick=()=>state.masked?toast("Show balances to manage backups."):backup();
  document.querySelector("#changes").onclick=async()=>{
    const body=el("div");
    body.append(el("p","","Development · Custom dashboards, wallet history, transaction timelines, payment warnings and interactive reports."),
      el("p","","2.2.0 · Payables, allocations and recurring schedules."),
      el("p","","2.1.0 · Wallets, transfers and spending overview."));
    openModal("What’s new",body);
    try {
      const count=await pendingCount();
      body.prepend(el("small","muted",(navigator.onLine?"Online":"Offline")+" · "+count+" pending batches on this device"));
    }catch{toast("Sync status unavailable.");}
  };
}
