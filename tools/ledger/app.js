/* RH3D Ledger page logic. Talks to the ledger backend only through Hub.api("ledger"). */
(function(){
"use strict";
const DEFAULTS={goalMin:3000,goalTarget:4000,rates:{USD:1,CZK:21.5,EUR:0.86},
  sources:[{name:"Patreon",stable:true},{name:"Ko-fi",stable:true},{name:"Kit vendor commissions",stable:true},{name:"Affiliate links",stable:true},{name:"YouTube ads",stable:true},{name:"Sponsors",stable:false},{name:"Digital sales",stable:false},{name:"MakerWorld / Printables",stable:false},{name:"Other",stable:false}],
  expenseCats:["Parts & prototyping","Filament","Tools & equipment","Video gear","Software & subscriptions","Shipping","Giveaways","Office","Other"]};
const EVENT_KINDS=["Long video","Short / Reel","Patreon post","Live stream","Project release","Sponsor deal","Giveaway","Other"];
const MONTHS=["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const S={ready:false,sheetUrl:"",entries:[],events:[],aud:[],labels:[],links:[],labDirty:{},settings:clone(DEFAULTS),basis:"final",year:new Date().getFullYear(),cur:"USD",mode:"earned",etype:"income",editId:null,readOnly:false};
/* ---- backend: the ledger's Apps Script, called through the hub's sign-in (shared/hub.js) ---- */
const LEDGER=Hub.api("ledger");
function api(fn){const args=[].slice.call(arguments,1);return LEDGER.call(fn,...args)}
async function reload(){setSync("loading…");try{const d=await api("getAll");S.entries=d.entries||[];S.events=d.events||[];S.aud=d.aud||[];S.labels=d.labels||oldLabels(d);S.links=d.links||[];S.oldBackend=!d.labels;S.settings={...clone(DEFAULTS),...d.settings,rates:{...DEFAULTS.rates,...((d.settings||{}).rates||{})}};S.sheetUrl=d.sheetUrl||"";S.ready=true;const l=$("sheetLink");if(/^https:\/\//.test(S.sheetUrl))l.href=S.sheetUrl;setSync("saved in Google Sheets");$("banner").hidden=!S.oldBackend;if(S.oldBackend)$("banner").textContent="The ledger's Apps Script is an older version: fees, colours, reminders and links need the new Code.gs. See apps-script/ledger/README.md.";renderSetup(false);render();if(!S.editId&&!S.rateTyped)fillRate();loadPlan()}catch(e){setSync("offline");const b=$("banner");b.hidden=false;b.textContent="Could not read the Sheet: "+((e&&e.message)||"unknown error")+" Press Reload from Sheet under Setup to try again."}}
/* An Apps Script from before 3.0 sends the old Setup lists instead of labels: show those until it is updated. */
function oldLabels(d){const st=d.settings||{};const inc=(st.sources||DEFAULTS.sources).map((x,i)=>({id:"",kind:"income",name:x.name,color:"c"+(i%9+1),steady:!!x.stable,remind:0}));
  const exp=(st.expenseCats||DEFAULTS.expenseCats).map(n=>({id:"",kind:"expense",name:n,color:"",steady:false,remind:0}));
  (d.entries||[]).forEach(e=>{if(!e.src&&[...inc,...exp].some(l=>l.kind===e.type&&l.name===e.cat))e.src="old:"+e.cat});return inc.concat(exp)}
function clone(o){return JSON.parse(JSON.stringify(o))}
function esc(v){return String(v==null?"":v).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
const $=id=>document.getElementById(id);
function lsGet(k){try{return localStorage.getItem(k)}catch(e){return null}}
function lsSet(k,v){try{localStorage.setItem(k,v)}catch(e){}}
function toast(msg){const t=$("toast");t.textContent=msg;t.hidden=false;clearTimeout(toast._t);toast._t=setTimeout(()=>t.hidden=true,2400)}
function today(){const d=new Date();return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0")}
function ymOf(d){return String(d||"").slice(0,7)}
function addM(ym,k){let y=+ym.slice(0,4),m=+ym.slice(5,7)-1+k;y+=Math.floor(m/12);m=((m%12)+12)%12;return y+"-"+String(m+1).padStart(2,"0")}
function curYM(){return ymOf(today())}
function num(v){const n=parseFloat(String(v).replace(/\s/g,"").replace(",","."));return isFinite(n)?n:0}
function numOrNull(v){const t=String(v==null?"":v).trim();if(t==="")return null;const n=parseFloat(t.replace(/\s/g,"").replace(",","."));return isFinite(n)?n:null}
function r2(v){return Math.round(v*100)/100}
function fmt(usd,opt){opt=opt||{};let v=usd;let s;
  if(S.cur==="CZK"){v=usd*(S.settings.rates.CZK||1);s=Math.abs(Math.round(v)).toLocaleString("cs-CZ")+" Kč"}
  else{s="$"+(opt.cents?Math.abs(v).toFixed(2):Math.abs(Math.round(v)).toLocaleString("en-US"))}
  return (Math.round(v*100)<0?"−":"")+s}
function fmtShort(usd){let v=S.cur==="CZK"?usd*(S.settings.rates.CZK||1):usd;const a=Math.abs(v);let s=a>=1e6?(a/1e6).toFixed(1)+"M":a>=1e3?(a/1e3).toFixed(a>=1e4?0:1)+"k":Math.round(a)+"";return (v<0?"-":"")+(S.cur==="CZK"?s+" Kč":"$"+s)}
/* Income sources and expense categories live in the Sheet's Labels tab, each with a fixed id and colour. */
function labelsOf(kind){return (S.labels||[]).filter(l=>l.kind===kind)}
function labelByName(kind,name){return labelsOf(kind).find(l=>l.name===name)}
function sourceList(){return labelsOf("income").map(l=>({name:l.name,stable:!!l.steady}))}
function expenseCats(){return labelsOf("expense").map(l=>l.name)}
function isStable(name){const l=labelByName("income",name);return l?!!l.steady:false}
function colorCss(c){return /^c([1-9]|1[0-2])$/.test(c||"")?`var(--${c})`:/^#[0-9a-f]{6}$/i.test(c||"")?c:""}
function colorFor(name,kind){kind=kind||"income";const l=labelByName(kind,name);if(!l)return "var(--ref)";return colorCss(l.color)||(kind==="expense"?"var(--bad)":"var(--c8)")}
function linkFor(labelId){return labelId?(S.links||[]).find(k=>k.source===labelId):null}

/* ---------- aggregation ---------- */
function agg(){ // returns map ym -> {inc:{src:usd}, exp:{cat:usd}, incT, expT, stable}
  const M={};const g=ym=>M[ym]||(M[ym]={inc:{},exp:{},incT:0,expT:0,stable:0});
  for(const e of S.entries){const usd=+e.usd||0;
    if(e.type==="expense"){const m=g(ymOf(e.date));m.exp[e.cat]=(m.exp[e.cat]||0)+usd;m.expT+=usd;continue}
    let n=1,start=ymOf(e.date);
    if(S.mode==="earned"){n=Math.max(1,Math.min(24,parseInt(e.months)||1));start=e.period||ymOf(e.date)}
    for(let k=0;k<n;k++){const m=g(addM(start,k));const part=usd/n;m.inc[e.cat]=(m.inc[e.cat]||0)+part;m.incT+=part;if(isStable(e.cat))m.stable+=part}
  }
  return M}
function yearsWithData(M){const ys=new Set([new Date().getFullYear()]);Object.keys(M).forEach(k=>ys.add(+k.slice(0,4)));S.events.forEach(e=>ys.add(+String(e.date).slice(0,4)));return [...ys].filter(y=>y>2000).sort((a,b)=>b-a)}

/* ---------- rendering ---------- */
function render(){renderYearSelects();renderOverview();renderEntries();renderEvents();renderAudience();renderLinks();renderSetup(false)}
function renderYearSelects(){const ys=yearsWithData(agg());
  for(const id of ["yearSel","fYear"]){const el=$(id);const keep=id==="yearSel"?S.year:(el.value||S.year);el.innerHTML=ys.map(y=>`<option value="${y}">${y}</option>`).join("")+(id==="fYear"?`<option value="all">All years</option>`:"");el.value=String(keep);if(!el.value)el.value=String(ys[0])}}
function tile(lab,val,sub,meter){return `<div class="tile"><div class="lab">${esc(lab)}</div><div class="val">${esc(val)}</div>${meter!=null?`<div class="meter" aria-hidden="true"><i style="width:${Math.max(0,Math.min(100,meter)).toFixed(1)}%"></i></div>`:""}<div class="sub">${esc(sub)}</div></div>`}
function renderOverview(){
  const M=agg(),Y=S.year,set=S.settings,now=curYM();
  const months=MONTHS.map((_,i)=>Y+"-"+String(i+1).padStart(2,"0"));
  const get=ym=>M[ym]||{inc:{},exp:{},incT:0,expT:0,stable:0};
  // tiles
  const thisM=get(now);
  // The average skips last month: affiliate programs report it only at the end of this month.
  // In June it averages February, March and April.
  const last3=[2,3,4].map(k=>get(addM(now,-k)));
  const avg3=last3.reduce((s,m)=>s+m.incT,0)/3, st3=last3.reduce((s,m)=>s+m.stable,0)/3;
  const mLab=ym=>MONTHS[+ym.slice(5,7)-1];
  const avgRange=`${mLab(addM(now,-4))}–${mLab(addM(now,-2))}`;
  const yInc=months.reduce((s,m)=>s+get(m).incT,0),yExp=months.reduce((s,m)=>s+get(m).expT,0);
  const prevYInc=months.reduce((s,m)=>s+get((Y-1)+m.slice(4)).incT,0);
  const best=Object.entries(M).filter(([k])=>k.startsWith(Y+"-")).sort((a,b)=>b[1].incT-a[1].incT)[0];
  $("tiles").innerHTML=
    tile("This month so far",fmt(thisM.incT),`${Math.round(thisM.incT/set.goalMin*100)}% of the ${fmt(set.goalMin)} minimum`,thisM.incT/set.goalMin*100)+
    tile("3-month average",fmt(avg3),`${avgRange}, skipping ${mLab(addM(now,-1))} · ${avg3>=set.goalMin?"above":"below"} the minimum`,avg3/set.goalTarget*100)+
    tile("Steady income share",avg3>0?Math.round(st3/avg3*100)+"%":"–",`Steady: ${fmt(st3)} a month, ${avgRange}`,avg3>0?st3/avg3*100:0)+
    tile(Y+" income",fmt(yInc),prevYInc>0?`${yInc>=prevYInc?"+":""}${Math.round((yInc-prevYInc)/prevYInc*100)}% against ${Y-1}`:(best?`Best month: ${MONTHS[+best[0].slice(5)-1]} ${fmt(best[1].incT)}`:"No income logged yet"))+
    tile(Y+" result",fmt(yInc-yExp),`Expenses ${fmt(yExp)}`);
  renderReminders();
  $("monthlyTitle").textContent=`Monthly income in ${Y}, by source`;
  $("monthTableTitle").textContent=`${Y} month by month`;
  drawMonthly(months,get);
  drawSources(months,get,Y);
  drawYoY(M);
  drawExpenses(months,get);
  drawPatreon();
  // month table
  let tI=0,tE=0,tS=0;
  const rows=months.map((m,i)=>{const d=get(m);tI+=d.incT;tE+=d.expT;tS+=d.stable;const ev=S.events.filter(e=>ymOf(e.date)===m).length;const net=d.incT-d.expT;
    const goal=d.incT>=set.goalTarget?'<span class="pill inc">target</span>':d.incT>=set.goalMin?'<span class="pill">minimum</span>':"";
    return `<tr><td>${MONTHS[i]}</td><td class="n">${fmt(d.incT)}</td><td class="n">${fmt(d.stable)}</td><td class="n">${fmt(d.expT)}</td><td class="n ${net>=0?"pos":"neg"}">${fmt(net)}</td><td>${goal}</td><td class="n">${ev||""}</td></tr>`}).join("");
  $("monthTable").innerHTML=`<thead><tr><th>Month</th><th class="n">Income</th><th class="n">Steady</th><th class="n">Expenses</th><th class="n">Result</th><th>Goal</th><th class="n">Events</th></tr></thead><tbody>${rows}</tbody><tfoot><tr><th>Total</th><th class="n">${fmt(tI)}</th><th class="n">${fmt(tS)}</th><th class="n">${fmt(tE)}</th><th class="n">${fmt(tI-tE)}</th><th></th><th></th></tr></tfoot>`;
}
function niceStep(v){if(v<=0)return 25;const p=Math.pow(10,Math.floor(Math.log10(v)));const n=v/p;return (n<=1?1:n<=2?2:n<=5?5:10)*p}
function niceMax(v){const st=niceStep(Math.max(v,1)/4);return Math.ceil(Math.max(v,1)/st)*st}
function ticks(maxV){const st=niceStep(maxV/4);const t=[];for(let v=0;v<=maxV+1e-9;v+=st)t.push(v);return t}
function drawMonthly(months,get){
  const set=S.settings,W=760,H=320,L=52,R=16,T=28,B=34,pw=W-L-R,ph=H-T-B;
  const maxV=niceMax(Math.max(set.goalTarget*1.08,...months.map(m=>Math.max(get(m).incT,get(m).expT))));
  const y=v=>T+ph-(v/maxV)*ph, band=pw/12, bw=band*0.5;
  const srcs=sourceList().map(s=>s.name);
  const extra=new Set();months.forEach(m=>Object.keys(get(m).inc).forEach(k=>{if(!srcs.includes(k))extra.add(k)}));
  const order=[...srcs,...extra];
  let g="";
  for(const v of ticks(maxV)){g+=`<line x1="${L}" x2="${W-R}" y1="${y(v)}" y2="${y(v)}" stroke="var(--grid)"/><text x="${L-6}" y="${y(v)+4}" text-anchor="end" class="num">${esc(fmtShort(v))}</text>`}
  let bars="";
  months.forEach((m,i)=>{const d=get(m);let acc=0;const x=L+i*band+(band-bw)/2-3;
    for(const s of order){const v=d.inc[s]||0;if(v<=0)continue;const y1=y(acc+v),y0=y(acc);bars+=`<rect x="${x}" y="${y1}" width="${bw}" height="${Math.max(0.5,y0-y1)}" fill="${colorFor(s)}"><title>${esc(MONTHS[i]+" · "+s+": "+fmt(v))}</title></rect>`;acc+=v}
    if(d.expT>0){bars+=`<rect x="${x+bw+2}" y="${y(d.expT)}" width="6" height="${Math.max(0.5,y(0)-y(d.expT))}" fill="var(--bad)" fill-opacity=".55"><title>${esc(MONTHS[i]+" expenses: "+fmt(d.expT))}</title></rect>`}
    if(d.incT>0)bars+=`<text x="${x+bw/2}" y="${y(d.incT)-5}" text-anchor="middle" class="num" style="fill:var(--ink)">${esc(fmtShort(d.incT))}</text>`;
    bars+=`<text x="${L+i*band+band/2}" y="${H-14}" text-anchor="middle">${MONTHS[i]}</text>`;
    const evs=S.events.filter(e=>ymOf(e.date)===m);
    if(evs.length){const cx=L+i*band+band/2,cy=H-4;bars+=`<g><path d="M${cx-5},${cy} L${cx+5},${cy} L${cx},${cy-7} Z" fill="var(--accent)"/><title>${esc(evs.map(e=>e.date.slice(8)+". "+e.kind+": "+e.title).join("\n"))}</title><rect x="${cx-10}" y="${cy-12}" width="20" height="14" fill="transparent"/></g>`}
  });
  const goals=`<line x1="${L}" x2="${W-R}" y1="${y(set.goalMin)}" y2="${y(set.goalMin)}" stroke="var(--ref)" stroke-dasharray="4 4"/><text x="${W-R}" y="${y(set.goalMin)-4}" text-anchor="end">Minimum ${esc(fmtShort(set.goalMin))}</text><line x1="${L}" x2="${W-R}" y1="${y(set.goalTarget)}" y2="${y(set.goalTarget)}" stroke="var(--ref)" stroke-dasharray="1 4"/><text x="${W-R}" y="${y(set.goalTarget)-4}" text-anchor="end">Target ${esc(fmtShort(set.goalTarget))}</text>`;
  $("monthlyChart").innerHTML=`<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Monthly income by source with goal lines">${g}${goals}${bars}<line x1="${L}" x2="${W-R}" y1="${y(0)}" y2="${y(0)}" stroke="var(--ref)"/></svg>`;
  const used=order.filter(s=>months.some(m=>(get(m).inc[s]||0)>0));
  $("monthlyLegend").innerHTML=(used.length?used:srcs).map(s=>`<span><i style="background:${colorFor(s)}"></i>${esc(s)}${isStable(s)?"":" (spike)"}</span>`).join("")+`<span><i style="background:var(--bad);opacity:.55"></i>Expenses</span>`;
}
function hbars(items,max,colorFn,extraFn){ // items [{name,v,prev?}]
  if(!items.length)return `<div class="empty">Nothing logged for this year yet.</div>`;
  const W=380,rowH=30,L=150,R=110,H=items.length*rowH+8,pw=W-L-R;
  let s="";items.forEach((it,i)=>{const yy=4+i*rowH;const w=max>0?it.v/max*pw:0;
    s+=`<text x="${L-8}" y="${yy+15}" text-anchor="end" style="fill:var(--ink)">${esc(it.name.length>22?it.name.slice(0,21)+"…":it.name)}</text>`;
    if(it.prev!=null&&it.prev>0)s+=`<rect x="${L}" y="${yy+18}" width="${max>0?it.prev/max*pw:0}" height="3" fill="var(--ref)" fill-opacity=".6"><title>${esc("Last year: "+fmt(it.prev))}</title></rect>`;
    s+=`<rect x="${L}" y="${yy+4}" width="${Math.max(1,w)}" height="13" rx="2" fill="${colorFn(it.name)}"><title>${esc(it.name+": "+fmt(it.v))}</title></rect><text x="${L+Math.max(1,w)+6}" y="${yy+15}" class="num">${esc(extraFn(it))}</text>`});
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Bar chart">${s}</svg>`}
function drawSources(months,get,Y){
  const tot={},prev={};let sum=0;
  months.forEach(m=>{const d=get(m);for(const k in d.inc){tot[k]=(tot[k]||0)+d.inc[k];sum+=d.inc[k]}const p=get((Y-1)+m.slice(4));for(const k in p.inc)prev[k]=(prev[k]||0)+p.inc[k]});
  const items=Object.keys(tot).map(k=>({name:k,v:tot[k],prev:prev[k]||0})).sort((a,b)=>b.v-a.v);
  const max=Math.max(0,...items.map(i=>Math.max(i.v,i.prev)));
  $("sourceChart").innerHTML=hbars(items,max,colorFor,it=>`${fmtShort(it.v)} · ${sum>0?Math.round(it.v/sum*100):0}%`);
  const top=items[0];
  $("sourceNote").textContent=top&&sum>0?(top.v/sum>0.4?`${top.name} is ${Math.round(top.v/sum*100)}% of income. Above 40% means one source can swing your month.`:`No source is above 40% of income. Thin grey lines show ${Y-1}.`):"";
}
function drawExpenses(months,get){
  const tot={};months.forEach(m=>{const d=get(m);for(const k in d.exp)tot[k]=(tot[k]||0)+d.exp[k]});
  const items=Object.keys(tot).map(k=>({name:k,v:tot[k]})).sort((a,b)=>b.v-a.v);
  const sum=items.reduce((s,i)=>s+i.v,0);
  $("expChart").innerHTML=hbars(items,Math.max(0,...items.map(i=>i.v)),n=>colorFor(n,"expense"),it=>`${fmtShort(it.v)} · ${sum>0?Math.round(it.v/sum*100):0}%`).replace(/fill="var\(--bad\)"/g,'fill="var(--bad)" fill-opacity=".6"');
}
function drawYoY(M){
  const ys=yearsWithData(M).slice(0,4);const W=380,H=220,L=44,R=10,T=12,B=26,pw=W-L-R,ph=H-T-B;
  const vals=ys.map(y=>MONTHS.map((_,i)=>(M[y+"-"+String(i+1).padStart(2,"0")]||{incT:0}).incT));
  const maxV=niceMax(Math.max(S.settings.goalMin,...vals.flat()));
  const x=i=>L+i*(pw/11),y=v=>T+ph-(v/maxV)*ph;
  let s="";for(const v of ticks(maxV)){s+=`<line x1="${L}" x2="${W-R}" y1="${y(v)}" y2="${y(v)}" stroke="var(--grid)"/><text x="${L-6}" y="${y(v)+4}" text-anchor="end" class="num">${esc(fmtShort(v))}</text>`}
  MONTHS.forEach((m,i)=>{if(i%2===0)s+=`<text x="${x(i)}" y="${H-8}" text-anchor="middle">${m}</text>`});
  const now=new Date();
  ys.slice().reverse().forEach(yr=>{const idx=ys.indexOf(yr);const vs=vals[idx];const isCur=yr===S.year;const col=isCur?"var(--accent)":"var(--ref)";const op=isCur?1:Math.max(.35,1-idx*.25);
    const lim=yr===now.getFullYear()?now.getMonth():11;
    const pts=vs.slice(0,lim+1).map((v,i)=>`${x(i)},${y(v)}`).join(" ");
    s+=`<polyline points="${pts}" fill="none" stroke="${col}" stroke-opacity="${op}" stroke-width="${isCur?2.5:1.5}"/>`;
    vs.slice(0,lim+1).forEach((v,i)=>{s+=`<circle cx="${x(i)}" cy="${y(v)}" r="${isCur?3:2}" fill="${col}" fill-opacity="${op}"><title>${esc(MONTHS[i]+" "+yr+": "+fmt(v))}</title></circle>`})});
  $("yoyChart").innerHTML=`<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Monthly income compared across years">${s}</svg>`;
  $("yoyLegend").innerHTML=ys.map((yr,idx)=>`<span><i style="background:${yr===S.year?"var(--accent)":"var(--ref)"};opacity:${yr===S.year?1:Math.max(.35,1-idx*.25)}"></i>${yr}</span>`).join("");
}
function drawPatreon(){
  const rows=S.aud.filter(a=>a.patPaid!=null&&a.patPaid!=="").sort((a,b)=>a.month<b.month?-1:1).slice(-18);
  if(rows.length<1){$("patChart").innerHTML=`<div class="empty">Add a monthly snapshot in Audience to see this line.</div>`;return}
  const W=380,H=200,L=40,R=12,T=14,B=26,pw=W-L-R,ph=H-T-B;const vs=rows.map(r=>+r.patPaid);
  const lo=Math.max(0,Math.floor(Math.min(...vs)*0.9)),hi=Math.ceil(Math.max(...vs)*1.08)||1;
  const x=i=>rows.length>1?L+i*pw/(rows.length-1):L+pw/2,y=v=>T+ph-((v-lo)/(hi-lo||1))*ph;
  let s=`<line x1="${L}" x2="${W-R}" y1="${y(lo)}" y2="${y(lo)}" stroke="var(--ref)"/><text x="${L-6}" y="${y(lo)+4}" text-anchor="end" class="num">${lo}</text><text x="${L-6}" y="${y(hi)+4}" text-anchor="end" class="num">${hi}</text>`;
  s+=`<polyline points="${rows.map((r,i)=>x(i)+","+y(+r.patPaid)).join(" ")}" fill="none" stroke="var(--accent)" stroke-width="2.5"/>`;
  rows.forEach((r,i)=>{s+=`<circle cx="${x(i)}" cy="${y(+r.patPaid)}" r="3" fill="var(--accent)"><title>${esc(r.month+": "+r.patPaid+" paid members")}</title></circle>`;if(i===0||i===rows.length-1||rows.length<7)s+=`<text x="${x(i)}" y="${H-8}" text-anchor="${rows.length>1&&i===0?"start":rows.length>1&&i===rows.length-1?"end":"middle"}">${esc(r.month)}</text>`});
  const last=rows[rows.length-1];s+=`<text x="${x(rows.length-1)}" y="${y(+last.patPaid)-8}" text-anchor="end" class="num" style="fill:var(--ink)">${esc(last.patPaid)}</text>`;
  $("patChart").innerHTML=`<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Patreon paid members by month">${s}</svg>`;
}

/* ---------- entries ---------- */
function renderEntryCats(){
  const kind=S.etype,labs=labelsOf(kind);
  const sel=$("eCat"),keep=sel.value;
  sel.innerHTML=labs.map(l=>`<option value="${esc(l.id)}">${esc(l.name)}</option>`).join("");
  if(labs.some(l=>l.id===keep))sel.value=keep;
  $("eCatLab").textContent=kind==="income"?"Source":"Category";
  $("eAmountLab").textContent=kind==="income"?"Final amount (what you got)":"Amount";
  document.querySelectorAll(".incOnly").forEach(el=>el.hidden=kind!=="income");
  $("tIncome").setAttribute("aria-pressed",kind==="income");$("tExpense").setAttribute("aria-pressed",kind==="expense");
  // quick chips: most used recently
  const counts={};S.entries.filter(e=>e.type===kind&&e.src).slice(-60).forEach(e=>counts[e.src]=(counts[e.src]||0)+1);
  const top=labs.filter(l=>counts[l.id]).sort((a,b)=>counts[b.id]-counts[a.id]).slice(0,5);
  $("quickCats").innerHTML=top.map(l=>`<button type="button" data-cat="${esc(l.id)}">${esc(l.name)}</button>`).join("");
  const fc=$("fCat"),fk=fc.value;const all=[...new Set([...sourceList().map(s=>s.name),...expenseCats(),...S.entries.map(e=>e.cat)])];
  fc.innerHTML=`<option value="">All sources and categories</option>`+all.map(c=>`<option>${esc(c)}</option>`).join("");fc.value=fk;
  catLink();
}
/* The favourite link tied to the chosen source, next to the Source field. */
function catLink(){const l=S.etype==="income"?linkFor($("eCat").value):null;const a=$("eCatLink");a.hidden=!l;if(l){a.href=l.url;a.textContent="Open "+(l.name||"page")+" ↗"}}
function feeParts(e){ // in the entry's currency
  if(e.original==null)return null;
  const fees=(+e.platformFee||0)+(+e.paymentFee||0);
  return {orig:+e.original,pf:+e.platformFee||0,pay:+e.paymentFee||0,adj:+e.adjustment||0,fees};
}
function money(v,cur){return (v<0?"−":"")+Math.abs(v).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})+" "+cur}
function entryDetail(e){
  const f=feeParts(e),cur=e.currency||"USD",out=[];
  if(f){out.push(`<span>Original <b>${money(f.orig,cur)}</b></span>`,`<span>Platform fee <b>${money(-f.pf,cur)}</b></span>`,`<span>Payment fee <b>${money(-f.pay,cur)}</b></span>`,`<span>Adjustment <b>${(f.adj>0?"+":"")+money(f.adj,cur)}</b></span>`,`<span>Final <b>${money(+e.amount,cur)}</b></span>`);
    if(f.orig)out.push(`<span>Fees <b>${(f.fees/f.orig*100).toFixed(1)}%</b> of the original</span>`)}
  else out.push(`<span>Amount <b>${money(+e.amount,cur)}</b></span>`,`<span class="note">No fee details. Edit the entry to add them.</span>`);
  if(cur!=="USD")out.push(`<span>Rate <b>${esc(e.rate)}</b> ${esc(cur)} per 1 USD = <b>${fmt(+e.usd,{cents:true})}</b></span>`);
  if(!e.src)out.push(`<span class="note">“${esc(e.cat)}” is not in your list of ${e.type==="income"?"sources":"categories"} (Setup).</span>`);
  return `<div class="detail">${out.join("")}</div>`}
function renderEntries(){
  renderEntryCats();
  const fy=$("fYear").value,ft=$("fType").value,fc=$("fCat").value;
  const list=S.entries.filter(e=>(fy==="all"||String(e.date).startsWith(fy))&&(!ft||e.type===ft)&&(!fc||e.cat===fc)).sort((a,b)=>a.date<b.date?1:a.date>b.date?-1:0);
  renderFees(S.entries.filter(e=>e.type==="income"&&(fy==="all"||String(e.date).startsWith(fy))&&(!fc||e.cat===fc)),fy);
  if(!S.entries.length){$("entryTable").innerHTML=`<tbody><tr><td><div class="empty">No entries yet. Add your first one under Add, or import a CSV under Setup.</div></td></tr></tbody>`;$("entrySum").textContent="";return}
  let inc=0,exp=0;
  const rows=list.map(e=>{if(e.type==="income")inc+=+e.usd||0;else exp+=+e.usd||0;
    const per=e.type==="income"&&(+e.months||1)>1?`${esc(e.period)} +${(+e.months)-1} mo`:(e.type==="income"&&e.period&&e.period!==ymOf(e.date)?esc(e.period):"");
    const orig=e.currency&&e.currency!=="USD"?`${(+e.amount).toLocaleString("en-US",{maximumFractionDigits:2})} ${esc(e.currency)}`:"";
    const signed=e.type==="income"?(+e.usd||0):-(+e.usd||0);
    const open=S.openId===e.id;
    return `<tr data-id="${esc(e.id)}" class="erow${open?" open":""}" title="Show details"><td>${esc(e.date)}</td><td><span class="pill ${e.type==="income"?"inc":""}">${e.type==="income"?"Income":"Expense"}</span></td><td><span class="sw" style="background:${colorFor(e.cat,e.type)}"></span>${e.src?esc(e.cat):`<i title="Not in your list">${esc(e.cat)}</i>`}</td><td class="n ${signed>=0?"pos":"neg"}">${fmt(signed,{cents:true})}${e.original!=null?' <small class="feemark" title="Has fee details">ƒ</small>':""}</td><td class="n">${orig}</td><td>${per}</td><td class="wrap">${esc(e.note)}</td><td><button class="btn sm" data-act="edit">Edit</button> <button class="btn sm danger" data-act="del">Delete</button></td></tr>`+
      (open?`<tr class="drow"><td colspan="8">${entryDetail(e)}</td></tr>`:"")}).join("");
  $("entryTable").innerHTML=`<thead><tr><th>Date</th><th>Type</th><th>Source or category</th><th class="n">Amount</th><th class="n">Original</th><th>Covers</th><th>Note</th><th></th></tr></thead><tbody>${rows||`<tr><td colspan="8" class="note">No entries match these filters.</td></tr>`}</tbody>`;
  $("entrySum").textContent=`${list.length} entries · income ${fmt(inc)} · expenses ${fmt(exp)} · result ${fmt(inc-exp)} · tap a row for its details`;
}
/* Fees per source, from the income entries that have fee details. Converted with each entry's own rate. */
function renderFees(list,fy){
  const by={};
  for(const e of list){const f=feeParts(e);if(!f)continue;const r=+e.rate||1;const b=by[e.cat]||(by[e.cat]={n:0,orig:0,pf:0,pay:0,adj:0,fin:0});
    b.n++;b.orig+=f.orig/r;b.pf+=f.pf/r;b.pay+=f.pay/r;b.adj+=f.adj/r;b.fin+=(+e.amount)/r}
  const names=Object.keys(by).sort((a,b)=>(by[b].pf+by[b].pay)-(by[a].pf+by[a].pay));
  $("feeTitle").textContent=`Fees by source${fy&&fy!=="all"?", "+fy:""}`;
  if(!names.length){$("feeTable").innerHTML=`<tbody><tr><td><div class="empty">No fee details yet. Open “Fees and original amount” when you add income.</div></td></tr></tbody>`;return}
  const T={n:0,orig:0,pf:0,pay:0,adj:0,fin:0};
  const row=(n,b)=>`<td class="n">${b.n}</td><td class="n">${fmt(b.orig,{cents:true})}</td><td class="n">${fmt(-b.pf,{cents:true})}</td><td class="n">${fmt(-b.pay,{cents:true})}</td><td class="n">${fmt(b.adj,{cents:true})}</td><td class="n">${fmt(b.fin,{cents:true})}</td><td class="n">${b.orig?((b.pf+b.pay)/b.orig*100).toFixed(1)+"%":"–"}</td>`;
  const body=names.map(n=>{const b=by[n];for(const k in T)T[k]+=b[k];return `<tr><td><span class="sw" style="background:${colorFor(n)}"></span>${esc(n)}</td>${row(n,b)}</tr>`}).join("");
  $("feeTable").innerHTML=`<thead><tr><th>Source</th><th class="n">Payouts</th><th class="n">Original</th><th class="n">Platform fees</th><th class="n">Payment fees</th><th class="n">Adjustments</th><th class="n">Final</th><th class="n">Fees</th></tr></thead><tbody>${body}</tbody>${names.length>1?`<tfoot><tr><th>Total</th>${row("",T)}</tr></tfoot>`:""}`;
}
/* Fee fields: type the original amount and the final one is worked out, or type the final one and the
   original is worked out. final = original − platform fee − payment fee + adjustment. */
function feeRecalc(){
  const o=numOrNull($("eOrig").value),f=numOrNull($("eAmount").value);
  const pf=num($("ePlat").value),pay=num($("ePay").value),adj=num($("eAdj").value);
  const anyFee=["ePlat","ePay","eAdj"].some(id=>$(id).value.trim()!=="");
  $("eOrig").classList.remove("calc");$("eAmount").classList.remove("calc");
  if(S.basis==="original"){if(o==null){$("feeMsg").textContent="Type the original amount or the final amount.";return}
    $("eAmount").value=r2(o-pf-pay+adj);$("eAmount").classList.add("calc");$("feeMsg").textContent="Final amount worked out from the original."}
  else{if(f!=null&&anyFee){$("eOrig").value=r2(f+pf+pay-adj);$("eOrig").classList.add("calc");$("feeMsg").textContent="Original amount worked out from the final amount."}
    else if(!anyFee&&$("eOrig").dataset.auto==="1"){$("eOrig").value=""}
    else $("feeMsg").textContent="Final = original − platform fee − payment fee + adjustment."}
  $("eOrig").dataset.auto=S.basis==="final"&&anyFee?"1":"0";
  const sum=$("feeSum");const fees=pf+pay;const oo=numOrNull($("eOrig").value);
  sum.textContent=oo!=null&&(fees||adj)?` · fees ${fees.toFixed(2)}${oo?` (${(fees/oo*100).toFixed(1)}%)`:""}`:"";
}
["eOrig","eAmount"].forEach(id=>$(id).addEventListener("input",()=>{S.basis=id==="eOrig"?"original":"final";feeRecalc()}));
["ePlat","ePay","eAdj"].forEach(id=>$(id).addEventListener("input",feeRecalc));
function clearFees(){["eOrig","ePlat","ePay","eAdj"].forEach(id=>{$(id).value="";$(id).classList.remove("calc")});$("eAmount").classList.remove("calc");$("eOrig").dataset.auto="0";S.basis="final";$("feeSum").textContent="";$("feeMsg").textContent="Final = original − platform fee − payment fee + adjustment.";$("eFees").open=false}
function resetForm(){S.editId=null;$("eAmount").value="";$("eNote").value="";$("eMonths").value="1";$("eDate").value=today();$("ePeriod").value=curYM();$("eCancel").hidden=true;$("eSave").textContent="Save entry";$("addTitle").textContent="Add income or expense";
  clearFees();$("eCat").querySelectorAll("option[data-gone]").forEach(o=>o.remove());
  const last=lsGet("rh3d.cur");if(last)$("eCur").value=last;S.rateTyped=false;$("eRate").value="";if(S.ready)fillRate();else $("eRateWrap").hidden=$("eCur").value==="USD"}
function startEdit(id){const e=S.entries.find(x=>x.id===id);if(!e)return;S.editId=id;S.etype=e.type;renderEntryCats();
  $("eDate").value=e.date;$("eAmount").value=e.amount;$("eCur").value=e.currency||"USD";
  if(e.src&&labelsOf(e.type).some(l=>l.id===e.src))$("eCat").value=e.src;
  else{const o=document.createElement("option");o.value="";o.dataset.gone="1";o.textContent=e.cat+" (not in list)";o.dataset.name=e.cat;$("eCat").prepend(o);$("eCat").value=""}
  catLink();
  $("ePeriod").value=e.period||ymOf(e.date);$("eMonths").value=e.months||1;$("eNote").value=e.note||"";$("eRateWrap").hidden=$("eCur").value==="USD";$("eRateLab").textContent=$("eCur").value+" per 1 USD";$("eRate").value=e.rate||"";S.rateTyped=true;$("eRateSrc").textContent="Rate saved with this entry";
  clearFees();const f=feeParts(e);if(f){$("eOrig").value=f.orig;$("ePlat").value=f.pf||"";$("ePay").value=f.pay||"";$("eAdj").value=f.adj||"";$("eFees").open=true;S.basis="original";feeRecalc()}
  $("eCancel").hidden=false;$("eSave").textContent="Save changes";$("addTitle").textContent="Edit entry";location.hash="#add"}
async function saveEntry(ev){ev.preventDefault();
  const date=$("eDate").value,cur=$("eCur").value,income=S.etype==="income";
  const orig=income?numOrNull($("eOrig").value):null;
  let amount=numOrNull($("eAmount").value);
  if(orig!=null&&S.basis==="original")amount=r2(orig-num($("ePlat").value)-num($("ePay").value)+num($("eAdj").value));
  if(!date||amount==null||(amount===0&&orig==null)){toast("Add a date and an amount. It can be negative, for a refund or an adjustment.");return}
  const editing=S.editId?S.entries.find(x=>x.id===S.editId):null;
  const rate=cur==="USD"?1:(num($("eRate").value)||(editing&&editing.currency===cur&&editing.rate)||S.settings.rates[cur]||1);
  const opt=$("eCat").selectedOptions[0];
  if(!opt){toast(`Add ${income?"an income source":"an expense category"} under Setup first.`);return}
  const doc={type:S.etype,date,amount,currency:cur,rate,usd:r2(amount/rate),src:opt.value,cat:opt.dataset.name||opt.textContent,note:$("eNote").value.trim(),updatedAt:Date.now()};
  if(income){doc.period=$("ePeriod").value||ymOf(date);doc.months=Math.max(1,Math.min(24,parseInt($("eMonths").value)||1));
    if(orig!=null){doc.original=orig;doc.platformFee=num($("ePlat").value);doc.paymentFee=num($("ePay").value);doc.adjustment=num($("eAdj").value)}}
  lsSet("rh3d.cur",cur);
  if(!S.ready){toast("Still loading your Sheet. Try again in a moment.");return}
  $("eSave").disabled=true;
  try{if(S.editId){await api("saveEntry",{...doc,id:S.editId});toast("Entry updated");location.hash="#entries"}
    else{await api("saveEntry",doc);toast(`Saved ${S.etype} of ${fmt(doc.usd,{cents:true})}`)}
    resetForm();await reload()}catch(e){toast(errMsg(e))}finally{$("eSave").disabled=false}}
function errMsg(e){return "Not saved: "+((e&&e.message)||"check your connection and try again.")}

/* ---------- plan ---------- */
function addDays(d,n){const x=new Date(d+"T12:00:00Z");x.setUTCDate(x.getUTCDate()+n);return x.toISOString().slice(0,10)}
async function loadPlan(){try{S.plan=await api("getPlan",today());renderPlan()}catch(e){}loadDay()}
async function loadDay(){try{renderDay(await api("display"))}catch(e){$("dayBlocks").innerHTML=`<span class="note">${esc((e&&e.message)||"Couldn't read the calendar.")}</span>`}}
function renderDay(d){const now=d.time||"";const bl=d.blocks||[];
  $("dayBlocks").innerHTML=d.calendarError?`<span class="note">${esc(d.calendarError)}</span>`:bl.length?bl.map(b=>{const past=b.end<=now,cur=b.start<=now&&now<b.end;
    return `<span class="pill" style="${b.color?`border-color:${esc(b.color)};`:""}${past?"opacity:.45;":""}${cur?"font-weight:700;":""}">${esc(b.start)}–${esc(b.end)} ${esc(b.type)}: ${esc(b.title)}</span>`}).join(""):`<span class="note">No blocks today. Create the week template on the Help tab.</span>`}
function planLi(it,tag){return `<li data-id="${esc(it.id)}" class="${it.done?"done":""}"><input type="checkbox" ${it.done?"checked":""} aria-label="Done"><span>${esc(it.text)}${tag?` <small class="pill">${esc(tag)}</small>`:""}</span><button class="x" type="button" aria-label="Remove" title="Remove">×</button></li>`}
function renderPlan(){const P=S.plan;if(!P)return;const t=P.today,tm=addDays(t,1);
  const fmtD=d=>new Date(d+"T12:00:00Z").toLocaleDateString("en-GB",{weekday:"long",day:"numeric",month:"short"});
  $("todayTitle").textContent="Today, "+fmtD(t);$("tomorrowTitle").textContent="Tomorrow, "+fmtD(tm);
  const tt=P.tasks.filter(x=>x.date===t),tw=P.tasks.filter(x=>x.date===tm),carried=P.carried||[];
  const fromLab=d=>new Date(d+"T12:00:00Z").toLocaleDateString("en-GB",{weekday:"short"});
  $("listToday").innerHTML=(carried.map(x=>planLi(x,"from "+fromLab(x.date))).join("")+tt.map(x=>planLi(x)).join(""))||`<li><span class="note">Nothing yet. What are the 3 things that matter today?</span></li>`;
  $("listTomorrow").innerHTML=tw.map(x=>planLi(x)).join("")||`<li><span class="note">Nothing planned yet.</span></li>`;
  $("listGoals").innerHTML=P.goals.map(x=>planLi(x)).join("")||`<li><span class="note">No goals for this week yet.</span></li>`;
  const mss=P.milestones||(P.milestone?[P.milestone]:[]);
  $("milestoneBox").textContent=mss.length?"Main milestone: "+mss[0].text:"No milestone set yet. Add one at the bottom.";
  $("listMs").innerHTML=mss.map((x,i)=>planLi(x,i===0?"main":"")).join("")||`<li><span class="note">No open milestones.</span></li>`;
  const n=P.tasks.filter(x=>x.done&&x.date<=t).length+P.goals.filter(x=>x.done).length;$("planDone").textContent=`${n} done this week`;
  [["addToday",tt.length],["addGoal",P.goals.length]].forEach(([id,c])=>$(id).placeholder=c>=3?"That's 3 already. Add more only if you must.":id==="addGoal"?"Add a goal for this week":"Add a task for today")}
document.querySelectorAll("form.padd[data-kind]").forEach(f=>f.onsubmit=async ev=>{ev.preventDefault();const inp=f.querySelector("input");const text=inp.value.trim();if(!text)return;
  const date=f.dataset.day==="tomorrow"?addDays(today(),1):today();inp.value="";
  try{await api("savePlanItem",{kind:f.dataset.kind,text,date});await loadPlan()}catch(e){toast(errMsg(e));inp.value=text}});
["listToday","listTomorrow","listGoals","listMs"].forEach(id=>$(id).addEventListener("click",async ev=>{const li=ev.target.closest("li[data-id]");if(!li)return;const pid=li.dataset.id;
  if(ev.target.matches("input[type=checkbox]")){li.classList.toggle("done",ev.target.checked);try{await api("setPlanDone",pid,ev.target.checked)}catch(e){toast(errMsg(e))}loadPlan()}
  if(ev.target.matches(".x")){if(!ev.target.dataset.armed){ev.target.dataset.armed="1";ev.target.textContent="Remove?";setTimeout(()=>{if(ev.target.isConnected){delete ev.target.dataset.armed;ev.target.textContent="×"}},3000);return}
    try{await api("deleteItem","Plan",pid);await loadPlan()}catch(e){toast(errMsg(e))}}}));

$("edMin").innerHTML=[-60,-45,-30,-15,-10,-5,5,10,15,30,45,60,90,120].map(m=>`<option value="${m}" ${m===15?"selected":""}>${m>0?"+":"−"}${Math.abs(m)} min</option>`).join("");
function edOpts(){const op=$("edOp").value;return{op,min:Number($("edMin").value),at:$("edAt").value,scope:$("edScope").value,lunch:$("edLunch").value}}
function edShow(){const op=$("edOp").value;$("edMinW").hidden=op!=="shiftBy";$("edAtW").hidden=!(op==="startAt"||op==="endAt");
  $("edScopeW").hidden=!(op==="shiftBy"||op==="startAt"||op==="skip");$("edLunchW").hidden=!(op==="shiftBy"||op==="startAt");
  if((op==="startAt"||op==="endAt")&&!$("edAt").value){const d=new Date();d.setMinutes(Math.round(d.getMinutes()/5)*5);$("edAt").value=d.toTimeString().slice(0,5)}}
let edTimer=0;async function edPreview(){edShow();const o=edOpts();if((o.op==="startAt"||o.op==="endAt")&&!o.at)return;clearTimeout(edTimer);
  edTimer=setTimeout(async()=>{$("shiftMsg").textContent="Checking…";try{const r=await api("editDay",{...o,preview:true});$("shiftMsg").textContent="Would do: "+r.note}catch(e){$("shiftMsg").textContent=(e&&e.message)||"Can't do that."}},250)}
["edOp","edMin","edAt","edScope","edLunch"].forEach(id=>$(id).addEventListener("change",edPreview));
$("editForm").onsubmit=async ev=>{ev.preventDefault();const o=edOpts();const b=$("edApply");b.disabled=true;$("shiftMsg").textContent="Changing your calendar…";
  try{const r=await api("editDay",o);$("shiftMsg").textContent="Done: "+r.note;await loadDay()}catch(e){$("shiftMsg").textContent=(e&&e.message)||"Couldn't change it."}finally{b.disabled=false}};
edShow();
/* ---------- help ---------- */
$("tplBtn").onclick=async ev=>{const b=ev.target;
  if(!b.dataset.armed){b.dataset.armed="1";b.textContent="Create about 27 repeating events? Press again";setTimeout(()=>{if(b.isConnected){delete b.dataset.armed;b.textContent="Create the week template in Google Calendar"}},5000);return}
  delete b.dataset.armed;b.disabled=true;b.textContent="Creating…";
  try{const r=await api("createWeekTemplate");$("tplMsg").textContent=`Done: ${r.events} repeating events in ${r.calendar}, from ${r.from}. The display picks them up within 2 minutes.`;b.textContent="Template created"}
  catch(e){$("tplMsg").textContent=(e&&e.message)||"Couldn't create it.";b.disabled=false;b.textContent="Create the week template in Google Calendar"}};

/* ---------- events ---------- */
function renderEvents(){
  const k=$("evKind");if(!k.options.length)k.innerHTML=EVENT_KINDS.map(x=>`<option>${esc(x)}</option>`).join("");
  const list=S.events.slice().sort((a,b)=>a.date<b.date?1:-1);
  $("eventTable").innerHTML=list.length?`<thead><tr><th>Date</th><th>Kind</th><th>Title</th><th>Note</th><th></th></tr></thead><tbody>${list.map(e=>`<tr data-id="${esc(e.id)}"><td>${esc(e.date)}</td><td><span class="pill">${esc(e.kind)}</span></td><td>${esc(e.title)}</td><td class="wrap">${/^https:\/\//.test(e.note||"")?`<a href="${esc(e.note)}" target="_blank" rel="noopener">${esc(e.note)}</a>`:esc(e.note)}</td><td><button class="btn sm danger" data-act="delev">Delete</button></td></tr>`).join("")}</tbody>`:`<tbody><tr><td><div class="empty">No events yet. Your first one could be the comeback video.</div></td></tr></tbody>`;
}
async function saveEvent(ev){ev.preventDefault();const date=$("evDate").value,title=$("evTitle").value.trim();
  if(!date||!title){toast("Add a date and a title.");return}
  if(!S.ready){toast("Still loading your Sheet. Try again in a moment.");return}
  try{await api("saveEvent",{date,kind:$("evKind").value,title,note:$("evNote").value.trim()});$("evTitle").value="";$("evNote").value="";toast("Event saved");await reload()}catch(e){toast(errMsg(e))}}

/* ---------- audience ---------- */
function renderAudience(){
  const list=S.aud.slice().sort((a,b)=>a.month<b.month?1:-1);
  const cell=(a,b)=>{if(a==null||a==="")return `<td class="n"></td>`;const d=b!=null&&b!==""?(+a)-(+b):null;return `<td class="n">${(+a).toLocaleString("en-US")}${d?` <span class="${d>0?"pos":"neg"}">${d>0?"+":""}${d}</span>`:""}</td>`};
  $("audTable").innerHTML=list.length?`<thead><tr><th>Month</th><th class="n">Patreon paid</th><th class="n">Patreon free</th><th class="n">YouTube</th><th class="n">Instagram</th><th class="n">Discord</th></tr></thead><tbody>${list.map((a,i)=>{const p=list[i+1]||{};return `<tr><td>${esc(a.month)}</td>${cell(a.patPaid,p.patPaid)}${cell(a.patFree,p.patFree)}${cell(a.yt,p.yt)}${cell(a.ig,p.ig)}${cell(a.dc,p.dc)}</tr>`}).join("")}</tbody>`:`<tbody><tr><td><div class="empty">No snapshots yet. Add this month's numbers above.</div></td></tr></tbody>`;
}
async function saveAud(ev){ev.preventDefault();const m=$("aMonth").value;if(!m){toast("Pick a month.");return}
  if(!S.ready){toast("Still loading your Sheet. Try again in a moment.");return}
  const v=id=>{const x=$(id).value;return x===""?null:Math.round(num(x))};
  try{await api("saveAudience",{month:m,patPaid:v("aPatPaid"),patFree:v("aPatFree"),yt:v("aYT"),ig:v("aIG"),dc:v("aDC")});toast("Snapshot saved for "+m);await reload()}catch(e){toast(errMsg(e))}}

/* ---------- setup ---------- */
function renderSetup(force){const s=S.settings;const f=$("setForm");if(!force&&f.contains(document.activeElement)){renderLabels("income");renderLabels("expense");return}
  $("sMin").value=s.goalMin;$("sTarget").value=s.goalTarget;$("sCZK").value=s.rates.CZK;$("sEUR").value=s.rates.EUR;
  $("sCal").value=s.calendarName||"RH3D Work";$("sStart").value=s.workStart||"08:00";$("sEnd").value=s.workEnd||"16:30";
  renderLabels("income");renderLabels("expense")}
async function saveSetup(ev){ev.preventDefault();
  const ns={goalMin:num($("sMin").value)||3000,goalTarget:num($("sTarget").value)||4000,rates:{USD:1,CZK:num($("sCZK").value)||DEFAULTS.rates.CZK,EUR:num($("sEUR").value)||DEFAULTS.rates.EUR},calendarName:$("sCal").value.trim()||"RH3D Work",workStart:$("sStart").value||"08:00",workEnd:$("sEnd").value||"16:30"};
  if(!S.ready){toast("Still loading your Sheet. Try again in a moment.");return}
  try{await api("saveSettings",ns);toast("Setup saved");await reload()}catch(e){toast(errMsg(e))}}

/* ---------- reminders: regular income missing for last month ---------- */
// A source set to remind (Setup) is checked for the month 1 or 2 months back. It counts as logged when an
// income entry from that source was paid in that month or covers it. New sources with no entries before
// that month are left alone. "Nothing this month" hides one on this device.
function covers(e,ym){if(ymOf(e.date)===ym)return true;const n=Math.max(1,+e.months||1),p=e.period||ymOf(e.date);for(let k=0;k<n;k++)if(addM(p,k)===ym)return true;return false}
function skipped(){try{return JSON.parse(lsGet("rh3d.remindSkip")||"[]")}catch(e){return []}}
function missingRegular(){
  const now=curYM(),skip=skipped(),out=[];
  for(const l of labelsOf("income")){if(!(l.remind>0))continue;const ym=addM(now,-l.remind);
    const mine=S.entries.filter(e=>e.type==="income"&&e.src===l.id);
    if(!mine.some(e=>ymOf(e.date)<ym||(e.period||"9999")<ym))continue;
    if(mine.some(e=>covers(e,ym))||skip.includes(l.id+"|"+ym))continue;
    out.push({l,ym})}
  return out}
function renderReminders(){const box=$("remindBox");if(!S.ready){box.hidden=true;return}
  const miss=missingRegular();box.hidden=!miss.length;if(!miss.length)return;
  const mName=ym=>MONTHS[+ym.slice(5,7)-1]+" "+ym.slice(0,4);
  box.innerHTML=`<b>Not logged yet</b>`+miss.map(({l,ym})=>{const k=linkFor(l.id);
    return `<div class="rem"><span class="sw" style="background:${colorFor(l.name)}"></span><span class="spacer">${esc(l.name)} for ${esc(mName(ym))}</span>${k?`<a class="btn sm" href="${esc(k.url)}" target="_blank" rel="noopener noreferrer">Open ↗</a>`:""}<button type="button" class="btn sm primary" data-radd="${esc(l.id)}" data-ym="${esc(ym)}">Add</button><button type="button" class="btn sm" data-rskip="${esc(l.id)}|${esc(ym)}" title="Hide this one: nothing came in that month">Nothing this month</button></div>`}).join("")}
$("remindBox").onclick=e=>{const a=e.target.closest("[data-radd]"),s=e.target.closest("[data-rskip]");
  if(s){const k=skipped();k.push(s.dataset.rskip);lsSet("rh3d.remindSkip",JSON.stringify(k.slice(-100)));renderReminders()}
  if(a){resetForm();S.etype="income";renderEntryCats();$("eCat").value=a.dataset.radd;catLink();$("ePeriod").value=a.dataset.ym;location.hash="#add";setTimeout(()=>$("eAmount").focus(),50)}};

/* ---------- favourite links ---------- */
function hostOf(u){try{return new URL(u).hostname.replace(/^www\./,"")}catch(e){return u}}
function linkTile(k){const l=(S.labels||[]).find(x=>x.id===k.source);const c=l?colorFor(l.name):"var(--accent)";const name=k.name||hostOf(k.url);
  return `<a class="lnk" href="${esc(k.url)}" target="_blank" rel="noopener noreferrer"><i style="background:${c}">${esc(name.slice(0,1).toUpperCase())}</i><span><b>${esc(name)}</b><small>${esc(hostOf(k.url))}</small></span></a>`}
function renderLinks(){
  const L=S.links||[];
  $("linkGrid").innerHTML=L.length?L.map(linkTile).join(""):`<div class="empty">No links yet. Press Edit links to add your Patreon, PayPal, Ko-fi or affiliate dashboards.</div>`;
  $("addLinks").innerHTML=L.length?`<span class="note">Check:</span>`+L.map(k=>`<a href="${esc(k.url)}" target="_blank" rel="noopener noreferrer">${esc(k.name||hostOf(k.url))} ↗</a>`).join(""):"";
  $("addLinks").hidden=!L.length;
  if(!S.linkEdit)$("linkEditor").hidden=true}
function linkRow(k){return `<div class="lrow" data-id="${esc(k.id||"")}"><input class="kname" placeholder="Name, e.g. Patreon" value="${esc(k.name||"")}" aria-label="Name" maxlength="40"><input class="kurl" type="url" placeholder="https://…" value="${esc(k.url||"")}" aria-label="Address"><select class="ksrc" aria-label="Income source"><option value="">No source</option>${labelsOf("income").map(l=>`<option value="${esc(l.id)}" ${l.id===k.source?"selected":""}>${esc(l.name)}</option>`).join("")}</select>${moveBtns()}</div>`}
function moveBtns(){return `<span class="mv"><button type="button" class="btn sm" data-act="up" aria-label="Move up" title="Move up">↑</button><button type="button" class="btn sm" data-act="down" aria-label="Move down" title="Move down">↓</button><button type="button" class="btn sm danger" data-act="del" aria-label="Remove" title="Remove">×</button></span>`}
function moveRow(e){const b=e.target.closest("button[data-act]");if(!b)return false;const row=b.closest(".lrow");if(!row)return false;
  if(b.dataset.act==="up"&&row.previousElementSibling)row.parentNode.insertBefore(row,row.previousElementSibling);
  if(b.dataset.act==="down"&&row.nextElementSibling)row.parentNode.insertBefore(row.nextElementSibling,row);
  if(b.dataset.act==="del"){if(!b.dataset.armed){b.dataset.armed="1";b.textContent="Remove?";setTimeout(()=>{if(b.isConnected){delete b.dataset.armed;b.textContent="×"}},3000);return true}row.remove()}
  return true}
$("linkEditBtn").onclick=()=>{S.linkEdit=true;$("linkRows").innerHTML=(S.links||[]).map(linkRow).join("");if(!(S.links||[]).length)$("linkRows").innerHTML=linkRow({});$("linkEditor").hidden=false;$("linkEditBtn").hidden=true};
$("linkAdd").onclick=()=>{$("linkRows").insertAdjacentHTML("beforeend",linkRow({}));$("linkRows").lastElementChild.querySelector("input").focus()};
$("linkRows").onclick=e=>{moveRow(e)};
$("linkCancel").onclick=()=>{S.linkEdit=false;$("linkEditor").hidden=true;$("linkEditBtn").hidden=false};
$("linkSave").onclick=async()=>{
  const list=[...$("linkRows").querySelectorAll(".lrow")].map(r=>({id:r.dataset.id,name:r.querySelector(".kname").value.trim(),url:r.querySelector(".kurl").value.trim(),source:r.querySelector(".ksrc").value})).filter(k=>k.url||k.name);
  for(const k of list){if(k.url&&!/^https?:\/\//i.test(k.url))k.url="https://"+k.url;if(!/^https?:\/\/\S+$/i.test(k.url)){toast(`“${k.name||k.url}” needs a web address.`);return}}
  if(!S.ready){toast("Still loading your Sheet. Try again in a moment.");return}
  $("linkSave").disabled=true;
  try{await api("saveLinks",list);toast("Links saved");S.linkEdit=false;$("linkEditBtn").hidden=false;await reload()}catch(e){toast(errMsg(e))}finally{$("linkSave").disabled=false}};

/* ---------- sources and categories (Setup) ---------- */
const PAL=["c1","c2","c3","c4","c5","c6","c7","c8","c9","c10","c11","c12"];
function labRow(l,kind){const c=colorCss(l.color)||(kind==="expense"?"var(--bad)":"var(--c8)");const n=S.entries.filter(e=>e.src&&e.src===l.id).length;
  return `<div class="lrow" data-id="${esc(l.id||"")}" data-color="${esc(l.color||"")}"><button type="button" class="swatch" data-act="color" style="background:${c}" aria-label="Colour" title="Colour"></button><input class="lname" value="${esc(l.name||"")}" aria-label="Name" maxlength="60" placeholder="${kind==="income"?"Source name":"Category name"}">`+
    (kind==="income"?`<label class="chk" title="Steady income, as opposed to one-off spikes like sponsors or launches"><input type="checkbox" class="lsteady" ${l.steady?"checked":""}> Steady</label><select class="lremind" aria-label="Reminder"><option value="0">No reminder</option><option value="1" ${l.remind==1?"selected":""}>Remind: last month</option><option value="2" ${l.remind==2?"selected":""}>Remind: month before last</option></select>`:"")+
    `<span class="note lcount">${l.id?n+" "+(n===1?"entry":"entries"):"new"}</span>${moveBtns()}<div class="palette" hidden>${kind==="expense"?`<button type="button" data-c="" style="background:var(--bad)" title="Default"></button>`:""}${PAL.map(p=>`<button type="button" data-c="${p}" style="background:var(--${p})" title="${p}"></button>`).join("")}<label class="note">Own colour <input type="color" class="lcustom" value="${/^#/.test(l.color||"")?esc(l.color):"#00788a"}"></label></div></div>`}
function renderLabels(kind,force){
  if(S.labDirty[kind]&&!force)return;
  const box=$(kind==="income"?"srcRows":"catRows");box.innerHTML=labelsOf(kind).map(l=>labRow(l,kind)).join("");
  // names used on entries that are not in the list (removed, or typed in the Sheet)
  const gone={};S.entries.filter(e=>e.type===kind&&!e.src).forEach(e=>gone[e.cat]=(gone[e.cat]||0)+1);
  const names=Object.keys(gone);const g=$(kind==="income"?"srcGone":"catGone");
  g.hidden=!names.length;g.innerHTML=names.length?`Not in the list but used on entries: `+names.map(n=>`<button type="button" class="chipb" data-name="${esc(n)}" title="Add it back to the list; its entries link to it again">${esc(n)} (${gone[n]}) +</button>`).join(" "):"";
  S.labDirty[kind]=false}
function labEditor(kind){const rows=$(kind==="income"?"srcRows":"catRows"),gone=$(kind==="income"?"srcGone":"catGone");
  rows.addEventListener("input",()=>S.labDirty[kind]=true);rows.addEventListener("change",()=>S.labDirty[kind]=true);
  rows.addEventListener("click",e=>{
    const row=e.target.closest(".lrow");if(!row)return;
    if(e.target.closest("[data-act=color]")){const p=row.querySelector(".palette");p.hidden=!p.hidden;return}
    const sw=e.target.closest(".palette button[data-c]");
    if(sw){row.dataset.color=sw.dataset.c;row.querySelector(".swatch").style.background=colorCss(sw.dataset.c)||"var(--bad)";row.querySelector(".palette").hidden=true;S.labDirty[kind]=true;return}
    if(moveRow(e))S.labDirty[kind]=true});
  rows.addEventListener("input",e=>{if(e.target.matches(".lcustom")){const row=e.target.closest(".lrow");row.dataset.color=e.target.value;row.querySelector(".swatch").style.background=e.target.value}});
  const add=name=>{const used=[...rows.querySelectorAll(".lrow")].map(r=>r.dataset.color);
    rows.insertAdjacentHTML("beforeend",labRow({name:name||"",color:kind==="income"?(PAL.find(p=>!used.includes(p))||"c8"):"",steady:true,remind:0},kind));S.labDirty[kind]=true;
    if(!name)rows.lastElementChild.querySelector(".lname").focus()};
  $(kind==="income"?"srcAdd":"catAdd").onclick=()=>add("");
  gone.onclick=e=>{const b=e.target.closest("[data-name]");if(b){add(b.dataset.name);b.remove()}};
  $(kind==="income"?"srcSave":"catSave").onclick=async ev=>{
    const list=[...rows.querySelectorAll(".lrow")].map(r=>({id:r.dataset.id,name:r.querySelector(".lname").value.trim(),color:r.dataset.color,
      steady:!!(r.querySelector(".lsteady")||{}).checked,remind:+((r.querySelector(".lremind")||{}).value||0)}));
    if(list.some(l=>!l.name)){toast("Give every row a name, or remove it.");return}
    const low=list.map(l=>l.name.toLowerCase());if(low.some((n,i)=>low.indexOf(n)!==i)){toast("Two rows have the same name.");return}
    if(!S.ready){toast("Still loading your Sheet. Try again in a moment.");return}
    const b=ev.target;b.disabled=true;
    try{const r=await api("saveLabels",kind,list);S.labDirty[kind]=false;toast(r&&r.entriesUpdated?`Saved. ${r.entriesUpdated} entries updated.`:"Saved");await reload()}catch(e){toast(errMsg(e))}finally{b.disabled=false}};
  $(kind==="income"?"srcUndo":"catUndo").onclick=()=>renderLabels(kind,true);
}
labEditor("income");labEditor("expense");

/* ---------- CSV ---------- */
function csvCell(v){v=v==null?"":String(v);return /[",\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v}
function toCSV(rows){return rows.map(r=>r.map(csvCell).join(",")).join("\n")+"\n"}
function parseCSV(t){const out=[];let row=[],cell="",q=false;for(let i=0;i<t.length;i++){const c=t[i];
  if(q){if(c==='"'){if(t[i+1]==='"'){cell+='"';i++}else q=false}else cell+=c}
  else if(c==='"')q=true;else if(c===","){row.push(cell);cell=""}else if(c==="\n"||c==="\r"){if(c==="\r"&&t[i+1]==="\n")i++;row.push(cell);out.push(row);row=[];cell=""}else cell+=c}
  if(cell!==""||row.length){row.push(cell);out.push(row)}return out.filter(r=>r.some(x=>x.trim()!==""))}
async function importCSV(){const f=$("impFile").files[0];if(!f){$("impMsg").textContent="Choose a CSV file first.";return}
  if(!S.ready){$("impMsg").textContent="Still loading your Sheet.";return}
  const rows=parseCSV(await f.text());if(rows.length<2){$("impMsg").textContent="The file has no rows.";return}
  const h=rows[0].map(x=>x.trim().toLowerCase());const ix=n=>h.indexOf(n);
  if(ix("date")<0||ix("amount")<0){$("impMsg").textContent="The first row needs at least date and amount columns.";return}
  const list=[];let bad=0;
  for(const r of rows.slice(1)){const g=n=>ix(n)>=0?(r[ix(n)]||"").trim():"";
    const date=g("date"),amount=num(g("amount")),type=/exp/i.test(g("type"))?"expense":"income",cur=(g("currency")||"USD").toUpperCase();
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!amount){bad++;continue}
    const d={type,date,amount,currency:S.settings.rates[cur]?cur:"USD",cat:g("source")||g("category")||"Other",note:g("note"),period:/^\d{4}-\d{2}$/.test(g("period_start"))?g("period_start"):date.slice(0,7),months:Math.max(1,parseInt(g("months"))||1)};
    if(type==="income"&&numOrNull(g("original"))!=null){d.original=num(g("original"));d.platformFee=num(g("platform_fee"));d.paymentFee=num(g("payment_fee"));d.adjustment=num(g("adjustment"))}
    list.push(d)}
  $("impBtn").disabled=true;
  try{const res=await api("importEntries",list);bad+=res.skipped||0;$("impMsg").textContent=`Imported ${res.imported} entries${bad?`, skipped ${bad} rows with a missing date or amount`:""}.`;await reload()}
  catch(e){$("impMsg").textContent=errMsg(e)}finally{$("impBtn").disabled=false}}

/* ---------- routing & events ---------- */
const VIEWS=["overview","plan","add","entries","links","events","audience","setup","help"];
function route(){let v=(location.hash||"").slice(1);if(!VIEWS.includes(v))v="overview";
  VIEWS.forEach(x=>$("v-"+x).hidden=x!==v);
  document.querySelectorAll("nav.tabs a").forEach(a=>a.getAttribute("href")==="#"+v?a.setAttribute("aria-current","page"):a.removeAttribute("aria-current"));
  lsSet("rh3d.view",v)}
window.addEventListener("hashchange",route);
$("curUSD").onclick=()=>{S.cur="USD";$("curUSD").setAttribute("aria-pressed","true");$("curCZK").setAttribute("aria-pressed","false");lsSet("rh3d.show","USD");render()};
$("curCZK").onclick=()=>{S.cur="CZK";$("curCZK").setAttribute("aria-pressed","true");$("curUSD").setAttribute("aria-pressed","false");lsSet("rh3d.show","CZK");render()};
$("modeEarned").onclick=()=>{S.mode="earned";$("modeEarned").setAttribute("aria-pressed","true");$("modeCash").setAttribute("aria-pressed","false");renderOverview()};
$("modeCash").onclick=()=>{S.mode="cash";$("modeCash").setAttribute("aria-pressed","true");$("modeEarned").setAttribute("aria-pressed","false");renderOverview()};
$("yearSel").onchange=e=>{S.year=+e.target.value;renderOverview()};
["fYear","fType","fCat"].forEach(id=>$(id).onchange=renderEntries);
$("tIncome").onclick=()=>{S.etype="income";renderEntryCats()};
$("tExpense").onclick=()=>{S.etype="expense";renderEntryCats()};
$("quickCats").onclick=e=>{const b=e.target.closest("button[data-cat]");if(b){$("eCat").value=b.dataset.cat;catLink()}};
$("eCat").onchange=catLink;
$("eDate").onchange=()=>{if(!S.editId)$("ePeriod").value=ymOf($("eDate").value);S.rateTyped=false;fillRate()};
$("eCur").onchange=()=>{S.rateTyped=false;fillRate()};
$("eRate").oninput=()=>{S.rateTyped=true;$("eRateSrc").textContent="Your own rate"};
async function fillRate(){const cur=$("eCur").value,date=$("eDate").value;$("eRateWrap").hidden=cur==="USD";$("eRateLab").textContent=cur+" per 1 USD";
  if(cur==="USD"||S.rateTyped)return;$("eRateSrc").textContent="Looking up the ČNB rate…";
  try{const r=await api("getRate",date,cur);if(S.rateTyped||$("eCur").value!==cur||$("eDate").value!==date)return;$("eRate").value=r.rate;$("eRateSrc").textContent=r.source==="cnb"?"ČNB rate for this date. You can change it.":"ČNB rate unavailable, using the Setup rate. You can change it."}
  catch(e){if(!S.rateTyped){$("eRate").value=S.settings.rates[cur]||"";$("eRateSrc").textContent="Using the Setup rate."}}}
$("entryForm").onsubmit=saveEntry;$("eCancel").onclick=()=>{resetForm();location.hash="#entries"};
$("entryTable").onclick=async e=>{const b=e.target.closest("button[data-act]");
  if(!b){const tr=e.target.closest("tr.erow");if(tr&&!e.target.closest("a")){S.openId=S.openId===tr.dataset.id?null:tr.dataset.id;renderEntries()}return}
  const id=b.closest("tr").dataset.id;
  if(b.dataset.act==="edit")startEdit(id);
  if(b.dataset.act==="del"){if(b.dataset.armed){try{await api("deleteItem","Entries",id);toast("Entry deleted");await reload()}catch(x){toast(errMsg(x))}}else{b.dataset.armed="1";b.textContent="Confirm delete";setTimeout(()=>{if(b.isConnected){delete b.dataset.armed;b.textContent="Delete"}},3500)}}};
$("eventForm").onsubmit=saveEvent;
$("eventTable").onclick=async e=>{const b=e.target.closest("button[data-act]");if(!b)return;const id=b.closest("tr").dataset.id;
  if(b.dataset.armed){try{await api("deleteItem","Events",id);toast("Event deleted");await reload()}catch(x){toast(errMsg(x))}}else{b.dataset.armed="1";b.textContent="Confirm delete";setTimeout(()=>{if(b.isConnected){delete b.dataset.armed;b.textContent="Delete"}},3500)}};
$("audForm").onsubmit=saveAud;
$("aMonth").onchange=()=>{const a=S.aud.find(x=>x.month===$("aMonth").value)||{};$("aPatPaid").value=a.patPaid??"";$("aPatFree").value=a.patFree??"";$("aYT").value=a.yt??"";$("aIG").value=a.ig??"";$("aDC").value=a.dc??""};
$("setForm").onsubmit=saveSetup;
$("impBtn").onclick=importCSV;
$("reloadBtn").onclick=reload;

/* ---------- boot ---------- */
if(lsGet("rh3d.show")==="CZK"){S.cur="CZK";$("curCZK").setAttribute("aria-pressed","true");$("curUSD").setAttribute("aria-pressed","false")}
resetForm();$("evDate").value=today();$("aMonth").value=curYM();
route();render();$("aMonth").onchange();
function setSync(t){$("syncState").textContent=t}
Hub.ready().then(reload);
})();
