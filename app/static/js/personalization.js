import {prefs, persist, sharePreferences} from "./preferences.js";
import {api} from "./api.js";
import {pendingCount} from "./queue.js";
import {el} from "./transaction-ui.js";

function field(form, title, input) {
  const label=el("label","settings-row",title);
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
  const form=el("form","preferences-form");
  const display=document.querySelector("#display-options");
  display.replaceChildren();
  const start=field(display,"Start on",el("select","q"));
  for(const link of document.querySelectorAll("#nav a[data-tab]")) {
    start.add(new Option(link.textContent.trim(),link.hash));
  }
  start.value=prefs.start || "#/home";
  const wallet=field(form,"Default wallet",el("select","q"));
  wallet.add(new Option("No default",""));
  for(const w of state.wallets.filter(w=>!w.archived && w.classification==="liquid")) {
    wallet.add(new Option(w.icon+" "+w.name,w.id,false,w.default));
  }
  start.onchange=()=>{ prefs.start=start.value; persist(); };
  for(const [id,label] of [["compact","Compact spacing"],["large","Larger text"],["learning","Remember category corrections"]]){
    const check=field(id==="learning"?form:display,label,el("input"));
    check.type="checkbox";
    check.checked=Boolean(prefs[id]);
    check.setAttribute("role","switch");
    check.onchange=()=>{
      prefs[id]=check.checked;
      persist();
      appearance(state);
    };
  }
  const note=el("small","muted","The default wallet is shared across devices.");
  wallet.onchange=async()=>{
    if(!wallet.value)return;
    wallet.disabled=true;
    try{
      await api("wallets/"+wallet.value,"PATCH",{default:true});
      note.textContent="Default wallet saved.";
      refresh();
    }catch(e){wallet.value=wallet.dataset.saved;note.textContent=e.message;}
    finally{wallet.disabled=false;}
    wallet.dataset.saved=wallet.value;
  };
  wallet.dataset.saved=wallet.value;
  wallet.options[0].disabled=true;
  if(wallet.options.length===1) {
    wallet.disabled=true;
    note.textContent="Add a liquid wallet to choose a default.";
  }
  wallet.parentElement.after(note);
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
  const error=el("small","wide");
  details.append(el("button","pri","Save categories"));
  error.setAttribute("role","status");
  form.append(details,error);
  document.querySelector("#settings-preferences").replaceChildren(form);
  form.onsubmit=async event=>{
    event.preventDefault();
    const rules=Object.create(null),icons={};
    for(const [id,{emoji,words}] of edits) {
      icons[id]=emoji.value.trim() || state.categories.get(id).emoji;
      for(const word of words.value.toLowerCase().split(",").map(w=>w.trim()).filter(Boolean)) {
        if(rules[word] && rules[word]!==id){
          error.classList.add("bad");
          error.textContent="Choose one category for "+word;
          return;
        }
        rules[word]=id;
      }
    }
    Object.assign(prefs,{rules,emoji:icons});
    persist();
    appearance(state);
    details.open=false;
    error.classList.remove("bad");
    error.textContent="Categories saved.";
    refresh();
  };
}

export function personalize(state, refresh, setName) {
  appearance(state);
  if(!location.hash && prefs.start && [...document.querySelectorAll("#nav a[data-tab]")].some(a=>a.hash===prefs.start))
    history.replaceState(null,"",prefs.start);
  const editor=document.querySelector("#profile-editor");
  const name=document.querySelector("#profile-name");
  const emoji=document.querySelector("#profile-emoji");
  const message=editor.querySelector("small");
  state.updateProfile = () => {
    appearance(state);
    setName(prefs.displayName || "");
    if (editor.hidden) {
      name.defaultValue = prefs.displayName || "";
      emoji.defaultValue = prefs.avatar || "";
      editor.reset();
    }
    editor.dispatchEvent(new Event("profile-saved",{bubbles:true}));
  };
  editor.onsubmit=event=>{
    event.preventDefault();
    const edits = {};
    if (name.value.trim() !== name.defaultValue) edits.displayName = name.value.trim();
    if (emoji.value.trim() !== emoji.defaultValue) edits.avatar = emoji.value.trim();
    Object.assign(prefs, edits);
    if (Object.keys(edits).length) sharePreferences(edits);
    editor.hidden=true;
    state.updateProfile();
  };
  document.querySelector("#more-toggle").addEventListener("click",async()=>{
    settings(state,refresh);
    message.textContent="";
    name.defaultValue=prefs.displayName || "";
    emoji.defaultValue=prefs.avatar || "";
    editor.reset();
    const sync=document.querySelector("#sync-info");
    try {
      const count=await pendingCount();
      sync.textContent=(navigator.onLine?"Online":"Offline")+" · "+(count?count+" pending batches":"No pending entries");
    } catch {sync.textContent="Sync status unavailable.";}
  });
}
