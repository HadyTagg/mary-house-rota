// The face and disclosure are siblings so editing a shift never expands it.
export const plannerIcons = {
  early: "M3 17h18 M2 20h20 M7 16a5 5 0 0 1 10 0 M12 3v4 M4 9l3 2 M20 9l-3 2",
  late: "M3 17h18 M2 20h20 M7 16a5 5 0 0 1 10 0 M12 3v5 M9 5l3 3 3-3",
  sun: "M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M12 2v3 M12 19v3 M2 12h3 M19 12h3 M5 5l2 2 M17 17l2 2 M5 19l2-2 M17 7l2-2",
  moon: "M20 15A9 9 0 0 1 9 3a9 9 0 0 0 11 12z",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M12 6v6l4 2",
  book: "m2 9 10-5 10 5-10 5z M5 11v5c4 3 10 3 14 0v-5 M22 9v7",
  heart: "M20 5a5 5 0 0 0-8 1 5 5 0 0 0-8-1c-3 3-2 6 1 9l7 6 7-6c3-3 4-6 1-9Z",
  unpaid: "M3 5h18v14H3z M7 12h10",
  unavailable: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M8 12h8",
  alert: "M11 4 2 20h20L13 4z M12 9v5 M12 17h.01",
  cal: "M3 5h18v16H3z M7 3v4 M17 3v4 M3 10h18",
  people: "M9 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M2 21v-2a7 7 0 0 1 14 0v2 M16 5a4 4 0 0 1 0 7 M18 15c3 1 4 3 4 6",
  sprout: "M12 21v-7 M12 15C6 15 3 12 3 7c5 0 9 2 9 8Z M12 12c0-6 4-9 9-9 0 6-4 9-9 9Z",
};

export const leaveStyles = {
  "Annual leave": ["annual","cal"],
  "Compassionate leave": ["compassionate","people"],
  "Maternity leave": ["maternity","sprout"],
};
const cardStyles = {
  Early: ["early", "early"],
  Late: ["late", "late"],
  "Long day": ["long", "sun"],
  Night: ["night", "moon"],
  Training: ["training", "book"],
  ...leaveStyles,
  Unavailable: ["custom", "unavailable"],
  "Times unconfirmed": ["custom", "alert"],
  Split: ["split", "clock"],
  Custom: ["custom", "clock"],
};
export const styleOf = kind => Object.hasOwn(cardStyles,kind) ? cardStyles[kind] : cardStyles.Custom;

const symbols = {"&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"};
const escapeCard = value => String(value ?? "").replace(/[&<>"']/g, ch => symbols[ch]);
export const cardLine = text => '<span>'+escapeCard(text)+'</span>';

function compactDuration(minutes) {
  if (!Number.isFinite(minutes)) return "";
  const hours=Math.floor(minutes/60), remaining=minutes%60;
  return (hours ? hours+"h" : "")+(remaining || !hours ? remaining+"m" : "");
}

export function detailSection(heading,content) {
  return content ? '<section class="detail-section"><h4>'+escapeCard(heading)+'</h4>'+content+'</section>' : "";
}

export function detailTimeline(heading,rows) {
  if (!rows.length) return "";
  const items=rows.map(({date,label,time,minutes,description})=>
    '<li>'+(date ? '<span class="timeline-date">'+escapeCard(date)+'</span>' : '')+
    '<span class="timeline-label">'+escapeCard(label)+'</span> '+
    '<span class="timeline-clock">'+escapeCard(time)+'</span>'+
    (Number.isFinite(minutes) ? ' <span class="timeline-duration">'+compactDuration(minutes)+'</span>' : '')+
    (description ? '<span class="timeline-description">'+escapeCard(description)+'</span>' : '')+'</li>').join("");
  return detailSection(heading,'<ol class="card-timeline">'+items+'</ol>');
}

export function cardIcon(key, label, minutes) {
  const svg='<svg data-card-icon="'+escapeCard(key)+'" aria-hidden="true" viewBox="0 0 24 24"><path d="'+plannerIcons[key]+'"/></svg>';
  const amount=compactDuration(minutes);
  const title=[label,amount].filter(Boolean).join(" · ");
  const symbol=label ? '<span class="card-symbol" role="img" aria-label="'+escapeCard(label)+'" title="'+escapeCard(title)+'">'+svg+'</span>' : svg;
  return amount ? '<span class="card-measure">'+symbol+'<span>'+amount+'</span></span>' : symbol;
}

export function cardKey(key, label) {
  return '<span class="key">'+cardIcon(key)+escapeCard(label)+'</span>';
}

// Measure the actual badge text. A 15m badge and a 10h45m badge need different space.
function fitCardStatuses(strip) {
  const card=strip.closest(".planner-card");
  const more=card.querySelector(".card-more");
  const css=getComputedStyle(strip);
  const width=strip.getBoundingClientRect().width-parseFloat(css.paddingRight);
  if (width<=0) return;
  const gap=parseFloat(css.columnGap);
  const badges=Array.from(strip.querySelectorAll(".card-status"), element=>({
    element,width:element.getBoundingClientRect().width
  }));
  const total=badges.reduce((sum,badge)=>sum+badge.width,0)+gap*(badges.length-1);
  const omitted=new Set();
  if (total>width) {
    let remaining=width-parseFloat(getComputedStyle(more).width);
    // Reserve warnings first, then fit the greatest number of complete badges.
    // The DOM retains the usual reading order regardless of which badges fit.
    for (const {width} of badges.filter(b=>b.element.hasAttribute("data-warning"))) remaining-=width+gap;
    for (const {element,width} of badges.filter(b=>!b.element.hasAttribute("data-warning")).sort((a,b)=>a.width-b.width)) {
      if (width+gap<=remaining) remaining-=width+gap;
      else omitted.add(element);
    }
  }
  const section=card.querySelector(".extra-statuses");
  const rows=section.querySelectorAll("li");
  badges.forEach(({element},index)=>{
    const hidden=omitted.has(element);
    element.toggleAttribute("data-overflowed",hidden);
    rows[index].hidden=!hidden;
  });
  const count=omitted.size;
  const kind=strip.querySelector(".card-kind-symbol");
  if (kind) {
    const used=badges.reduce((sum,b)=>sum+(omitted.has(b.element) ? 0 : b.width+gap),0)+
      (count ? parseFloat(getComputedStyle(more).width)+gap : 0);
    kind.toggleAttribute("data-overflowed",kind.getBoundingClientRect().width+used>width);
  }
  if (!count && more===document.activeElement) card.querySelector("summary").focus({preventScroll:true});
  more.hidden=section.hidden=!count;
  strip.toggleAttribute("data-has-more",Boolean(count));
  if (count) {
    more.textContent="+"+count;
    const names=badges.filter(({element})=>omitted.has(element)).map(({element})=>element.title).join(", ");
    more.title=names;
    more.setAttribute("aria-label",count+" more "+(count===1 ? "status" : "statuses")+" for "+card.querySelector(".card-title").textContent+" · "+names);
  }
}

export function installCardStatuses() {
  const observer=new ResizeObserver(entries=>{
    const strips=new Set(entries.map(({target})=>target.closest("rota-card-statuses")));
    for (const strip of strips) if (strip?.isConnected) fitCardStatuses(strip);
  });
  let sequence=0;
  customElements.define("rota-card-statuses",class extends HTMLElement {
    connectedCallback() {
      const card=this.closest(".planner-card");
      const details=card.querySelector(".card-details");
      const more=card.querySelector(".card-more");
      details.id ||= "planner-card-details-"+(++sequence);
      more.setAttribute("aria-controls",details.id);
      more.onclick=()=>{details.open=!details.open;};
      details.ontoggle=()=>more.setAttribute("aria-expanded",String(details.open));
      observer.observe(this);
      for (const badge of this.querySelectorAll(".card-status")) observer.observe(badge);
    }
    disconnectedCallback() {
      observer.unobserve(this);
      for (const badge of this.querySelectorAll(".card-status")) observer.unobserve(badge);
    }
  });
}

// Text and action values are escaped here. Only details is pre-rendered markup.
export function plannerCard({style, title, time, icon, iconLabel, iconMinutes, markers=[], caption, action, actionLabel,
                             summary, details, dutyDay, selected=false}) {
  // A plain shift glyph repeats the title, so timed badges take priority in the footer.
  const decorative=markers.length && !iconLabel && !Number.isFinite(iconMinutes) && icon!=="alert";
  if (!decorative)
    markers=[[icon,iconLabel || title,iconMinutes],...markers];
  const flags=markers.map(([key,label,minutes])=>'<span class="card-status"'+(key==="alert" ? ' data-warning' : '')+
    ' title="'+escapeCard([label,compactDuration(minutes)].filter(Boolean).join(" · "))+'">'+cardIcon(key,label,minutes)+'</span>').join("");
  const captionHtml=caption ? '<span class="card-caption">'+escapeCard(caption)+'</span>' : '';
  const kind=decorative ? '<span class="card-kind-symbol" aria-hidden="true">'+cardIcon(icon)+'</span>' : '';
  const canOverflow=decorative || markers.length>1 || Number.isFinite(markers[0][2]);
  const tag=canOverflow ? "rota-card-statuses" : "span";
  const strip='<'+tag+' class="card-indicators">'+kind+flags+captionHtml+'</'+tag+'>';
  const extra=canOverflow ? '<section class="detail-section extra-statuses" hidden><h4>Additional statuses</h4><ul>'+
    markers.map(([key,label,minutes])=>'<li>'+cardIcon(key)+'<span>'+escapeCard(label)+
      (Number.isFinite(minutes) ? ' · '+compactDuration(minutes) : '')+'</span></li>').join("")+'</ul></section>' : '';
  const face='<span class="shiftline"><span class="card-title" title="'+escapeCard(title)+'">'+escapeCard(title)+'</span></span>'+
    '<span class="time" title="'+escapeCard(time)+'">'+escapeCard(time)+'</span>'+strip;
  const totals=markers.filter(([,label,minutes])=>label!==title || Number.isFinite(minutes))
    .map(([,label,minutes])=>[label,compactDuration(minutes)].filter(Boolean).join(" "));
  const label=escapeCard(actionLabel || [title,time].filter(Boolean).join(", "));
  return '<div class="chip planner-card '+style+(selected ? ' sel' : '')+'">'+
    (action ? '<button type="button" class="card-face card-edit" data-'+action[0]+'="'+escapeCard(action[1])+
      '"'+(dutyDay==null ? "" : ' data-dutyday="'+escapeCard(dutyDay)+'"')+' aria-label="'+label+(totals.length ? ', '+escapeCard(totals.join(', ')) : '')+'">'+face+'</button>' : '<div class="card-face">'+face+'</div>')+
    (canOverflow ? '<button type="button" class="card-more" aria-expanded="false" hidden></button>' : '')+
    '<details class="card-details"><summary aria-label="Details for '+escapeCard([title,summary || time].filter(Boolean).join(", "))+'" title="Card details">'+
    '<span class="visually-hidden">'+escapeCard(summary || title)+'</span></summary>'+
    '<div class="card-breakdown"><strong>'+escapeCard(title)+'</strong>'+extra+details+'</div></details></div>';
}

export function trainingCard({title, date, time, status="Training", duration, minutes, segments, sessionId, review, unpaid, recordedOnly}) {
  const absent=status==="Unavailable";
  const statusText=absent ? (unpaid ? "Unpaid absence" : "Sick leave") : status;
  const markers=[];
  for (const [label,key,name] of [["Sick leave","heart","Sick leave"],["Unpaid","unpaid","Unpaid absence"],["Unavailable","unavailable","Unavailable"]]) {
    const parts=segments?.filter(s=>s.label===label);
    if (parts?.length) markers.push([key,name,parts.reduce((sum,s)=>sum+s.minutes,0)]);
  }
  if (review) markers.push(["alert","Attendance review required"]);
  const durationLabel=duration && [duration,status==="Booked" ? "booked" : status==="Attended" ? "attended" : "training"].join(" ");
  let details;
  if (segments) {
    const attended=segments.findIndex(part=>part.label==="Attended");
    const lines=segments.map((part,i)=>{
      let label=part.label;
      if (attended>=0 && label==="Unpaid") label=i<attended ? "Late arrival · unpaid" : "Left early · unpaid";
      if (attended>=0 && i>attended && label==="Sick leave") label="Left sick";
      return '<li class="attendance-segment">'+cardLine(label)+' <span class="segment-time">'+escapeCard(part.time)+'</span>'+
        (Number.isFinite(part.minutes) ? ' <span class="timeline-duration">'+compactDuration(part.minutes)+'</span>' : '')+'</li>';
    });
    details=detailSection("Session attendance",'<ol class="attendance-breakdown">'+lines.join("")+'</ol>');
  } else if (recordedOnly) {
    details=detailSection("Scheduled session",cardLine(time))+detailSection("Attendance",cardLine(durationLabel)+cardLine("Arrival and finish times unconfirmed"));
  } else {
    const hasClock=time?.includes("–");
    details=detailSection(statusText,cardLine(time)+(hasClock && minutes!=null ? cardLine(duration || compactDuration(minutes)) : ""));
  }
  const attendanceNote=review ? detailSection("Needs attention",cardLine("Check the recorded attendance times.")) : "";
  return plannerCard({title:title || "Training",time,caption:segments ? "" : statusText,iconMinutes:minutes,style:"training"+(segments ? " attendance-card" : ""),
    icon:absent ? (unpaid ? "unpaid" : "heart") : "book",
    iconLabel:absent ? statusText : [statusText==="Training" ? "" : "Training",statusText].filter(Boolean).join(" · "),
    markers,summary:[statusText,time].join(" "),details:(date ? cardLine(date) : "")+details+attendanceNote,
    action:sessionId ? ["session",sessionId] : null,
    actionLabel:[sessionId && "View session", title,statusText,time].filter(Boolean).join(", ")});
}
