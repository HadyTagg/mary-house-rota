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

export function cardIcon(key, label) {
  const svg='<svg data-card-icon="'+escapeCard(key)+'" aria-hidden="true" viewBox="0 0 24 24"><path d="'+plannerIcons[key]+'"/></svg>';
  return label ? '<span class="card-symbol" role="img" aria-label="'+escapeCard(label)+'" title="'+escapeCard(label)+'">'+svg+'</span>' : svg;
}

export function cardKey(key, label) {
  return '<span class="key">'+cardIcon(key)+escapeCard(label)+'</span>';
}

// Text and action values are escaped here. Only details is pre-rendered markup.
export function plannerCard({style, title, time, icon, iconLabel, markers=[], caption, action, actionLabel,
                             summary, details, dutyDay, selected=false}) {
  const flags=markers.map(([key,label])=>cardIcon(key,label)).join("");
  const face='<span class="shiftline">'+cardIcon(icon,iconLabel)+'<span class="card-title" title="'+escapeCard(title)+'">'+escapeCard(title)+'</span></span>'+
    '<span class="time" title="'+escapeCard(time)+'">'+escapeCard(time)+'</span>'+
    (flags || caption ? '<span class="card-indicators">'+flags+
      (caption ? '<span class="card-caption">'+escapeCard(caption)+'</span>' : '')+'</span>' : '');
  const label=escapeCard(actionLabel || [title,time].filter(Boolean).join(", "));
  return '<div class="chip planner-card '+style+(selected ? ' sel' : '')+'">'+
    (action ? '<button type="button" class="card-face card-edit" data-'+action[0]+'="'+escapeCard(action[1])+
      '"'+(dutyDay==null ? "" : ' data-dutyday="'+escapeCard(dutyDay)+'"')+' aria-label="'+label+'">'+face+'</button>' : '<div class="card-face">'+face+'</div>')+
    '<details class="card-details"><summary aria-label="Details for '+escapeCard([title,summary || time].filter(Boolean).join(", "))+'" title="Card details">'+
    '<span class="visually-hidden">'+escapeCard(summary || title)+'</span></summary>'+
    '<div class="card-breakdown"><strong>'+escapeCard(title)+'</strong>'+details+'</div></details></div>';
}

export function trainingCard({title, time, status="Training", duration, segments, sessionId, review, unpaid}) {
  const absent=status==="Unavailable";
  const statusText=absent ? (unpaid ? "Unpaid absence" : "Sick leave") : status;
  const markers=[];
  if (segments?.some(s=>s.label==="Sick leave")) markers.push(["heart","Sick leave"]);
  if (segments?.some(s=>s.label==="Unpaid")) markers.push(["unpaid","Unpaid absence"]);
  if (segments?.some(s=>s.label==="Unavailable")) markers.push(["unavailable","Unavailable"]);
  if (review) markers.push(["alert","Attendance review required"]);
  const durationLabel=duration && [duration,status==="Booked" ? "booked" : status==="Attended" ? "attended" : "training"].join(" ");
  const details=(segments ? "" : cardLine([statusText,time].filter(Boolean).join(" · ")))+
    (durationLabel ? cardLine(durationLabel) : "")+
    (segments ? '<div class="attendance-breakdown">'+segments.map(s=>
      '<div class="attendance-segment'+(s.label==="Attended" ? ' attended' : '')+'">'+cardLine(s.label)+
      '<span class="segment-time">'+escapeCard(s.time)+'</span></div>').join("")+'</div>' : "")+
    (review ? cardLine("Attendance review required") : "");
  return plannerCard({title:title || "Training",time,caption:segments ? duration : durationLabel || statusText,style:"training"+(segments ? " attendance-card" : ""),
    icon:absent ? (unpaid ? "unpaid" : "heart") : "book",
    iconLabel:absent ? statusText : [statusText==="Training" ? "" : "Training",statusText,duration].filter(Boolean).join(" · "),
    markers,summary:[statusText,time].join(" "),details,
    action:sessionId ? ["session",sessionId] : null,
    actionLabel:[sessionId && "View session", title,statusText,time].filter(Boolean).join(", ")});
}
