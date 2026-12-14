import {api} from "./api.js";
import {pendingCount} from "./queue.js";

export function setupData(trigger,dialog,state) {
  const panel=dialog.querySelector("#identity-panel");
  const scroll=dialog.querySelector(".settings-scroll");
  const rail=dialog.querySelector(".settings-rail");
  const menu=dialog.querySelector(".settings-menu");
  const month=dialog.querySelector("#month-choice");
  const result=dialog.querySelector("#data-result");
  const restore=dialog.querySelector("#restore");
  let frame, previous;
  for(const time of dialog.querySelectorAll("time[data-time]")) {
    time.textContent=new Date(Number(time.dataset.time)*1000).toLocaleString("en-PH",{
      timeZone:"Asia/Manila",dateStyle:"medium",timeStyle:"short",
    });
  }
  trigger.addEventListener("click",()=>{
    month.value=state.month;
    result.textContent="";
  });
  function finish(event) {
    if(frame) {
      frame.remove();
      frame=null;
      panel.hidden=true;
      rail.inert=menu.disabled=scroll.hidden=false;
      if(dialog.open) previous?.focus({preventScroll:true});
    }
    if(event==="logout") {
      try { localStorage.removeItem("ft.entry"); localStorage.removeItem("ft.wallets"); } catch {}
      location.replace("/login");
    }
    if(event==="restored") {
      restore.reset();
      restore.closest("details").open=false;
      result.textContent="Ledger restored.";
      dialog.dispatchEvent(new Event("ledger-restored"));
    }
    if(event==="download") {
      result.textContent="Download started.";
      dialog.dispatchEvent(new Event("security-refresh"));
    }
  }
  if(panel) {
    panel.querySelector("button").onclick=()=>finish("cancel");
    dialog.addEventListener("cancel",event=>{
      if(frame){event.preventDefault();finish("cancel");}
    });
    dialog.addEventListener("close",()=>finish("cancel"));
  }
  dialog.addEventListener("close",()=>restore.reset());

  function start(action,snapshot,completed) {
    if(action==="month" && !month.reportValidity())return;
    result.textContent="";
    if(!panel) {
      const link=document.createElement("a");
      link.href=action==="backup"?"/api/backup":"/api/export.csv"+(action==="month"?"?month="+encodeURIComponent(month.value):"");
      link.download=action==="backup"?"finance-ledger.json":"transactions.csv";
      link.click();
      return;
    }
    if(frame || !dialog.open)return;
    previous=document.activeElement;
    rail.inert=menu.disabled=scroll.hidden=true;
    panel.hidden=false;
    const message=panel.querySelector("p");
    message.hidden=panel.querySelector("button").hidden=false;
    message.textContent="Loading identity confirmation…";
    const child=document.createElement("iframe");
    frame=child;
    child.title="Confirm your identity";
    child.src="/security/confirm";
    child.hidden=true;
    child.onload=()=>{
      if(frame!==child)return;
      if(!child.contentWindow.startConfirmation) {
        message.textContent="Unable to verify. Check your connection and sign-in.";
        return;
      }
      child.hidden=false;
      message.hidden=panel.querySelector("button").hidden=true;
      child.contentWindow.startConfirmation({action,month:month.value,snapshot},(event,blob)=>{
        if(frame!==child)return;
        if(event==="download") {
          const link=document.createElement("a");
          link.href=URL.createObjectURL(blob);
          link.download=action==="backup"?"finance-ledger.json":"transactions.csv";
          link.click();
          setTimeout(()=>URL.revokeObjectURL(link.href),30000);
        }
        finish(event);
        if(event==="managed")completed?.();
      });
    };
    panel.append(child);
  }
  for(const button of dialog.querySelectorAll("[data-secure]"))
    button.onclick=()=>start(button.dataset.secure);
  restore.onsubmit=async event=>{
    event.preventDefault();
    const file=dialog.querySelector("#backup-file").files[0];
    restore.inert=true;
    try {
      if(await pendingCount())throw Error("Sync pending entries before restoring.");
      if(file.size>16*1024*1024)throw Error("Choose a backup under 16 MB.");
      const data=JSON.parse(await file.text());
      if(data?.snapshot?.format!=="finance-ledger-v2")throw Error("Choose a signed 2.4 ledger backup.");
      const payload={snapshot:data.snapshot,signature:data.signature,confirm:"RESTORE"};
      if(!dialog.open || !restore.checkValidity())return;
      if(panel)start("restore",payload);
      else {
        await api("backup/restore","POST",payload);
        finish("restored");
      }
    } catch(error) {
      result.textContent=error instanceof SyntaxError?"Invalid backup file.":error.message;
    } finally {restore.inert=false;}
  };
  return start;
}
