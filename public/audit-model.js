import {readAgencyDirectory} from "./agency-directory.js";
import {auditAreas} from "./audit-actions.js";
import {dayOfMinute, lastDutyDay, rotaDateInput} from "./rota-time.js";
import {sessionContext,clockMinutes,affectedDutyRanges,attendanceChangeRanges,payrollLocked,ranges,validDay,validWeek,copySourceShifts,absenceDuties,leaveTypes,payrollPeriods,trainingImpactDays,trainingBookingDays,trainingFinish} from "./core.js";
import {bookingRowShift,roleList,spanFor,individualLeaveTiming,sicknessTiming,attendanceBeforeSickness} from "./workforce.js";
// Build audit records from committed domain objects. Unlisted fields never leave this projection.
const fields = "workerId departure duties absenceDay context actualDay roleDay agencyId id person day week start end from to weeks title name role icon sex email payRef archived retiredFrom contract pattern once days kinds limit maxShifts maxConsecutive selectedDaysOnly firm kind parts credit status category minutes attended paid attendedInterval unpaidIntervals sickInterval fullAttendance review weekMinutes sickMinutes keepShifts duration mode people version length minimum roles band nurse senior support chef counts times female rows shift creditShift leave worked span cutoff absence intervals extraPaid eligible".split(" ");
function pickAudit(obj) {
  if (obj==null || typeof obj!=="object") return obj;
  if (Array.isArray(obj)) return obj.map(pickAudit);
  const result={};
  for(const key of fields) if(Object.hasOwn(obj,key)){
    if(key==="counts") result[key]=Object.fromEntries(Object.entries(obj[key]).filter(([,n])=>Number.isInteger(n)));
    else if(key==="times") result[key]=Object.fromEntries(Object.entries(obj[key]).filter(([k])=>["Early","Late","Night","Long day"].includes(k) || /^shift-[a-f0-9-]{36}$/.test(k)));
    else result[key]=pickAudit(obj[key]);
  }
  return result;
}
export function recoverPayrollDuties(ledger,events) {
  const missing=new Map(ledger.actuals
    .filter(a=>a.wholeShiftAbsent && !absenceDuties(null,a))
    .map(record=>[record.id,{record,category:record.category}]));
  let changed=0;
  // Events arrive newest first. Follow contiguous leave-category changes only.
  for (const event of events) {
    const entry=missing.get(event.record);
    const category=event.changes?.category;
    if (!entry || !category || event.type!=="outcome" || event.outcome!=="completed") continue;
    if (event.action==="actual" && category.after===entry.category) {
      if (leaveTypes.includes(category.before)) {
        entry.category=category.before;
        continue;
      }
      const previous=event.changes.intervals?.before;
      if (category.before==="Care worked" && previous?.length && previous.every(pair=>civilSpan(pair).length)) {
        entry.record.duties=structuredClone(previous);
        changed++;
      }
    }
    missing.delete(event.record);
  }
  return changed;
}
// Full-text audit searches require each whole word, in any order.
export function auditSearchTerms(text) {
  return [...new Set(text.normalize("NFC").toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [])];
}
export function auditEventTerms(event) {
  // Row IDs and timestamps have their own filters. Only the event document is indexed.
  const {id,stamp,...document}=event;
  return auditSearchTerms(JSON.stringify(document));
}
export function auditFilters(input) {
  const fields=["withChanges","area","q","actor","person","since","until","first","last","action","outcome","id","operation","anchor","before"];
  const filters=Object.fromEntries(fields.filter(key=>input[key]).map(key=>[key,String(input[key]).trim().slice(0,200)]).filter(([,value])=>value));
  for (const key of ["id","before","anchor"]) {
    if (filters[key] && (!/^\d{1,19}$/.test(filters[key]) || BigInt(filters[key])>9223372036854775807n)) throw Error("Enter a valid event number.");
  }
  for (const key of ["since","until"]) {
    if (filters[key] && !Number.isFinite(Date.parse(filters[key]))) throw Error("Enter a valid action time.");
  }
  if (filters.since && filters.until && Date.parse(filters.since)>Date.parse(filters.until)) throw Error("The end time must be on or after the start time.");
  if (filters.withChanges && filters.withChanges!=="yes") throw Error("Choose a valid change filter.");
  if (filters.area && !Object.hasOwn(auditAreas,filters.area) && filters.area!=="Other") throw Error("Choose an activity area.");
  return filters;
}
export function auditDateBounds(filters) {
  const first=filters.first ? rotaDateInput(filters.first) : null;
  const last=filters.last ? rotaDateInput(filters.last) : null;
  if (Number.isNaN(first) || Number.isNaN(last)) throw Error("Enter a valid rota or payroll date.");
  if (first!=null && last!=null && last<first) throw Error("The end date must be on or after the start date.");
  return {first,last};
}
function mergeAuditSpans(spans) {
  const result=[];
  for (const [a,b] of spans.filter(pair=>pair.every(Number.isInteger)).sort((x,y)=>x[0]-y[0])) {
    const last=result.at(-1);
    if(last && a<=last[1]+1) last[1]=Math.max(last[1],b);
    else result.push([a,b]);
  }
  return result;
}
// Keep the full attempted operation searchable when a conflict also supplies its own scope.
export function rejectedConflictScope(conflict,operation) {
  if (!conflict?.spans || !operation?.spans) return conflict;
  const spans=mergeAuditSpans([...operation.spans,...conflict.spans]);
  return {...conflict,spans,first:spans[0][0],last:spans.at(-1)[1],scope:{...operation.scope,...conflict.scope}};
}
function shiftAuditSpan(day,parts) {
  if(!Number.isInteger(day)) return [];
  if (!parts?.length) return [[day,day]];
  return mergeAuditSpans(ranges({day,parts}).flatMap(civilSpan));
}
function civilSpan(interval) {
  if (!Array.isArray(interval) || interval.length!==2 || !interval.every(Number.isInteger) || interval[1]<=interval[0]) return [];
  return [[dayOfMinute(interval[0]),lastDutyDay(interval[1])]];
}
// Use the same overnight interpretation as the booking form, including for a rejected save.
export function rejectedBookingScope(rows,shifts,storedRows=[],actuals=[],weeks=[]) {
  const spans=weeks.filter(validWeek).map(week=>[week*7,week*7+6]), references=new Set();
  for (const row of storedRows) {
    if (row.shift) spans.push(...(row.original?.intervals ?? []).flatMap(civilSpan),
      ...(row.original?.absence?.duties ?? []).flatMap(civilSpan));
  }
  for (const row of [...rows,...storedRows]) {
    if (!row) continue;
    if (row.creditShift && !row.shift) {
      if (shifts.some(s=>s.id===row.creditShift)) references.add(row.creditShift);
      if (validDay(row.day)) spans.push([row.day,row.day]);
      continue;
    }
    const shift=shifts.find(s=>s.id===row.shift);
    if (shift) {
      references.add(shift.id);
      if (storedRows.includes(row) && row.span) { spans.push(...civilSpan(row.span)); continue; }
      if (row.useDutyTimes && validDay(row.day)) {
        const original=storedRows.find(r=>r.shift===shift.id)?.original ?? actuals.find(a=>a.id===shift.id);
        try {
          spans.push(...civilSpan(individualLeaveTiming(shift,original,row.day,row.start,row.end).span));
          continue;
        } catch { spans.push([row.day,row.day]); }
      }
      if (row.start==null && row.end==null) {
        const record=actuals.find(a=>a.id===shift.id);
        spans.push(...(record?.intervals ?? []).flatMap(civilSpan),...(record?.absence?.duties ?? []).flatMap(civilSpan));
      }
      if (validDay(row.absenceDay) && Number.isInteger(row.start) && Number.isInteger(row.end)) {
        const lo=row.absenceDay*1440+row.start;
        spans.push(...civilSpan([lo,lo+clockMinutes(row.start,row.end)]));
        continue;
      }
      try {
        spans.push(...civilSpan(spanFor(shift,row.start ?? null,row.end ?? null)));
        continue;
      } catch { /* Invalid clock times still identify the original assignment. */ }
    }
    if (Number.isInteger(row.day)) spans.push([row.day,row.day]);
  }
  const dates=mergeAuditSpans(spans);
  return {...(dates.length ? {spans:dates,first:dates[0][0],last:dates.at(-1)[1]} : {}),
    ...(references.size ? {record:[...references][0],scope:{shifts:[...references]}} : {})};
}
export function rejectedAgencyScope(data,input) {
  const bookings=data.ledger.agencyBookings ?? [];
  const saved=bookings.find(b=>b.id===input.id);
  const source=input.workerId && readAgencyDirectory(data.ledger).workers.find(w=>w.id===input.workerId);
  const parts=Array.isArray(input.parts) && input.parts.length<=2 && input.parts.every(pair=>
    Array.isArray(pair) && pair.length===2 && pair.every(n=>Number.isInteger(n) && n>=0 && n<1440)) ? input.parts : [];
  const proposed=input.type==="agencyBooking" && validDay(input.day) ? shiftAuditSpan(input.day,parts) : [];
  const spans=mergeAuditSpans([...(saved ? shiftAuditSpan(saved.day,saved.parts) : []),...proposed]);
  const workers=[saved,source && {workerId:source.id,name:source.name}].filter(Boolean);
  return {type:"agency booking",record:saved?.id,spans,first:spans[0]?.[0],last:spans.at(-1)?.[1],
    people:[...new Set(workers.map(b=>b.workerId).filter(Boolean))],names:[...new Set(workers.map(b=>b.name).filter(Boolean))]};
}
export function bookingRejection(data,input) {
  const booking=data.ledger.bookings?.find(b=>b.id===input.id);
  const scope=rejectedBookingScope(Array.isArray(input.rows) ? input.rows : [],data.shifts,booking?.rows,data.ledger.actuals,[input.week,booking?.week]);
  // A Monday absence may be refused by the Sunday period that owns the assignment.
  // Include protected duty dates as well as the civil dates of the attempted booking.
  const affectedDates=[];
  const proposed=input.sicknessPeriod;
  if (validDay(proposed?.from) && validDay(proposed.to) && proposed.from<=proposed.to && proposed.to-proposed.from<366)
    affectedDates.push([proposed.from,proposed.to]);
  for (const row of [...(booking?.rows ?? []),...(Array.isArray(input.rows) ? input.rows : [])]) {
    const shift=row && bookingRowShift(data,booking?.person ?? input.person,row);
    if (!shift) continue;
    const actual=data.ledger.actuals.find(r=>r.id===shift.id);
    const restored=booking?.rows.includes(row) ? row.original : undefined;
    for (const range of attendanceChangeRanges(shift,actual,restored)) {
      for (const [first,last] of civilSpan(range)) {
        for (let day=first;day<=last;day++)
          if (payrollLocked(data.ledger,day)) affectedDates.push([day,day]);
      }
    }
  }
  if (affectedDates.length) {
    scope.spans=mergeAuditSpans([...(scope.spans ?? []),...affectedDates]);
    scope.first=scope.spans[0][0];
    scope.last=scope.spans.at(-1)[1];
  }
  const person=data.people.find(p=>p.id===(booking?.person ?? input.person ?? data.shifts.find(s=>s.id===scope.record)?.person));
  return {...scope,people:person ? [person.id] : [],names:person ? [person.name] : []};
}
// A blocked edit can touch disjoint weeks and two profiles. Keep the proposed scope separate
// from the original, and project only identifiers and dates into the search index.
export function rejectedShiftScope(data,route,input) {
  const edit=route==="shift";
  if (route==="decision" && input.type==="copyWeek") {
    const source=validWeek(input.week) ? copySourceShifts(data,input.week) : [];
    const affected=new Set(source.map(s=>s.person));
    const profiles=data.people.filter(p=>affected.has(p.id));
    const weekDates=week=>validWeek(week) ? mergeAuditSpans([[week*7,week*7],...source.flatMap(s=>
      shiftAuditSpan(s.day+(week-input.week)*7,s.parts))]) : [];
    const original=weekDates(input.week), proposed=weekDates(input.to);
    const spans=mergeAuditSpans([...original,...proposed]);
    return {type:"operation",scope:{shifts:source.map(s=>s.id),original,proposed},spans,
      first:spans[0]?.[0],last:spans.at(-1)?.[1],people:profiles.map(p=>p.id),names:profiles.map(p=>p.name)};
  }
  if (route==="decision" && input.type==="exceptionalPay") {
    const source=data.ledger.actuals.find(a=>a.id===input.id) ?? data.shifts.find(s=>s.id===input.id);
    const entry=source?.person===input.person && source.day===input.day ? source :
      data.ledger.payCredits?.find(c=>c.id===input.id && c.person===input.person && c.day===input.day);
    if (!entry) return {};
    return {type:"exceptional pay",record:entry.id,people:[entry.person],names:[data.people.find(p=>p.id===entry.person)?.name],
      first:entry.day,last:entry.day,spans:[[entry.day,entry.day]]};
  }
  const withdraw=route==="decision" && input.type==="withdraw";
  const departure=route==="decision" && input.type==="departure";
  if (!edit && !withdraw && !departure && !(route==="decision" && input.type==="actual")) return {};
  const shift=data.shifts.find(s=>s.id===input.id);
  const actual=data.ledger.actuals.find(a=>a.id===input.id);
  function dates(day,parts) {
    if (!validDay(day)) return [];
    if (!Array.isArray(parts) || parts.length>2 || !parts.every(pair=>Array.isArray(pair) && pair.length===2 &&
        pair.every(t=>Number.isInteger(t) && t>=0 && t<1440))) return [[day,day]];
    return shiftAuditSpan(day,parts);
  }
  const originalRanges=input.type==="actual" ? attendanceChangeRanges(shift,actual) : affectedDutyRanges(shift,actual);
  const original=mergeAuditSpans([...dates(shift?.day ?? actual?.day),...originalRanges.flatMap(civilSpan)]);
  const originalPerson=shift?.person ?? actual?.person;
  if (withdraw) {
    const profile=data.people.find(p=>p.id===originalPerson);
    return {type:"shift",record:shift?.id,spans:original,first:original[0]?.[0],last:original.at(-1)?.[1],
      people:profile ? [profile.id] : [],names:profile ? [profile.name] : []};
  }
  const proposedPerson=edit ? input.person : originalPerson;
  let proposed;
  if (departure) {
    proposed=validDay(input.absenceDay) ? [[input.absenceDay,input.absenceDay]] : [];
    if (shift) {
      const prior=actual && Object.hasOwn(actual,"beforeDeparture") ? attendanceBeforeSickness(shift,actual) : actual;
      try {
        const {span}=sicknessTiming(shift,prior,input.finish,shift.parts.at(-1)[1],input.absenceDay,true);
        proposed=civilSpan(span);
      } catch { /* An invalid time can still identify the attempted civil date. */ }
    }
  } else {
    const parts=edit ? input.parts : input.parts ?? (input.start!=null && input.end!=null ? [[input.start,input.end]] : null);
    let day=edit ? input.day : input.actualDay;
    if (!edit && day==null && shift && (!parts || ranges(shift).at(-1)[1]<(shift.day+1)*1440)) day=shift.day;
    proposed=dates(day,parts);
  }
  const spans=mergeAuditSpans([...original,...proposed]);
  const profiles=data.people.filter(p=>p.id===originalPerson || p.id===proposedPerson);
  return {type:edit ? "shift" : "outcome",record:shift?.id ?? actual?.id,
    scope:{original:{person:originalPerson,spans:original},proposed:{person:profiles.find(p=>p.id===proposedPerson)?.id,spans:proposed}},
    spans,first:spans[0]?.[0],last:spans.at(-1)?.[1],people:profiles.map(p=>p.id),names:profiles.map(p=>p.name)};
}
// A one-week contract and a dated agreement use the same civil dates on a
// refused change as on a completed one. An agreement move can reach two ranges.
export function rejectedWorkforceScope(data,input) {
  if (["close","unlock","payrollWindow"].includes(input.type)) return rejectedPayrollScope(data.ledger,input);
  let spans,record;
  if (input.type==="contract" && validWeek(input.week)) {
    const start=input.week*7;
    spans=[[start,start+(input.once ? 6 : 0)]];
    if (data.people.some(p=>p.id===input.person)) record=[input.person,input.week,!!input.once].join("/");
  } else if (input.type==="agreement" || input.type==="deleteAgreement") {
    const old=data.ledger.agreements?.find(a=>a.id===input.id && a.person===input.person);
    record=old?.id;
    if (input.type==="deleteAgreement") {
      return old ? {type:"agreement",record,spans:[[old.from,old.to]],first:old.from,last:old.to} : {};
    }
    const proposed=[input.from,input.to];
    spans=mergeAuditSpans([
      ...(old ? [[old.from,old.to]] : []),
      ...(proposed.every(validDay) && input.from<=input.to ? [proposed] : proposed.filter(validDay).map(day=>[day,day])),
    ]);
  }
  if (!spans?.length) return {};
  return {type:input.type,record,spans,first:spans[0][0],last:spans.at(-1)[1]};
}
// Audit the dates on the submitted form, even after another manager signs or unlocks it.
export function rejectedPayrollScope(ledger,input) {
  let start=input.start, end=input.weeks, type, record;
  if (input.type==="unlock") {
    const period=payrollPeriods(ledger).find(p=>p.weeks===end && p.version===input.version);
    if (!period) return {};
    start=period.start ?? 0;
    type="payroll unlock";
    record=start+"/"+period.version;
  } else if (input.type==="payrollWindow") {
    if (![4,5].includes(input.length)) return {};
    end=start+input.length;
    type="payroll settings";
    record="period";
  } else if (input.type==="close") {
    start=start ?? ledger.closed?.weeks ?? 0;
    type="signed payroll";
  } else return {};
  if (!validWeek(start) || !validWeek(end) || end<=start || end-start>5) return {};
  const first=start*7,last=end*7-1;
  return {type,...(record ? {record} : {}),first,last,spans:[[first,last]]};
}
export function rejectedTrainingScope(data,input) {
  const attendance=input.type==="attendance";
  const id=attendance ? input.session : input.id;
  const session=data.sessions.find(s=>s.id===id);
  if (!session && input.type!=="session") return {};
  const people=new Set(attendance ? [input.person] : [...(session?.people || []),
    ...(Array.isArray(input.people) ? input.people : [])]);
  const days=new Set([session?.day,input.day].filter(validDay));
  if (input.type==="session") {
    if (session) for (const day of trainingBookingDays(data,session)) days.add(day);
    if (validDay(input.day) && Array.isArray(input.people)) {
      const timed=input.mode==="timed";
      const proposed={id,day:input.day,people:input.people,context:sessionContext(input,session),
        start:timed ? input.start : null,end:timed ? trainingFinish(input.start,input.end) : null};
      for (const day of trainingBookingDays(data,proposed)) days.add(day);
    }
  } else if (session) {
    for (const day of trainingImpactDays(data,session,attendance ? input.person : undefined,attendance ? input : undefined)) days.add(day);
  }
  for (const p of data.people) {
    const entry=session && data.ledger.attendance[session.id+"-"+p.id];
    if (entry && (input.type==="deleteTraining" || people.has(p.id))) {
      people.add(p.id);
      days.add(entry.day ?? entry.event?.day ?? session.day);
    }
  }
  const profiles=data.people.filter(p=>people.has(p.id));
  const spans=mergeAuditSpans([...days].map(day=>[day,day]));
  return {type:attendance ? "attendance" : "session",record:session?.id,
    ...(session ? {scope:{course:session.title}} : {}),
    people:profiles.map(p=>p.id),names:profiles.map(p=>p.name),
    spans,first:spans[0]?.[0],last:spans.at(-1)?.[1]};
}
function bookingDays(rows,partsFor,outcomeSpans) {
  return (rows||[]).flatMap(row=>{
    const result=[[row.day,row.day]];
    if (row.span) return result.concat(civilSpan(row.span));
    if (!row.shift) return result;
    const parts=partsFor?.get(row.shift);
    if (parts?.length) {
      if (row.start==null) return result.concat(shiftAuditSpan(row.day,parts));
      const lo=validDay(row.absenceDay) ? row.absenceDay*1440+row.start : row.day*1440+row.start+(row.start<parts[0][0]?1440:0);
      return result.concat(civilSpan([lo,lo+clockMinutes(row.start,row.end)]));
    }
    return result.concat(outcomeSpans?.get(row.shift)||[]);
  });
}
function changedAbsenceDays(changes) {
  return ["before","after"].flatMap(side=>civilSpan(changes?.absence?.[side]?.span));
}
export function auditContext(events) {
  const outcomes=new Map();
  for(const e of events) if(e.type==="outcome") {
    if (!outcomes.has(e.operation)) outcomes.set(e.operation,new Map());
    outcomes.get(e.operation).set(e.record,changedAbsenceDays(e.changes));
  }
  return outcomes;
}
// Reconstruct older events in a search index without rewriting the issued history.
export function auditSpans(event,previousParts,partsFor,outcomes) {
  const base=event.spans ?? [[event.first,event.last ?? event.first]];
  if (event.type==="outcome") return mergeAuditSpans([...base,...changedAbsenceDays(event.changes),
    ...["before","after"].flatMap(side=>(event.changes?.intervals?.[side]||[]).flatMap(civilSpan))]);
  if (event.type==="leave") return mergeAuditSpans([...base,
    ...["before","after"].flatMap(side=>bookingDays(event.changes?.rows?.[side],partsFor,outcomes?.get(event.operation)))]);
  if (event.type==="contract" && Number.isInteger(event.first) &&
      (event.changes?.once?.after===true || event.changes?.once?.before===true || event.record?.endsWith("/true")))
    return mergeAuditSpans([...base,[event.first,event.first+6]]);
  if(event.spans) return event.spans;
  if(event.type==="shift") {
    const parts=event.changes?.parts;
    return mergeAuditSpans([...shiftAuditSpan(event.priorDay,parts?.before ?? previousParts),
      ...shiftAuditSpan(event.first,parts?.after ?? parts?.before ?? previousParts)]);
  }
  const end=event.last ?? (event.changes?.weeks?.after != null ? event.changes.weeks.after*7-1 : event.first);
  return mergeAuditSpans([[event.first,end]]);
}
export function auditSnapshot(d) {
  const l=d.ledger, records=new Map(), partsFor=new Map(d.shifts.map(s=>[s.id,s.parts]));
  const add=(type,id,value,person,first,last=first,key=id)=>{
    const people=[...new Set([person,...(value.people||[])].filter(Boolean))];
    records.set(type+"/"+key,{type,id:String(id),people,names:people.map(id=>(type==="agency booking" ? value.name : d.people.find(p=>p.id===id)?.name)||id),
      first,last,spans:type==="shift" ? shiftAuditSpan(first,value.parts) :
        type==="leave" ? mergeAuditSpans(bookingDays(value.rows,partsFor)) :
        mergeAuditSpans([[first,last ?? first],...civilSpan(value.absence?.span),...(absenceDuties(null,value) || []).flatMap(civilSpan),...(value.intervals||[]).flatMap(civilSpan)]),
      value:pickAudit(value),privatePhone:type==="profile" ? value.phone || undefined : undefined,privateNotes:value.notes, shiftNote:type==="shift" ? l.shiftNotes?.[id] : undefined, absenceReason:value.absenceReason,privateReason:value.reason,privateExtraReason:type==="outcome" ? value.extraReason || undefined : undefined});
  };
  for (const [id,changes] of Object.entries(l.shiftNameChanges ?? {}))
    for (const change of changes) add("shift name",id+"/"+change.day,change,null,change.day);
  for (const [id,entry] of Object.entries(l.shiftTypes ?? {})) add("shift type",id,entry);
  const directory=readAgencyDirectory(l);
  for (const a of directory.agencies) add("agency",a.id,{name:a.name,archived:a.archived,version:a.version});
  for (const w of directory.workers) add("agency worker",w.id,{name:w.name,agencyId:w.agencyId,archived:w.archived,version:w.version});
  for(const b of l.agencyBookings ?? [])add("agency booking",b.id,{...b,title:b.agency},b.workerId,b.day,lastDutyDay(ranges(b).at(-1)[1]));
  for(const s of d.shifts)add("shift",s.id,s,s.person,s.day);
  for(const p of d.people)add("profile",p.id,{...p,...l.profiles?.[p.id],contract:l.contracts[p.id],archived:!!l.archivedStaff?.[p.id]},p.id);
  for(const s of d.sessions)add("session",s.id,s,null,s.day);
  for(const [id,a] of Object.entries(l.attendance)){
    const s=d.sessions.find(s=>id.startsWith(s.id+"-")) || a.event;
    if(s)add("attendance",id,a,id.slice(s.id.length+1),a.day??s.day);
  }
  for(const b of l.bookings||[])add("leave",b.id,b,b.person,Math.min(...b.rows.map(x=>x.day)),Math.max(...b.rows.map(x=>x.day)));
  for(const c of l.payCredits ?? [])add("exceptional pay",c.id,{...c,reason:c.extraReason},c.person,c.day,c.day,JSON.stringify([c.id,c.person,c.day]));
  for(const a of l.actuals)add("outcome",a.id,a,a.person,a.day);
  for(const a of l.contractChanges||[])add("contract",[a.person,a.week,a.once].join("/"),a,a.person,a.week*7,a.week*7+(a.once ? 6 : 0));
  for(const o of l.agreementOverrides || [])add("agreement override",o.id,{id:o.id, person:o.person, day:o.day, shift:o.shift, status:o.status, reason:o.reason},o.person,o.day);
  for(const a of l.agreements||[])add("agreement",a.id,a,a.person,a.from,a.to);
  const overviewRoles = l.overviewRolesByBand ?? l.overviewRoles;
  if (overviewRoles) add("planner layout","shift overview roles",{roles:overviewRoles});
  if (l.plannerRoleOrder) add("planner layout","role order",{roles:l.plannerRoleOrder});
  for(const a of roleList(d))add("role",a.id,a);
  for(const [person,list] of Object.entries(l.roleDates||{}))for(const a of list)add("role assignment",person+"/"+a.day,a,person,a.day);
  for(const key of ["targets","shiftTimes","fridayLong"])for(const a of l[key]||[])add(key,[a.day,a.band||""].join("/"),a,null,a.day);
  if(l.payrollWindow)add("payroll settings","period",l.payrollWindow,null,l.payrollWindow.start*7,(l.payrollWindow.start+l.payrollWindow.length)*7-1);
  for(const [key,type] of [["publications","publication"],["periods","signed payroll"],["unlocks","payroll unlock"]]){
    for(const a of l[key]||[])add(type,[a.week??a.start??0,a.version].join("/"),a,null,(a.week??a.start??0)*7,a.weeks!=null?a.weeks*7-1:a.week*7+6);
  }
  return records;
}
// Keep disjoint affected dates when one decision changes multiple records.
export function operationAuditEvent(action,operation,changes) {
  const spans=mergeAuditSpans(changes.flatMap(event=>auditSpans(event)));
  return {action,operation,type:"operation",count:changes.length,spans,first:spans[0]?.[0],last:spans.at(-1)?.[1]};
}

export function savedShiftEvents(before,after,shift,prior,operation) {
  const events=auditChanges(before,after,prior ? "Edit shift" : "Add shift",operation);
  if (events.length) return events;
  const spans=shiftAuditSpan(shift.day,shift.parts);
  return [{action:"Save shift",record:shift.id,type:"shift",operation,people:[shift.person],
    spans,first:spans[0][0],last:spans.at(-1)[1]}];
}
export function auditChanges(before,after,action,operation,unlockReason) {
  const events=[];
  for(const key of new Set([...before.keys(),...after.keys()])){
    const a=before.get(key),b=after.get(key),r=b||a,changes={};
    for(const field of new Set([...Object.keys(a?.value||{}),...Object.keys(b?.value||{})])){
      const old=a?.value[field]??null,next=b?.value[field]??null;
      if(JSON.stringify(old)!==JSON.stringify(next))changes[field]={before:old,after:next};
    }
    if(a?.privatePhone!==b?.privatePhone)changes.phone={changed:true};
    if(a?.privateNotes!==b?.privateNotes)changes.notes={changed:true};
    if(a?.shiftNote!==b?.shiftNote)changes.shiftNote={changed:true};
    if(a?.absenceReason!==b?.absenceReason)changes.absenceReason={changed:true};
    if(a?.privateReason!==b?.privateReason)changes.reason=r.type==="payroll unlock"?{after:unlockReason}:{changed:true};
    if(a?.privateExtraReason!==b?.privateExtraReason)changes.extraReason={changed:true};
    if(!Object.keys(changes).length)continue;
    const spans=mergeAuditSpans([...(a?.spans||[]),...(b?.spans||[])]);
    events.push({action,operation,spans,type:r.type,record:r.id,people:[...new Set([...(a?.people||[]),...(b?.people||[])])],
      names:[...new Set([...(a?.names||[]),...(b?.names||[])])],first:r.first,last:r.last,changes,
      kind:r.value.kind,priorDay:a?.first,verb:!a?"created":!b?"removed":"changed"});
  }
  const attendees=[];
  for(const event of events.filter(e=>e.type==="session" && e.people.length>1)){
    for(const id of event.people){
      const row=after.get("session/"+event.record) ?? before.get("session/"+event.record);
      const previous=before.get("session/"+event.record);
      const name=row.names[row.people.indexOf(id)] ?? previous?.names[previous.people.indexOf(id)] ?? id;
      attendees.push({...event,type:"training booking",record:event.record+"/"+id,people:[id],names:[name],
        changes:{session:{after:event.record},...(event.changes.context ? {context:event.changes.context} : {}),...(event.changes.people?{booked:{
          before:(event.changes.people.before||[]).includes(id),after:(event.changes.people.after||[]).includes(id)}}:{})}});
    }
  }
  return events.concat(attendees);
}
export {auditCsv} from "./audit-csv.js";
