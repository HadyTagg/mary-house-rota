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

// Text and action values are escaped here. Only details is pre-rendered markup.
export function plannerCard({style, title, time, icon, iconLabel, iconMinutes, markers=[], caption, action, actionLabel,
                             summary, details, dutyDay, selected=false}) {
  // Share the two lines on busy shifts so a third amount stays in view.
  const quantified=markers.filter(([, ,minutes])=>Number.isFinite(minutes));
  const leading=quantified.length>=3 && iconMinutes==null ? quantified[0] : null;
  const faceIcon=leading ? cardIcon(...leading) : cardIcon(icon,iconLabel,iconMinutes);
  const flags=markers.filter(marker=>marker!==leading).map(marker=>cardIcon(...marker)).join("");
  const face='<span class="shiftline">'+faceIcon+'<span class="card-title" title="'+escapeCard(title)+'">'+escapeCard(title)+'</span></span>'+
    '<span class="time" title="'+escapeCard(time)+'">'+escapeCard(time)+'</span>'+
    (flags || caption ? '<span class="card-indicators">'+flags+
      (caption ? '<span class="card-caption">'+escapeCard(caption)+'</span>' : '')+'</span>' : '');
  const totals=quantified
    .map(([,label,minutes])=>label+" "+compactDuration(minutes));
  if (Number.isFinite(iconMinutes)) totals.unshift((iconLabel || title)+" "+compactDuration(iconMinutes));
  const label=escapeCard(actionLabel || [title,time].filter(Boolean).join(", "));
  return '<div class="chip planner-card '+style+(selected ? ' sel' : '')+'">'+
    (action ? '<button type="button" class="card-face card-edit" data-'+action[0]+'="'+escapeCard(action[1])+
      '"'+(dutyDay==null ? "" : ' data-dutyday="'+escapeCard(dutyDay)+'"')+' aria-label="'+label+(totals.length ? ', '+escapeCard(totals.join(', ')) : '')+'">'+face+'</button>' : '<div class="card-face">'+face+'</div>')+
    '<details class="card-details"><summary aria-label="Details for '+escapeCard([title,summary || time].filter(Boolean).join(", "))+'" title="Card details">'+
    '<span class="visually-hidden">'+escapeCard(summary || title)+'</span></summary>'+
    '<div class="card-breakdown"><strong>'+escapeCard(title)+'</strong>'+details+'</div></details></div>';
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
