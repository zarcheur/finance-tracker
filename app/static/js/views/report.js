import {api} from "../api.js";
import {amount, signed, longDate, dayLabel} from "../format.js";
import {el} from "../transaction-ui.js";
import {openModal} from "../modal.js";
import {button, prefs, persist} from "../preferences.js";
import {transactionRow} from "./transactions.js";
import {panel} from "./dashboard.js";

export function periodBar(state, customize) {
  const bar = el("div","report-bar wide");
  const options = el("div","seg");
  const selected = prefs.period || "7";
  for (const [key,name] of [["7","7 days"],["30","30 days"],["month","Monthly"]]) {
    const choice = button(name, () => {
      prefs.period = key;
      persist();
      state.refresh();
    }, key === selected ? "on" : "");
    choice.setAttribute("aria-pressed", String(key === selected));
    options.append(choice);
  }
  bar.append(options);
  if (customize) bar.append(button("Customize",customize));
  return bar;
}

const brief = date => new Date(date).toLocaleDateString("en-PH",{month:"short",day:"numeric",timeZone:"UTC"});
export const report = state => api("report?month=" + state.month + "&period=" + (prefs.period || "7"));

export function dates(data) {
  const start = data.daily[0].date;
  const end = data.daily.at(-1).date;
  const priorEnd = new Date(start);
  priorEnd.setUTCDate(priorEnd.getUTCDate()-1);
  return el("small","muted wide",brief(start)+" – "+brief(end)+" · compared with "+
    brief(data.previous.start)+" – "+brief(priorEnd)+" · Wallets and bills are current");
}

export function story(state,data) {
  const box = panel("Financial summary","wide story",state.route==="#/home"?"Compare":null,"insights");
  const diff = data.expense_centavos-data.previous.expense_centavos;
  const changes = new Map(data.previous.by_category.map(row=>[row.category,-row.expense_centavos]));
  for(const row of data.by_category) {
    changes.set(row.category,(changes.get(row.category)||0)+row.expense_centavos);
  }
  const [slug,change]=[...changes].sort((a,b)=>Math.abs(b[1])-Math.abs(a[1]))[0] || [];
  const text=el("p");
  if(diff) {
    text.append("You spent ",el("b",diff>0?"bad":"ok",amount(Math.abs(diff))+(diff>0?" more":" less")),
      " than in the previous "+data.daily.length+" days.");
  } else text.append("Spending was unchanged.");
  if(change)text.append(" "+state.categories.get(slug).label+(change>0?" rose":" fell")+" by "+amount(Math.abs(change))+".");
  box.append(text);
  return box;
}

export async function entries(state, target, query, limit=50, hideAmounts=false) {
  const list = el("div","history report-list");
  target.append(list);
  let offset=0;
  async function more() {
    const load = button("Load more", () => { load.remove(); more(); });
    try {
      const data = await api("transactions?include_moves=1&month=all&"+query+"&limit="+limit+"&offset="+offset);
      await state.walletReady;
      if (!data.total) list.append(el("p","muted","No transactions in this period."));
      for (const item of data.items) {
        const row = transactionRow(state,item,false,hideAmounts);
        row.querySelector(".tx-detail small").prepend(dayLabel(item.occurred_on)+" · ");
        list.append(row);
      }
      offset += data.items.length;
      if (offset<data.total && limit>5) list.append(load);
    } catch {
      load.textContent="Retry loading transactions";
      list.append(load);
    }
  }
  await more();
}

export function showPeriod(state, days, query="", title="") {
  const body = el("div","period-details");
  const first=days[0].date, last=days.at(-1).date;
  const sum = key => days.reduce((s,d)=>s+d[key+"_centavos"],0);
  if (!query) body.append(el("p","", "Received "+amount(sum("income"))+" · Spent "+amount(sum("expense"))));
  openModal(title || (first===last ? longDate(first)+" · "+first.slice(0,4) : brief(first)+" – "+brief(last)),body);
  entries(state,body,"from="+first+"&to="+last+query);
}

export function topRows(state,data,largest=false) {
  const title=largest?"Largest expenses":"Recent transactions";
  const box=panel(title,"recent history");
  box.firstChild.append(button("View all →",()=>showPeriod(state,data.daily,
    largest?"&type=expense&sort=largest":"",title),"dash-link"));
  const dates="from="+data.daily[0].date+"&to="+data.daily.at(-1).date;
  entries(state,box,dates+(largest?"&type=expense&sort=largest":""),5);
  return box;
}

export function heatmap(state,{daily}) {
  const box=panel("Spending heatmap","heat-panel");
  const grid=el("div","heat-grid");
  const max=Math.max(...daily.map(d=>d.expense_centavos));
  for(const name of "SMTWTFS") grid.append(el("small","muted",name));
  for(let i=0;i<new Date(daily[0].date).getUTCDay();i++) grid.append(el("span"));
  for(const day of daily) {
    const cell=button(Number(day.date.slice(-2)),()=>showPeriod(state,[day]));
    cell.style.setProperty("--intensity",55*day.expense_centavos/(max||1)+"%");
    cell.title=longDate(day.date)+" · "+amount(day.expense_centavos);
    cell.setAttribute("aria-label",cell.title);
    grid.append(cell);
  }
  box.append(el("small","muted","Darker red means more spent. Select a day for details."),grid,
    el("small","", "Highest day · "+amount(max)));
  return box;
}

export function historyChart(state,{daily}) {
  const box=panel("Balance history","balance-chart");
  const values=daily.map(day=>day.balance);
  const min=Math.min(...values),max=Math.max(...values);
  const facts=el("div","flow-values");
  facts.append(el("b","","Active wallets · "+amount(values.at(-1))),
    el("span","","Change since "+brief(daily[0].date)+" close · "+signed(values.at(-1)-values[0])));
  const plot=el("div","balance-plot");
  const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
  svg.setAttribute("viewBox","0 0 100 100");
  svg.setAttribute("preserveAspectRatio","none");
  const points=daily.map((day,i)=>[(i+.5)*100/daily.length,max===min?50:90-80*(day.balance-min)/(max-min)]);
  const line=points.map(([x,y])=>x+" "+y).join(" L");
  for(const fill of [true,false]) {
    const path=document.createElementNS(svg.namespaceURI,"path");
    path.setAttribute("d","M"+line+(fill?" V100 H"+points[0][0]+" Z":""));
    path.setAttribute("fill",fill?"currentColor":"none");
    path.setAttribute("stroke",fill?"none":"currentColor");
    path.setAttribute("vector-effect","non-scaling-stroke");
    path.setAttribute("stroke-width","3");
    if(fill)path.setAttribute("opacity",".12");
    svg.append(path);
  }
  plot.append(svg);
  daily.forEach((day,i)=>{
    const [x,y]=points[i];
    const point=button("",()=>showPeriod(state,[day]),"plot-point");
    point.style.setProperty("--y",y+"%");
    const info=el("span","plot-tip");
    info.style.left="clamp(0px,calc("+x+"% - 92px),max(0px,100% - 184px))";
    info.style[y>50?"bottom":"top"]="53%";
    info.append(el("b","",brief(day.date)),el("span","","Received "+amount(day.income_centavos)),
      el("span","","Spent "+amount(day.expense_centavos)),el("span","","Balance "+amount(day.balance)));
    point.setAttribute("aria-label",Array.from(info.children,c=>c.textContent).join(", "));
    plot.append(point,info);
  });
  const axis=el("div","flow-values");
  axis.append(el("small","",brief(daily[0].date)),el("small","",brief(daily.at(-1).date)));
  box.append(facts,plot,axis);
  return box;
}
