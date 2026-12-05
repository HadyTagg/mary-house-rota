import {resolvedRoleIcon} from "./role-icons.js";
import {comparePlannerStaff} from "./staff-picker.js";
import {originalDirectory} from "./team-directory.js";
import {dayOfMinute,lastDutyDay} from "./rota-time.js";
import {bookingRowShift,roleTitle,orderedPlannerRoles} from "./workforce.js";
import {
  clock, validWeek, quarter, shiftName,
  roles,
  workingPublication,
  briefDutyTime, cardDates, elapsedLabel, intervalMinutes, cardTime, ranges, absentRanges, coverRanges, dutyPlacement, workInCell, splitDutyDays, dutyTime, actualGridDay, separateAbsence, gridAbsenceRanges, datedWholeAbsence,
  trainingRelease, shiftTrainingCover, plannerTrainingGroups, plannerTimeRows,
  timingUnresolved,
} from "./core.js";

function publishedTrainingTime(session,version) {
  const timed=version>=17 ? session.start!=null : session.start!==null;
  if (timed) return clock(session.start)+"–"+clock(session.end);
  if (version>=17 && session.credit%15!==0) return session.credit+(session.credit===1 ? " minute" : " minutes");
  const minutes=version>=3 ? quarter(session.credit) : session.credit;
  return (minutes / 60).toLocaleString("en-GB",{maximumFractionDigits:2})+" h";
}

// Combine only the timed parts of the same person's recorded attendance.
export function groupTrainingAttendance(activities, manager=false) {
  const groups=new Map();
  for (const part of activities) {
    if (!part.id || part.people.length!==1 || part.start==null || part.end==null ||
        !["Attended","Unavailable"].includes(part.status)) continue;
    const key=JSON.stringify([part.id,part.day,part.people[0]]);
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(part);
  }
  const replacements=new Map();
  for (const group of groups.values()) {
    if (group.length<2) continue;
    const attended=group.filter(part=>part.status==="Attended");
    if (attended.length!==1) continue;
    const segments=group.slice().sort((a,b)=>a.start-b.start).map(part=>({
      label:part.status==="Attended" ? "Attended" : manager ? (part.unpaid ? "Unpaid" : "Sick leave") : "Unavailable",
      time:clock(part.start)+"–"+clock(part.end),minutes:part.end-part.start,
    }));
    for (const part of group) replacements.set(part,null);
    replacements.set(attended[0],{...attended[0],segments});
  }
  return activities.map(part=>replacements.has(part) ? replacements.get(part) : part).filter(Boolean);
}

// Older issues omitted the course ID from an unavailable interval. Only link
// it when the frozen cover records identify one course for that person and time.
function compactPublishedSessions(issue) {
  const sessions=issue.sessions.map(part=>{
    if (part.id || part.status!=="Unavailable" || part.people.length!==1) return part;
    const matches=(issue.trainingBlocks ?? []).filter(block=>block.status==="Unavailable" &&
      block.day===part.day && block.people.includes(part.people[0]) &&
      block.start<=part.start && part.end<=block.end);
    const ids=new Set(matches.map(block=>block.id));
    return ids.size===1 ? {...part,id:matches[0].id} : part;
  });
  return groupTrainingAttendance(sessions);
}

export function latestPublication(ledger, week) {
  return ledger.publications.findLast(issue => issue.week === week);
}

// Every value in this object is rendered in the published planner.
export function publishedWeek(data, week, legacyDirectory=originalDirectory, viewerPerson, compact=false) {
  if (!validWeek(week))
    throw Error("Choose a valid rota week.");
  const p = latestPublication(data.ledger, week);
  if (!p) return { week, published: false };
  return {week, published:true, version:p.version, ...(p.shiftLabels ? {shiftLabels:p.shiftLabels} : {}), ...(p.shiftNameChanges ? {shiftNameChanges:p.shiftNameChanges} : {}), groups:publicationGroups(p,legacyDirectory,viewerPerson,compact)};
}

function publicationGroups(p,legacyDirectory,viewerPerson,compact,includeStaffIds=false) {
  const week=p.week;
  // Before editable profiles, publications used the fixed fictional directory.
  const legacyRoles = p.minima?.some((b) => b.role === "Chef")
    ? roles
    : roles.slice(0, 3);
  const directory =
    p.staff ?? (legacyDirectory?.() ?? []).filter((s) => legacyRoles.includes(s.role));
  const people=new Map(directory.map(s=>[s.id,{...s,days:Array.from({length:7},()=>[])}]));
  const dutyRoles=new Map();
  const actuals = new Map((p.absences ?? []).map((a) => [a.id, a]));
  // Untimed courses can reserve an entire day of cover. Only timed sessions
  // establish how many training minutes actually overlap the displayed duty.
  const timedTraining=compact ? [...(p.sessions ?? []).filter(s=>s.start!=null),
    ...(p.trainingBlocks ?? []).filter(s=>s.timed || s.start!==0 || s.end!==1440)] : [];
  for (const shift of p.shifts) {
    const record = actuals.get(shift.id);
    const person=people.get(shift.person);
    if (!person) continue;
    const addDuty=(day,entry)=>{
      const cell=person.days[day-week*7];
      if (!cell) return;
      if (p.shiftNotes?.[shift.id]) entry.shiftNote=p.shiftNotes[shift.id];
      cell.push(entry);
      dutyRoles.set(entry,p.shiftRoles?.[shift.id] ?? person.role);
    };
    const assignment = p.shiftRoles?.[shift.id];
    const extra = p.intervalsVersion
      ? [
          // Preserve text already issued in older snapshots.
          p.duties?.[shift.id] !== "Floor" ? p.duties?.[shift.id] : "",
          assignment &&
          assignment !== person.role
            ? roleTitle(p.roleLabels?.find((r) => r.id === assignment)?.name ?? assignment, assignment)
            : "",
        ]
          .filter(Boolean)
          .join(" · ")
      : "";
    const release=work=>trainingRelease(work,p.trainingBlocks ?? p.sessions ?? [],shift.person);
    let coverDetails, dutyDetail;
    if (p.intervalsVersion>=18) {
      if (shift.day<week*7 || shift.day>=week*7+7) continue;
      const work=coverRanges(shift,record), absent=absentRanges(shift,record);
      const crossDate=(record?.actualDay!=null && record.actualDay!==shift.day) ||
        [...ranges(shift),...work,...absent].some(([lo,hi])=>
        dayOfMinute(lo)!==shift.day || lastDutyDay(hi)!==shift.day);
      const cover=crossDate || compact ? shiftTrainingCover(work,p.trainingBlocks ?? [],shift.person) : null;
      if (compact && (cover.blocked.length || cover.unavailable.length || absent.length)) {
        coverDetails={};
        if (cover.blocked.length) {
          coverDetails.training=cardTime(cover.blocked,shift.day);
          const known=shiftTrainingCover(cover.blocked,timedTraining,shift.person).blocked;
          if (known.length) coverDetails.trainingMinutes=intervalMinutes(known);
        }
        const unavailable=[...cover.unavailable,...absent].sort((a,b)=>a[0]-b[0]);
        if (unavailable.length) {
          coverDetails.unavailable=cardTime(unavailable,shift.day,true);
          coverDetails.unavailableMinutes=intervalMinutes(unavailable);
        }
      }
      if (compact) {
        const rows=plannerTimeRows(shift.day,[
          {label:"On duty",spans:cover.available},
          {label:"Unavailable",spans:[...absent,...cover.unavailable]},
          ...plannerTrainingGroups(cover.blocked,timedTraining,shift.person),
        ]);
        // This is the staff disclosure. Only include availability and the
        // assignment information already visible in this issued week.
        dutyDetail={rows:timingUnresolved(shift,record) ? [] : rows,...(extra ? {assignment:extra} : {}),
          ...(shift.status==="Requested" ? {requested:true} : {})};
      }
      if (crossDate) {
        const {available,blocked,unavailable}=cover;
        const kind=available.length ? (p.reliefTeams?.[shift.id] ?? shift.kind) :
          timingUnresolved(shift,record) ? "Times unconfirmed" : "Unavailable";
        const lines=[];
        if (available.length) lines.push(cardTime(available,shift.day));
        if (absent.length) lines.push((available.length ? "Unavailable " : "")+cardTime(absent,shift.day,true));
        if (unavailable.length) lines.push("Unavailable "+cardTime(unavailable,shift.day,true));
        if (blocked.length) lines.push("Training affects cover "+cardTime(blocked,shift.day));
        if (shift.status==="Requested") lines.push("Requested");
        if (extra) lines.push(extra);
        const entry={kind,time:lines.join(" · ")};
        if (compact) {
          entry.dutyDetail=dutyDetail;
          if (coverDetails) entry.coverDetails=coverDetails;
          const shown=available.length ? available : absent.length ? absent : unavailable.length ? unavailable : blocked;
          entry.headline=shown.length>2 ? briefDutyTime(shown.slice(0,1),shift.day)+" +"+(shown.length-1)+" intervals" : briefDutyTime(shown,shift.day);
          if (shown.length>1 && shift.status!=="Requested") entry.periodCount=shown.length;
          if (shift.status==="Requested") entry.headline+=" · Requested";
          if (absent.length) entry.note=(available.length ? "Unavailable · " : "")+elapsedLabel(intervalMinutes(absent))+" · "+cardDates(absent);
          else if (unavailable.length) entry.note="Unavailable · "+cardDates(unavailable);
          else if (blocked.length) entry.note="Training · "+cardDates(blocked);
          else if (extra) entry.note=extra;
          else if (shown.length>1) entry.note="Duty intervals";
        }
        addDuty(shift.day,entry);
        continue;
      }
    }
    const {day,splitDays:dutyDays,absences,whole,work:duties}=p.intervalsVersion>=16 ?
      dutyPlacement(shift,record) : historicalPlacement(p,shift,record);
    for (const [start,end] of absences)
      addDuty(dayOfMinute(start),{kind:"Unavailable",...(compact ? {minutes:end-start} : {}),time:p.intervalsVersion>=16 ? dutyTime([start,end]) : clock(start)+"–"+clock(end)});
    if (whole) continue;
    const cell=person.days[day-week*7];
    if (!cell && !dutyDays) continue;
    if (dutyDays) {
      for (const dutyDay of dutyDays) {
        const startsOnDay=([start])=>dayOfMinute(start)===dutyDay;
        // Keep training fragments with their duty when it continues past midnight.
        const work=p.intervalsVersion>=11 ? release(workInCell(duties,dutyDays,dutyDay)) : release(duties).filter(startsOnDay);
        addDuty(dutyDay,work.length ?
          {kind:shift.kind,time:work.map(pair=>p.intervalsVersion>=11 ? dutyTime(pair) : pair.map(clock).join("–")).join(" / ")+(p.intervalsVersion>=9 && shift.status==="Requested" ? " · Requested" : "")+(extra ? " · "+extra : "")} :
          {kind:"Unavailable",time:""});
      }
      continue;
    }
    const intervals=p.intervalsVersion ? release(duties) : duties;
    const entry=intervals.length
        ? {
            kind: p.reliefTeams?.[shift.id] ?? shift.kind,
            time:
              intervals.map(([a, b]) => clock(a) + "–" + clock(b)).join(" / ") +
              (shift.status === "Requested" ? " · Requested" : "") +
              (extra ? " · " + extra : ""),
          }
        : {
            kind:
              p.intervalsVersion && timingUnresolved(shift, record)
                ? "Times unconfirmed"
                : "Unavailable",
            time: "",
          };
    if (coverDetails) entry.coverDetails=coverDetails;
    if (dutyDetail) {
      entry.dutyDetail=dutyDetail;
      if (intervals.length>1 && shift.status!=="Requested") entry.periodCount=intervals.length;
    }
    addDuty(day,entry);
  }
  const sessions=compact && p.sessions && p.intervalsVersion>=18 ? compactPublishedSessions(p) : p.sessions ?? [];
  for (const session of sessions) {
    const entry=session.status==="Unavailable" ? {kind:"Unavailable",...(compact ? {minutes:session.end-session.start} : {}),time:clock(session.start)+"–"+clock(session.end)} : {
      kind:"Training", ...(p.intervalsVersion>=4 ? {status:session.status} : {}),
      ...(p.intervalsVersion>=3 ? {title:session.title} : {}), time:publishedTrainingTime(session,p.intervalsVersion),
      ...(compact && p.intervalsVersion>=17 && Number.isFinite(session.credit) ? {duration:elapsedLabel(session.credit),minutes:session.credit} : {}),
      ...(compact && p.intervalsVersion>=17 && session.status==="Attended" && session.start!=null && session.credit!==session.end-session.start ? {recordedOnly:true} : {}),
      ...(session.segments ? {segments:session.segments} : {}),
    };
    for (const id of session.people) people.get(id)?.days[session.day-week*7]?.push(entry);
  }
  const issuedDuties={shifts:p.shifts,ledger:{actuals:p.absences ?? []}};
  for (const b of p.bookings ?? [])
    for (const r of b.rows)
      if (!r.shift && !(p.intervalsVersion>=18 && r.creditShift && bookingRowShift(issuedDuties,b.person,r)) && !(p.intervalsVersion>=3 && people.get(b.person)?.days[r.day-week*7]?.length))
        people
          .get(b.person)
          ?.days[r.day - week * 7]?.push({ kind: "Unavailable", time: "" });
  for (const booking of p.bookings ?? []) {
    if (booking.week !== week) continue;
    const person = people.get(booking.person);
    if (!person) continue;
    person.days = person.days.map(cell => {
      const available = cell.filter(entry => entry.kind !== "Unavailable");
      if (available.length) return p.intervalsVersion>=18 ? cell : available;
      const duties=cell.filter(entry=>entry.time || entry.shiftNote);
      return p.intervalsVersion>=10 && duties.length ? duties : [{kind:"Unavailable", time:""}];
    });
  }
  // Standalone time off remains visible beside a course on new issues. Staff see
  // the availability marker only. Earlier issues retain their original rendering.
  if (p.intervalsVersion>=13) for (const booking of p.bookings ?? []) {
    if (!["Compassionate leave","Maternity leave"].includes(booking.category)) continue;
    for (const row of booking.rows) {
      if (row.shift) continue;
      const cell=people.get(booking.person)?.days[row.day-week*7];
      if (cell?.every(item=>item.kind==="Training" && !item.segments)) cell.push({kind:"Unavailable",time:""});
    }
  }
  for (const b of p.agencyDuties ?? []) {
    if (!people.has(b.person)) people.set(b.person,{id:b.person,agency:true,name:"Agency · "+b.name,days:Array.from({length:7},()=>[])});
    const entry={kind:b.kind,time:b.time};
    people.get(b.person).days[b.day-week*7].push(entry);
    dutyRoles.set(entry,b.role);
  }
  const labels = (p.roleLabels ?? legacyRoles.map(id => ({id, name:id})))
    .map(r => ({...r, name:roleTitle(r.name, r.id)}));
  labels.sort((a,b) => a.name.localeCompare(b.name,"en-GB",{sensitivity:"base"}));
  const groups = orderedPlannerRoles(labels, p.plannerRoleOrder).map(role=>{
    const staff=[];
    for (const person of people.values()) {
      const label={name:person.name,...(person.agency ? {agency:true} : {}),...(includeStaffIds ? {id:person.id} : {}),...(viewerPerson===person.id ? {self:true} : {})};
      if (p.intervalsVersion>=14) {
        const days=person.days.map((cell,i)=>cell.filter(entry=>
          (dutyRoles.get(entry) ?? person.dayRoles?.[i] ?? person.role)===role.id));
        if (person.role===role.id || person.dayRoles?.includes(role.id) || days.some(cell=>cell.length))
          staff.push({...label,days});
      } else if (person.role===role.id) staff.push({...label,days:person.days});
    }
    return {role:role.name,icon:resolvedRoleIcon(role.id,role.icon),staff};
  }).filter(group=>group.staff.length);
  return groups;
}

export function hasUnpublishedChanges(data,week) {
  const issued=latestPublication(data.ledger,week);
  const working=workingPublication(data,week);
  // Include staff identity so identically named colleagues keep their own assignments.
  const staffView=issue=>publicationGroups(issue,originalDirectory,undefined,true,true);
  const draft=staffView(working);
  if (!issued) return draft.some(group=>group.staff.some(person=>person.days.some(day=>day.length)));
  const signature=groups=>JSON.stringify(groups.map(({role,icon,staff})=>({
    role, icon, staff:staff.sort(comparePlannerStaff),
  })));
  const kinds = new Set([working,issued].flatMap(p=>[...Object.keys(p.shiftLabels ?? {}),...Object.keys(p.shiftNameChanges ?? {})]));
  return [...kinds].some(kind => Array.from({length:7},(_,i)=>week*7+i).some(day=>
    shiftName(working,kind,day) !== shiftName(issued,kind,day))) ||
    signature(draft)!==signature(staffView(issued));
}
function historicalPlacement(p,shift,record) {
  const day=p.intervalsVersion>=6 ? actualGridDay(shift,record,p.intervalsVersion>=16) : p.intervalsVersion===5 ? record?.actualDay ?? shift.day : shift.day;
  const span=p.intervalsVersion>=6 && separateAbsence(shift,record,p.intervalsVersion>=15,day);
  const dutyDays=p.intervalsVersion>=8 ? splitDutyDays(shift,record,p.intervalsVersion>=11) : p.intervalsVersion===7 && versionSevenDutyDays(shift,record);
  const absences=p.intervalsVersion>=8 ? gridAbsenceRanges(shift,record,p.intervalsVersion>=9,p.intervalsVersion>=10,dutyDays,p.intervalsVersion>=12,p.intervalsVersion>=15,day) : (span ? [span] : []);
  const whole=p.intervalsVersion>=9 && datedWholeAbsence(shift,record,p.intervalsVersion>=10,p.intervalsVersion>=12);
  const work=p.intervalsVersion ? coverRanges(shift,record) : legacyPublishedRanges(shift,record);
  return {day,splitDays:dutyDays,absences,whole,work};
}
// Version seven issued two dated duties only when midnight fell strictly inside their break.
function versionSevenDutyDays(shift,record) {
  if (shift.kind!=="Split" || record?.absence) return null;
  const work=coverRanges(shift,record);
  if (work.length!==2) return null;
  const secondDay=dayOfMinute(work[1][0]);
  return work[0][1]<secondDay*1440 ? [dayOfMinute(work[0][0]),secondDay] : null;
}
// Older issues interpreted only explicit absence flags and timed departures.
function legacyPublishedRanges(shift, r) {
  if (r?.absence || r?.wholeShiftAbsent)
    return coverRanges(shift, { ...r, review: false, pending: true });
  return coverRanges(shift);
}
