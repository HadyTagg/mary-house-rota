import {comparePlannerStaff} from "./staff-picker.js";
import {originalDirectory} from "./team-directory.js";
import {dayOfMinute,lastDutyDay} from "./rota-time.js";
import {bookingRowShift,roleTitle,orderedPlannerRoles} from "./workforce.js";
import {
  clock, validWeek, quarter,
  roles,
  workingPublication,
  briefDutyTime, cardDates, elapsedLabel, intervalMinutes, cardTime, ranges, absentRanges, coverRanges, dutyPlacement, workInCell, splitDutyDays, dutyTime, actualGridDay, separateAbsence, gridAbsenceRanges, datedWholeAbsence,
  trainingRelease, shiftTrainingCover,
  timingUnresolved,
} from "./core.js";

function publishedTrainingTime(session,version) {
  const timed=version>=17 ? session.start!=null : session.start!==null;
  if (timed) return clock(session.start)+"–"+clock(session.end);
  if (version>=17 && session.credit%15!==0) return session.credit+(session.credit===1 ? " minute" : " minutes");
  const minutes=version>=3 ? quarter(session.credit) : session.credit;
  return (minutes / 60).toLocaleString("en-GB",{maximumFractionDigits:2})+" h";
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
  return {week, published:true, version:p.version, groups:publicationGroups(p,legacyDirectory,viewerPerson,compact)};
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
            ? roleTitle(p.roleLabels?.find((r) => r.id === assignment)?.name ?? assignment)
            : "",
        ]
          .filter(Boolean)
          .join(" · ")
      : "";
    const release=work=>trainingRelease(work,p.trainingBlocks ?? p.sessions ?? [],shift.person);
    if (p.intervalsVersion>=18) {
      if (shift.day<week*7 || shift.day>=week*7+7) continue;
      const work=coverRanges(shift,record), absent=absentRanges(shift,record);
      const crossDate=(record?.actualDay!=null && record.actualDay!==shift.day) ||
        [...ranges(shift),...work,...absent].some(([lo,hi])=>
        dayOfMinute(lo)!==shift.day || lastDutyDay(hi)!==shift.day);
      if (crossDate) {
        const {available,blocked,unavailable}=shiftTrainingCover(work,p.trainingBlocks ?? [],shift.person);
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
          const shown=available.length ? available : absent.length ? absent : unavailable.length ? unavailable : blocked;
          entry.headline=shown.length>2 ? briefDutyTime(shown.slice(0,1),shift.day)+" +"+(shown.length-1)+" intervals" : briefDutyTime(shown,shift.day);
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
      addDuty(dayOfMinute(start),{kind:"Unavailable",time:p.intervalsVersion>=16 ? dutyTime([start,end]) : clock(start)+"–"+clock(end)});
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
    addDuty(day,
      intervals.length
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
          },
    );
  }
  for (const s of p.sessions ?? [])
    for (const id of s.people) {
      people
        .get(id)
        ?.days[
          s.day - week * 7
        ]?.push(s.status==="Unavailable" ? {kind:"Unavailable",time:clock(s.start)+"–"+clock(s.end)} : { kind: "Training", ...(p.intervalsVersion>=4 ? {status:s.status} : {}), ...(p.intervalsVersion>=3 ? {title:s.title} : {}), time:publishedTrainingTime(s,p.intervalsVersion) });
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
      if (cell?.every(item=>item.kind==="Training")) cell.push({kind:"Unavailable",time:""});
    }
  }
  const labels = [...(p.roleLabels ?? legacyRoles.map(id => ({id, name:id})))];
  labels.sort((a,b) => roleTitle(a.name).localeCompare(roleTitle(b.name),"en-GB",{sensitivity:"base"}));
  const groups = orderedPlannerRoles(labels, p.plannerRoleOrder).map(role=>{
    const staff=[];
    for (const person of people.values()) {
      const label={name:person.name,...(includeStaffIds ? {id:person.id} : {}),...(viewerPerson===person.id ? {self:true} : {})};
      if (p.intervalsVersion>=14) {
        const days=person.days.map((cell,i)=>cell.filter(entry=>
          (dutyRoles.get(entry) ?? person.dayRoles?.[i] ?? person.role)===role.id));
        if (person.role===role.id || person.dayRoles?.includes(role.id) || days.some(cell=>cell.length))
          staff.push({...label,days});
      } else if (person.role===role.id) staff.push({...label,days:person.days});
    }
    return {role:roleTitle(role.name),staff};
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
  const signature=groups=>JSON.stringify(groups.map(({role,staff})=>({
    role, staff:staff.sort(comparePlannerStaff),
  })));
  return signature(draft)!==signature(staffView(issued));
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
