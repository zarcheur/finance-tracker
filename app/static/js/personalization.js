import {prefs, persist, sharePreferences} from "./preferences.js";
import {api} from "./api.js";
import {setAppearance} from "./appearance.js";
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
    category.originalEmoji ??= category.emoji;
    category.emoji=prefs.emoji[id] || category.originalEmoji;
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
  const defaults = [
    ["skin","Skin","warm"],["mode","Mode","time"],["displayName","Display name",""],
    ["avatar","Profile emoji",""],["start","Start page","#/home"],
    ["compact","Spacing",false],["large","Text size",false],["layout","Dashboard order",[]],
    ["hidden","Dashboard visibility",["trend","heat","largest"]],["walletOrder","Wallet order",[]],
    ["emoji","Category emojis",{}],["rules","Keywords and corrections",{}],["learning","Remember corrections",true]
  ];
  const row=el("div","settings-row");
  const choice=el("select","q");
  choice.setAttribute("aria-label","Preference to reset");
  for (const [key,label] of defaults) choice.add(new Option(label,key));
  const reset=el("button","","Reset");
  reset.type="button";
  reset.onclick=()=>{
    const [key,label,value]=defaults[choice.selectedIndex];
    if(!confirm("Reset "+label.toLowerCase()+" to its default? Your financial records will stay unchanged.")) return;
    if (["skin","mode"].includes(key)) setAppearance(key,value);
    else {
      prefs[key]=value;
      if (["compact","large"].includes(key)) persist();
      else sharePreferences({[key]:value});
      state.updateProfile();
      settings(state,refresh);
      state.refresh();
    }
  };
  row.append(choice,reset);
  document.querySelector("#reset-preference").replaceChildren(row);
  const wallet=field(form,"Default wallet",el("select","q"));
  wallet.add(new Option("No default",""));
  for(const w of state.wallets.filter(w=>!w.archived && w.classification==="liquid")) {
    wallet.add(new Option(w.icon+" "+w.name,w.id,false,w.default));
  }
  start.onchange=()=>{ prefs.start=start.value; sharePreferences({start:prefs.start}); };
  for(const [id,label] of [["compact","Compact spacing"],["large","Larger text"],["learning","Remember category corrections"]]){
    const check=field(id==="learning"?form:display,label,el("input"));
    check.type="checkbox";
    check.checked=Boolean(prefs[id]);
    check.setAttribute("role","switch");
    check.onchange=()=>{
      prefs[id]=check.checked;
      if(id==="learning") sharePreferences({learning:check.checked});
      else persist();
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
    if (Object.keys(rules).length>500 || Object.keys(rules).some(k=>k.length>80)) {
      error.textContent="Use up to 500 keywords of at most 80 characters each.";
      return;
    }
    Object.assign(prefs,{rules,emoji:icons});
    sharePreferences({rules,emoji:icons});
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
  });
}
