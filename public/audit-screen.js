import {uiIcon,setButtonLabel} from "./ui-icons.js";
import {auditAreas,auditArea,auditActionLabel} from "./audit-actions.js";
import {auditCsv} from "./audit-csv.js";
import {dateLabel,clock} from "./rota-time.js";

const auditZone="Europe/London";
const calendar=new Intl.DateTimeFormat("en-GB",{timeZone:auditZone,weekday:"long",day:"numeric",month:"long",year:"numeric"});
const timestamp=new Intl.DateTimeFormat("en-GB",{timeZone:auditZone,dateStyle:"medium",timeStyle:"long"});
const clockTime=new Intl.DateTimeFormat("en-GB",{timeZone:auditZone,hour:"2-digit",minute:"2-digit",second:"2-digit"});
const outcomeIcons={completed:"check",blocked:"lock",failed:"alert"};
const areaIcons={"Rota":"cal","Staff & settings":"people","Leave & attendance":"heart","Training":"book",
  "Payroll":"file","Accounts":"shield","Audit":"history","System":"sliders","Other":"note"};
const filterLabels={withChanges:"Field changes only",q:"Search",person:"Staff",actor:"Changed by",first:"Rota from",last:"Rota through",since:"Action from",until:"Action until",id:"Event",operation:"Operation",action:"Action",area:"Area",outcome:"Outcome"};
const subject=e=>e.actor?.name || e.actor?.username || e.attemptedUsername ||
  (e.source==="anonymous" ? "Unsigned user" : e.source==="browser demo" ? "Preview system" : "System");
const titleCase=text=>String(text).replace(/([a-z])([A-Z])/g,"$1 $2").replace(/^./,c=>c.toUpperCase());
const rotaDay=n=>dateLabel(n,{day:"numeric",month:"short",year:"numeric"});
const changeLabels={parts:"Duty times",credit:"Credited minutes",once:"One week only",firm:"Firm agreement",
  payRef:"Payroll reference",shiftNote:"Shift note",actualDay:"Attendance date",roleDay:"Role effective date",
  extraPaid:"Exceptional paid minutes",weekMinutes:"Weekly minutes",sickMinutes:"Sick minutes for these dates",payrollWindow:"Payroll period"};
function valueText(key,value) {
  if (value==null) return "—";
  if (typeof value==="boolean") return value ? "Yes" : "No";
  if (Number.isInteger(value) && ["day","roleDay","actualDay","absenceDay"].includes(key)) return rotaDay(value);
  if (key==="parts" && Array.isArray(value) && value.every(pair=>Array.isArray(pair) && pair.length===2 && pair.every(Number.isInteger)))
    return value.map(pair=>pair.map(clock).join("–")).join(", ") || "—";
  if (Array.isArray(value) && value.every(v=>v==null || typeof v!=="object")) return value.join(", ") || "—";
  return typeof value==="object" ? JSON.stringify(value,null,2) : String(value);
}

export async function renderAuditScreen(main,A,safe) {
 A.pageTitle("Audit Log");
 const $=selector=>main.querySelector(selector);
 const button=(icon,label)=>uiIcon(icon)+label;
 const field=(name,label,type="text",placeholder="")=>'<label class="field">'+label+'<input name="'+name+'" type="'+type+
   '" maxlength="200"'+(name==="action"?' list="auditActions"':"")+(placeholder?' placeholder="'+placeholder+'"':"")+'></label>';
 const options=values=>values.map(v=>'<option value="'+safe(v)+'">'+safe(titleCase(v))+'</option>').join("");
 main.innerHTML=`<div class="audit-page">
   <header class="martha-page-header"><div><h1>Audit Log</h1><p id="coverage">Loading coverage…</p></div></header>
   <section class="audit-overview" aria-label="Latest outcomes across Mary House" id="auditOverview"></section>
   <div class="audit-workspace">
    <aside class="audit-sidebar board"><div class="audit-section-head"><h2>${uiIcon("filter")}<span class="audit-filter-title"> Filters</span><button type="button" id="auditFilterToggle" aria-controls="auditFilters" aria-expanded="false">Filters ${uiIcon("down")}</button></h2>
      <button type="reset" form="auditFilters" class="audit-text-button" id="auditReset">Clear</button></div>
      <form id="auditFilters" class="audit-filters">
       ${field("q","Search events","search","Words or record reference")}
       <label class="field">Activity area<select name="area"><option value="">All areas</option>${options([...Object.keys(auditAreas),"Other"])}</select></label>
       <label class="field">Outcome<select name="outcome"><option value="">All outcomes</option>${options(Object.keys(outcomeIcons))}</select></label>
       ${field("actor","Changed by","text","Name, username or account ID")}
       ${field("person","Affected staff member","text","Name or staff ID")}
       <label class="audit-check"><input name="withChanges" type="checkbox" value="yes"> Show recorded field changes only</label>
       <details class="audit-advanced"><summary>Dates &amp; references ${uiIcon("down")}</summary><div>
        ${field("first","Rota or payroll from","date")}${field("last","Rota or payroll through","date")}
        ${field("since","Action from (UTC)","datetime-local")}${field("until","Action until (UTC)","datetime-local")}
        ${field("action","Exact action")}<datalist id="auditActions">${Object.values(auditAreas).flat().map(action=>'<option value="'+safe(action)+'">'+safe(auditActionLabel(action))+'</option>').join("")}</datalist>${field("id","Event number")}${field("operation","Operation ID")}
       </div></details>
       <button class="btn primary" type="submit">${button("search","Search")}</button>
      </form></aside>
    <section class="audit-feed board" aria-labelledby="auditHeading">
     <div class="audit-section-head"><div><h2 id="auditHeading" tabindex="-1">Activity history</h2><p class="audit-caption">Newest first · UK time</p></div>
       <button class="btn" id="auditExport" disabled>${button("download","Export filtered CSV")}</button></div>
     <div id="auditContext"></div><div class="audit-paging">
       <p id="auditStatus" role="status"></p><nav aria-label="Activity pages">
         <button class="btn" id="auditPrev" disabled>${button("left","Previous")}</button>
         <button class="btn" id="auditNext" disabled>Next ${uiIcon("right")}</button></nav></div>
     <div id="auditRows" aria-busy="true"></div>
     <nav class="audit-footer" aria-label="Activity pages at end" hidden><button class="btn" id="auditPrevEnd">${button("left","Previous")}</button>
       <span class="audit-caption" id="auditPageEnd"></span><button class="btn" id="auditNextEnd">Next ${uiIcon("right")}</button></nav>
    </section></div></div>`;
 const form=$("#auditFilters"),box=$("#auditRows"),status=$("#auditStatus"),overview=$("#auditOverview");
 const prev=$("#auditPrev"),next=$("#auditNext"),download=$("#auditExport"),context=$("#auditContext");
 const footer=$(".audit-footer"),prevEnd=$("#auditPrevEnd"),nextEnd=$("#auditNextEnd");
 const toggle=$("#auditFilterToggle");
 toggle.onclick=()=>toggle.setAttribute("aria-expanded",String(toggle.getAttribute("aria-expanded")!=="true"));
 let filters={},anchor,snapshotId,pages=[],result,serial=0,back=[];
 function outcomeBadge(outcome) {
   const style=Object.hasOwn(outcomeIcons,outcome) ? outcome : "unknown";
   return '<span class="audit-badge '+style+'">'+uiIcon(outcomeIcons[style] || "note")+safe(titleCase(outcome || "Unknown"))+'</span>';
 }
 function renderOverview(entries) {
   overview.innerHTML=entries.map(({outcome,id,stamp,action})=>
     '<'+(id ? 'button type="button" data-event="'+safe(id)+'"' : 'div')+' class="audit-latest '+safe(outcome)+'"><span class="audit-outcome-icon">'+uiIcon(outcomeIcons[outcome])+
     '</span><span><span class="audit-latest-label">Latest '+(outcome==="completed" ? "change" : safe(outcome)+" event")+'</span><strong>'+safe(id ? auditActionLabel(action) : "None recorded")+'</strong>'+
     (id ? '<time datetime="'+safe(stamp)+'">'+safe(timestamp.format(new Date(stamp)))+'</time>' : "")+'</span></'+(id ? 'button' : 'div')+'>').join("");
 }
 overview.onclick=event=>{
   const tile=event.target.closest("button[data-event]");
   if (!tile || !result || box.getAttribute("aria-busy")==="true") return;
   back.push({filters,anchor,pages});filters={id:tile.dataset.event};load([]);
   $("#auditHeading").scrollIntoView({block:"nearest"});
 };
 function rowHtml(e) {
   const area=auditArea(e.action),when=new Date(e.stamp);
   const about=[e.names?.length ? "For "+e.names.join(", ") : e.target,e.kind,e.type && titleCase(e.type),Number.isInteger(e.first) && rotaDay(e.first)].filter(Boolean);
   return '<details class="audit-row"><summary><span class="audit-area-icon">'+uiIcon(areaIcons[area])+'</span>'+
    '<span class="audit-row-copy"><strong>'+safe(auditActionLabel(e.action))+'</strong><span>'+safe([e.actor ? "By "+subject(e) : e.attemptedUsername ? "Attempted as "+e.attemptedUsername : subject(e),...about].join(" · "))+
    '</span></span>'+outcomeBadge(e.outcome)+'<time datetime="'+safe(e.stamp)+'">'+safe(clockTime.format(when))+'</time>'+uiIcon("down")+
    '</summary><div class="audit-detail"></div></details>';
 }
 function renderRows(rows) {
   let lastDay="";
   box.innerHTML=rows.map(e=>{
     const day=calendar.format(new Date(e.stamp));
     const heading=day===lastDay ? "" : '<h3 class="audit-date">'+safe(day)+'</h3>';
     lastDay=day;
     return heading+rowHtml(e);
   }).join("") || '<div class="audit-empty">'+uiIcon("search")+
     (Object.keys(filters).length ? '<h3>No matching events</h3><button class="btn" type="reset" form="auditFilters">'+uiIcon("refresh")+'Clear filters</button>' :
       '<h3>No activity recorded yet</h3>')+'</div>';
 }
 function detailHtml(e) {
   const dates=(e.spans||[]).map(([a,b])=>a===b ? rotaDay(a) : rotaDay(a)+" – "+rotaDay(b)).join(", ");
   const meta=[["Event","#"+e.id],["Recorded",timestamp.format(new Date(e.stamp))],[e.attemptedUsername && !e.actor ? "Attempted username" : "Changed by",subject(e)],
     ["Account",e.actor && [e.actor.username,e.actor.role].filter(Boolean).join(" · ")],["Activity area",auditArea(e.action)],
     ["Affected staff",e.names?.join(", ")],["Record",e.record],["Affected dates",dates],["Reason",e.explanation],
     ["Change",e.verb && titleCase(e.verb)],["Record type",e.type],["Account affected",e.target],[/^(Search audit|View audit event)$/.test(e.action) ? "Results returned" : "Records",e.count],["Operation",e.operation]];
   const scope=Object.entries(e.scope||{}).filter(([key])=>!["before","anchor"].includes(key));
   const scopeHtml=scope.map(([key,value])=>'<div><dt>'+safe(filterLabels[key] || titleCase(key))+'</dt><dd>'+
     safe(key==="action" ? auditActionLabel(value) : valueText(key,value))+'</dd></div>').join("");
   const changes=Object.entries(e.changes||{});
   const comparisons=changes.map(([key,diff])=>{
     const label=safe(changeLabels[key] || titleCase(key));
     if (diff?.changed) return '<tr><th scope="row">'+label+'</th><td colspan="2">Changed · private text withheld</td></tr>';
     return '<tr><th scope="row">'+label+'</th><td>'+safe(valueText(key,diff?.before))+'</td><td>'+safe(valueText(key,diff?.after))+'</td></tr>';
   }).join("");
   return '<dl class="audit-facts">'+meta.filter(([,v])=>v!=null && v!=="").map(([k,v])=>'<div><dt>'+safe(k)+'</dt><dd>'+safe(v)+'</dd></div>').join("")+
     '</dl>'+(scopeHtml ? '<h4 class="audit-scope-title">'+(auditArea(e.action)==="Audit" ? "Search criteria" : "Recorded scope")+'</h4><dl class="audit-facts">'+scopeHtml+'</dl>' : "")+(changes.length ? '<table class="audit-changes"><caption>Field changes</caption><thead><tr><th scope="col">Field</th><th scope="col">Before</th><th scope="col">After</th></tr></thead><tbody>'+comparisons+'</tbody></table>' : "")+
     '<div class="audit-links"></div><details class="audit-technical"><summary>Technical record</summary><pre>'+safe(JSON.stringify(e,null,2))+'</pre></details>';
 }
 function renderContext() {
   context.replaceChildren();
   if (back.length) {
     const b=document.createElement("button");
     b.className="audit-text-button";setButtonLabel(b,"left","Back to results");
     b.onclick=()=>{const prior=back.pop();filters=prior.filters;anchor=prior.anchor;load(prior.pages);};
     context.append(b);
   }
   for (const [key,v] of Object.entries(filters)) {
     const tag=document.createElement(back.length ? "span" : "button");
     tag.className="audit-filter-tag";tag.textContent=key==="withChanges" ? filterLabels[key] : filterLabels[key]+" · "+(key==="action" ? auditActionLabel(v) : v);
     if (!back.length) {
       tag.type="button";
       tag.setAttribute("aria-label","Remove filter: "+tag.textContent);
       tag.insertAdjacentHTML("beforeend",uiIcon("x"));
       tag.onclick=()=>{
         delete filters[key];
         const field=form.elements.namedItem(key);
         if (field?.type==="checkbox") field.checked=false;
         else if (field) field.value="";
         anchor=null;snapshotId=null;load([]);
         $("#auditHeading").focus({preventScroll:true});
       };
     }
     context.append(tag);
   }
 }
 async function expand(el,id,turn) {
   const body=el.querySelector(".audit-detail");
   if (!el.open || body.dataset.loaded || el.getAttribute("aria-busy")==="true") return;
   el.setAttribute("aria-busy","true");
   body.textContent="Loading event…";
   try {
     const response=await A.call("audit",{id,anchor,snapshotId});
     if (turn!==serial) return;
     const e=response.rows[0];
     if (!e) throw Error("This event could not be found.");
     body.innerHTML=detailHtml(e);body.dataset.loaded="1";
     for (const [name,key,value] of [["Related operation","operation",e.operation],["Previous record event","id",e.related],["Preceding payroll unlock","id",e.lastUnlock]]) {
       if (!value) continue;
       const b=document.createElement("button");b.className="btn";setButtonLabel(b,"history",name);
       b.onclick=()=>{
         back.push({filters,anchor,pages});filters={[key]:String(value)};load([]);
         $("#auditHeading").scrollIntoView({block:"nearest"});
       };
       body.querySelector(".audit-links").append(b);
     }
   } catch(error) {
     if(turn===serial) {
       body.textContent=error.message+" ";
       const retry=document.createElement("button");retry.className="btn";setButtonLabel(retry,"refresh","Retry event");
       retry.onclick=()=>expand(el,id,turn);body.append(retry);
     }
   } finally {el.removeAttribute("aria-busy");}
 }
 async function load(nextPages=pages) {
   const turn=++serial;
   result=null;
   if (!anchor) overview.replaceChildren();
   prev.disabled=next.disabled=download.disabled=true;
   status.textContent="Loading audit events…";box.replaceChildren();box.setAttribute("aria-busy","true");
   footer.hidden=true;renderContext();
   try {
     const r=await A.call("audit",{...filters,anchor,snapshotId,before:nextPages.at(-1),summary:true,overview:!anchor});
     if (turn!==serial) return;
     result=r;anchor=r.anchor;snapshotId ??= r.searchId;pages=nextPages;
     $("#coverage").textContent=(A.sim ? "Browser demonstration · " : "")+"History since "+timestamp.format(new Date(r.coverage));
     if (r.overview) renderOverview(r.overview);
     status.textContent="Page "+(pages.length+1)+" · "+r.rows.length+(r.rows.length===1 ? " event" : " events");
     prev.disabled=!pages.length;next.disabled=!r.more;download.disabled=false;
     footer.hidden=!r.rows.length || (!pages.length && !r.more);
     prevEnd.disabled=prev.disabled;nextEnd.disabled=next.disabled;
     $("#auditPageEnd").textContent="Page "+(pages.length+1);
     renderRows(r.rows);
     if (filters.id && r.rows.length===1) box.querySelector(".audit-row").open=true;
     box.querySelectorAll(".audit-row").forEach((el,i)=>el.ontoggle=event=>{if(event.target===el) expand(el,r.rows[i].id,turn);});
   } catch(error) {
     if(turn!==serial) return;
     status.textContent=error.message+" ";
     const retry=document.createElement("button");retry.className="btn";setButtonLabel(retry,"refresh","Retry search");
     retry.onclick=()=>load(nextPages);status.append(retry);
   } finally {if (turn===serial) box.setAttribute("aria-busy","false");}
 }
 form.onsubmit=event=>{
   event.preventDefault();filters=Object.fromEntries([...new FormData(form)].map(([k,v])=>[k,v.trim()]).filter(([,v])=>v));
   for (const key of ["since","until"]) if (filters[key]) filters[key]+="Z";
   anchor=null;snapshotId=null;back=[];load([]);
 };
 form.onreset=()=>{filters={};anchor=null;snapshotId=null;back=[];load([]);};
 next.onclick=()=>load([...pages,result.rows.at(-1).id]);
 prev.onclick=()=>load(pages.slice(0,-1));
 for (const [end,top] of [[prevEnd,prev],[nextEnd,next]]) end.onclick=()=>{
   top.click();$("#auditHeading").focus();
 };
 download.onclick=async()=>{
   const link=document.createElement("a");link.download="Mary-House-audit.csv";
   if (!A.sim) {
     link.href="/api/audit.csv?search="+encodeURIComponent(result.searchId);link.click();
     status.textContent="CSV download requested.";return;
   }
   const turn=serial;download.disabled=true;
   try {
     const r=await A.call("audit",{...filters,anchor,export:true});
     const url=URL.createObjectURL(new Blob(["\uFEFF",auditCsv(r.rows)],{type:"text/csv;charset=utf-8"}));
     link.href=url;link.click();setTimeout(()=>URL.revokeObjectURL(url),3000);
     if (turn===serial) status.textContent=r.rows.length+(r.rows.length===1 ? " event" : " events")+" exported.";
   } catch(error) {if (turn===serial) status.textContent=error.message;}
   finally {if (turn===serial) download.disabled=false;}
 };
 await load([]);
}
