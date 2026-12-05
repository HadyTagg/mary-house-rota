import {shiftName} from "./shift-names.js";
export {shiftName} from "./shift-names.js";
import {readAgencyDirectory, manageAgencyProfile, resolveAgencyBooking} from "./agency-directory.js";
import {latestEffective, dateLabel, clock, londonDay, validDay, validWeek, dayOfMinute, lastDutyDay, dutyDates, weekOfDay, dayOfWeek, minuteOfDay} from "./rota-time.js";
export {epoch, dateAt, dateLabel, clock, londonDay, validDay, validWeek} from "./rota-time.js";
import {
  roleList, isArchived, visibleInWeek,
  contractAt,
  agreementConflicts, agreementWorkloads,
  segments, absenceCredit, reconciledAbsenceCredit, absenceOutcome, sicknessTiming,
  bookingFor, pairedAttendance, recordedWorkAfterLeave, attendanceBeforeSickness,
  workforceDecision, sickPeriodOn,
} from "./workforce.js";
export const roles = [
  "Registered nurse",
  "Senior support",
  "Support worker",
  "Chef",
  "Housekeeper",
  "Laundry assistant",
  "Maintenance supervisor",
  "Activity coordinator",
  "Therapy lead",
];
export const groups = [
  "Registered nurses",
  "Senior support workers",
  "Support workers",
  "Chefs",
  "Housekeepers",
  "Laundry assistants",
  "Maintenance supervisors",
  "Activity coordinators",
  "Therapy leads",
];
export const quarter = minutes => Math.round(minutes / 15) * 15;
export function clockMinutes(start, end) {
  return end - start + (end < start ? 1440 : 0);
}
export const durationOf = parts => parts.reduce((total, [start,end]) => total + clockMinutes(start,end), 0);
export function shiftCredit(parts) {
  if (!Array.isArray(parts) || !parts.length || parts.some(pair => !Array.isArray(pair) ||
      pair.length !== 2 || pair.some(t => !Number.isInteger(t) || t < 0 || t >= 1440) || pair[0] === pair[1]))
    throw Error("Enter a valid start and finish for each interval.");
  const elapsed = durationOf(parts);
  if (elapsed > 1440) throw Error("Shift intervals exceed 24 hours.");
  return quarter(elapsed);
}
// Clock pairs can cross midnight. Resolved duty intervals already include their dates.
export function intervalMinutes(intervals) {
  return intervals.reduce((total, [start, end]) => total + end - start, 0);
}

function shiftTemplate(start, end) {
  return [start, end, shiftCredit([[start, end]])];
}
export const templates = {
  Early: shiftTemplate(450, 870),
  Late: shiftTemplate(840, 1260),
  "Long day": shiftTemplate(450, 1260),
  Night: shiftTemplate(1230, 480),
  Custom: shiftTemplate(540, 1020),
  Split: shiftTemplate(450, 750),
};
const fixedShiftKinds = ["Custom", "Split"];
export function isFixedShiftKind(kind) {
  return fixedShiftKinds.includes(kind);
}
const shiftNameOrder = new Intl.Collator("en-GB",{sensitivity:"base",numeric:true});
export function shiftKinds(ledger, day = londonDay()) {
  const added = Object.keys(ledger?.shiftTypes ?? {}).filter(id => !Object.hasOwn(templates,id));
  return [...Object.keys(templates), ...added].sort((a,b) => Number(isFixedShiftKind(a))-Number(isFixedShiftKind(b)) ||
    shiftNameOrder.compare(shiftName(ledger,a,day),shiftName(ledger,b,day)));
}
export function namedShiftKinds(ledger, day) {
  return shiftKinds(ledger,day).filter(id => !isFixedShiftKind(id));
}
export function shiftRetiredOn(ledger, kind, day) {
  const type = ledger?.shiftTypes?.[kind];
  return type?.retiredFrom != null ? day >= type.retiredFrom : !!type?.archived;
}
export function activeShiftKinds(ledger, day = londonDay()) {
  return shiftKinds(ledger,day).filter(id => !shiftRetiredOn(ledger,id,day));
}
function checkBookableKind(ledger,kind,day,prior) {
  if (shiftRetiredOn(ledger,kind,day) && !(prior?.kind === kind && prior.day === day))
    throw Error(shiftName(ledger,kind,day)+" is retired on this date. Choose another shift type.");
}
function knownShift(ledger, kind) {
  return typeof kind === "string" && (Object.hasOwn(templates,kind) || Object.hasOwn(ledger?.shiftTypes ?? {},kind));
}
export function shiftTemplates(data, day) {
  const ledger = data.ledger;
  const saved = latestEffective(ledger.shiftTimes, day);
  const values = { ...templates };
  for (const [kind, pair] of Object.entries(saved?.times || {}))
    values[kind] = shiftTemplate(...pair);
  for (const [kind, entry] of Object.entries(ledger.shiftTypes ?? {})) {
    if (values[kind]) continue;
    const previous = latestEffective(ledger.shiftTimes, day, "day", row => row.times?.[kind]);
    values[kind] = shiftTemplate(...(previous?.times[kind] ?? entry.parts[0]));
  }
  return values;
}
function saveShiftType(ledger, input, stamp) {
  const creating = input.id == null;
  const name = typeof input.name === "string" ? input.name.trim().replace(/\s+/g," ") : "";
  if (!name || name.length > 40) throw Error("Enter a shift name of up to 40 characters.");
  const reserved = [...fixedShiftKinds, "Daily", "Daily cover", "Training", "Unavailable", "Times unconfirmed", ...leaveTypes];
  // Clients predating the date field start a rename on the day it is saved.
  const from = creating ? -Infinity : input.day === undefined ? londonDay(stamp) : input.day;
  if (!creating && !validDay(from)) throw Error("Choose a valid effective date.");
  if (!creating && (!knownShift(ledger,input.id) || shiftRetiredOn(ledger,input.id,from))) throw Error("Choose an existing shift type for this date.");
  const history = ledger.shiftNameChanges?.[input.id] ?? [];
  const until = history.find(change=>change.day>from)?.day ?? Infinity;
  const sameName = other => other.localeCompare(name,"en-GB",{sensitivity:"base"}) === 0;
  // Test every name that overlaps this change, including already scheduled renames.
  const collision = shiftKinds(ledger).some(id => id !== input.id && !shiftRetiredOn(ledger,id,creating ? londonDay(stamp) : from) &&
    (sameName(shiftName(ledger,id,from)) || ledger.shiftNameChanges?.[id]?.some(change =>
      from < change.day && change.day < until && !shiftRetiredOn(ledger,id,change.day) && sameName(change.name))));
  if (reserved.some(sameName) || collision)
    throw Error("That name is already in use for these dates. Choose another shift name.");
  if (creating) {
    shiftCredit([input.times]);
    (ledger.shiftTypes ??= {})["shift-"+crypto.randomUUID()] = {name,parts:[[...input.times]]};
  } else {
    const changes = history.filter(change=>change.day !== from);
    if (shiftName(ledger,input.id,from-1) !== name) changes.push({day:from,name});
    (ledger.shiftNameChanges ??= {})[input.id] = changes.sort((a,b)=>a.day-b.day);
  }
}
export function lockedPeriod(ledger, first, last = first) {
  const intersects = p => first < p.weeks*7 && last >= (p.start ?? 0)*7;
  return ledger.reservedLocks?.find(intersects) ||
    payrollPeriods(ledger).findLast(p => intersects(p) && !reopenedPeriod(ledger,p.weeks));
}
export function payrollLocked(ledger, day) {
  return !!lockedPeriod(ledger,day);
}
export function requireOpenPeriod(period) {
  if (period?.missingReport) throw Error("Payroll is locked. Restore the missing signed handover before editing these dates.");
  if (period) throw Error("Payroll is locked for "+dateLabel((period.start ?? 0)*7)+" – "+
    dateLabel(period.weeks*7-1)+". Unlock this signed period in Payroll first.");
}
export function requireOpenDates(ledger, first, last = first) {
  requireOpenPeriod(lockedPeriod(ledger,first,last));
}
function lockedIntervals(ledger, intervals) {
  for (const [start,end] of intervals) {
    const period = lockedPeriod(ledger,dayOfMinute(start),lastDutyDay(end));
    if (period) return period;
  }
}
export function shiftLockedPeriod(data, shift, original) {
  if (!shift) return;
  const record = original ?? data.ledger.actuals.find(a=>a.id===shift.id);
  return lockedIntervals(data.ledger,affectedDutyRanges(shift,record));
}
// Editing attendance can touch the payroll owner, current duty, and work restored or proposed.
export function attendanceLock(data,day,shift,{current,restored,proposed}={}) {
  const ledger=data.ledger;
  const record=current ?? (shift && ledger.actuals.find(a=>a.id===shift.id));
  const owner=lockedPeriod(ledger,day);
  if (owner) return owner;
  return lockedIntervals(ledger,attendanceChangeRanges(shift,record,restored,proposed));
}
// An effective-dated entry applies up to the next replacement for the same setting.
export function requireOpenEffective(ledger, day, laterDays) {
  const next = laterDays.reduce((end,d)=>d>day ? Math.min(d,end) : end,Infinity);
  requireOpenDates(ledger,day,next-1);
}
export const minutes = (t) =>
  /^\d{2}:\d{2}$/.test(t)
    ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3))
    : NaN;
export const hours = (n) => Number((n / 60).toFixed(2));
export function ranges(shift) {
  const firstStart=shift.parts[0]?.[0];
  return shift.parts.map(([start,end],index) => {
    // Within a 24-hour assignment the two clock pairs identify a unique valid ordering.
    const nextDay=index===1 && (shift.parts[0][1]<firstStart || start<firstStart);
    const base=(shift.day+Number(nextDay))*1440;
    return [base+start, base+start+clockMinutes(start,end)];
  });
}
function validateSplitOrder(intervals,secondDayOffset) {
  if (secondDayOffset != null && (intervals.length!==2 || ![0,1].includes(secondDayOffset) ||
      dayOfMinute(intervals[1][0])-dayOfMinute(intervals[0][0])!==secondDayOffset))
    throw Error("Check the second interval's start date. Both intervals must fit within 24 hours.");
  if (intervals.length === 2 && (intervals[1][0] < intervals[0][1] ||
      intervals[1][1] - intervals[0][0] > 1440))
    throw Error("The second interval must follow the first within the same 24-hour assignment.");
}
// A Split duty belongs to the civil date on which it begins, even if it finishes the next day.
export function dutyTime([start,end]) {
  const nextDay=end>(dayOfMinute(start)+1)*1440;
  return clock(start)+"–"+clock(end)+(nextDay ? " next day" : "");
}
// Show a continuous duty as one interval. A split has separate clock pairs.
export function briefDutyTime(intervals,rosterDay) {
  return intervals.map(([start,end])=>{
    const first=dayOfMinute(start), last=dayOfMinute(end);
    const prefix=first===rosterDay ? "" : dateLabel(first,{weekday:"short"})+" ";
    const suffix=last===first ? "" : " "+dateLabel(last,{weekday:"short"});
    return prefix+clock(start)+"–"+clock(end)+suffix;
  }).join(" / ");
}
export function elapsedLabel(minutes) {
  const h=Math.floor(minutes/60), m=minutes%60;
  return [h && h+" h",m && m+" min"].filter(Boolean).join(" ") || "0 min";
}
export function cardDates(intervals) {
  return [...dutyDates(intervals)].sort((a,b)=>a-b)
    .map(day=>dateLabel(day,{weekday:"short",day:"numeric",month:"short"})).join(" / ");
}
// The weekly card belongs to the rostered date. Split its display at midnight
// using exact elapsed minutes. Payroll rounding is applied separately per entry.
export function cardTime(intervals,rosterDay,showDuration=false) {
  const parts=[];
  for (const [start,end] of intervals) {
    for (let lo=start;lo<end;) {
      const day=dayOfMinute(lo), hi=Math.min(end,(day+1)*1440);
      const dated=day!==rosterDay || start!==lo || end!==hi;
      const prefix=dated ? dateLabel(day,{weekday:"short",day:"numeric",month:"short"})+" " : "";
      parts.push(prefix+clock(lo)+"–"+clock(hi)+(showDuration ? " ("+elapsedLabel(hi-lo)+")" : ""));
      lo=hi;
    }
  }
  return parts.join(" / ");
}
export function splitDutyDays(shift,record,includeOvernight=true) {
  if (shift.kind!=="Split") return null;
  const work=coverRanges(shift,record);
  if (!work.length || (!includeOvernight && work.some(([start,end])=>dayOfMinute(start)!==lastDutyDay(end)))) return null;
  const days=[...new Set(work.map(([start])=>dayOfMinute(start)))];
  if (days.length>1) return days;
  const planned=ranges(shift);
  // After a bounded absence only one of the two original duties may remain.
  return record?.absence && planned.length===2 && (includeOvernight ? dayOfMinute(planned[0][0])!==dayOfMinute(planned[1][0]) :
    planned[0][1]<=dayOfMinute(planned[1][0])*1440) ? days : null;
}
export const overlaps = (a, b) => a[0] < b[1] && b[0] < a[1];
export function clipIntervals(intervals, window) {
  return intervals.filter(pair => overlaps(pair, window))
    .map(([start,end]) => [Math.max(window[0],start), Math.min(window[1],end)]);
}
export function departureRanges(shift, finish) {
  const intervals = ranges(shift);
  let cutoff = shift.day * 1440 + finish;
  if (cutoff < intervals[0][0]) cutoff += 1440;
  if (
    !Number.isInteger(finish) ||
    finish < 0 ||
    finish >= 1440 ||
    cutoff >= intervals.at(-1)[1] ||
    cutoff < intervals[0][0]
  )
    throw Error(
      "Choose a departure time within the shift before its scheduled finish.",
    );
  return {
    cutoff,
    worked: intervals
      .filter(([s]) => s < cutoff)
      .map(([s, e]) => [s, Math.min(e, cutoff)]),
    absent: intervals
      .filter(([, e]) => e > cutoff)
      .map(([s, e]) => [Math.max(s, cutoff), e]),
  };
}
export function coverRanges(shift, record) {
  if (timingUnresolved(shift, record)) return [];
  if (record?.assumed && !record.absence) return record.intervals ?? ranges(shift);
  if (record && !record.minutes && !record.pending && !record.roundedWorkInterval) return [];
  if (record?.reconciledLeave && record.absence && record.intervals) return record.intervals;
  if (record?.absence?.span)
    return segments(shift, record.absence.span)
      .filter((p) => !p.absent)
      .map((p) => [p.s, p.e]);
  if (record?.absence)
    return ranges(shift)
      .filter(([s]) => s < record.absence.cutoff)
      .map(([s, e]) => [s, Math.min(e, record.absence.cutoff)]);
  if (
    record &&
    (record.wholeShiftAbsent ||
      leaveTypes.includes(record.category) ||
      (!record.minutes && !record.roundedWorkInterval))
  )
    return [];
  return record?.intervals ?? ranges(shift);
}
function reservedLeaveRanges(shift,record) {
  if (record?.pairedLeave) return absentRanges(shift,record.pairedLeave.sick);
  const category=record?.absence?.category ?? record?.category;
  if (!leaveTypes.includes(category) || category==="Annual leave") return [];
  return absentRanges(shift,record);
}
function conflictingShift(data,shift,intervals,effective=false,reserved=[]) {
  return data.shifts.find(other=>{
    if (shift.id===other.id || shift.person!==other.person || other.status!=="Confirmed") return false;
    const record=data.ledger.actuals.find(a=>a.id===other.id);
    if (!effective) return occupiedRanges(other,record).some(r=>intervals.some(i=>overlaps(r,i)));
    const work=coverRanges(other,record);
    return work.some(r=>intervals.some(i=>overlaps(r,i)) || reserved.some(i=>overlaps(r,i))) ||
      reservedLeaveRanges(other,record).some(r=>intervals.some(i=>overlaps(r,i)));
  });
}
function shiftConflictMessage(data,a,b) {
  const describe=s=>{
    const r=data.ledger.actuals.find(a=>a.id===s.id);
    const label=r?.absence?.category ?? r?.category;
    return shiftName(data.ledger,s.kind,s.day)+" "+dateLabel(s.day)+" "+s.parts.map(p=>p.map(clock).join("–")).join(", ")+
      (leaveTypes.includes(label) ? " · "+label : "")+" ("+s.id+")";
  };
  return "Overlapping work for "+data.people.find(p=>p.id===a.person).name+": "+describe(a)+" and "+describe(b)+". Review these assignments.";
}
function workConflict(data,shift,other,prefix="") {
  return Object.assign(Error(prefix+shiftConflictMessage(data,shift,other)),{conflictScope:{
    record:shift.id,people:[shift.person],names:[data.people.find(p=>p.id===shift.person).name],
    scope:{shifts:[shift.id,other.id]}
  }});
}
// An open date can supply training capacity to a duty in a signed period.
export function checkReservedCapacity(data,projected,person,shiftId=null,days=null) {
  const l=data.ledger;
  if (!l.closed && !l.periods?.length && !l.reservedLocks?.length) return;
  const dates=new Set();
  for (const session of data.sessions) {
    const entry=l.attendance[session.id+"-"+person];
    if (!hasAttended(entry) || entry.attendedInterval) continue;
    const event=attendanceEvent(session,entry);
    const day=entry.day ?? event.day;
    if (event.start==null && (!days || days.has(day))) dates.add(day);
  }
  for (const day of dates) {
    const query={day,personId:person};
    const conflicts=conflictingAttendance(projected,query).filter(c=>c.shortfallMinutes>0);
    if (!conflicts.length) continue;
    const previous=conflictingAttendance(data,query);
    for (const conflict of conflicts) {
      const affected=[...new Set([day,...conflict.dutyDays])].sort((a,b)=>a-b);
      const period=affected.map(d=>lockedPeriod(l,d)).find(Boolean);
      if (!period) continue;
      const prior=previous.find(c=>c.session===conflict.session && c.shortfallMinutes>=conflict.shortfallMinutes &&
        [day,...c.dutyDays].some(d=>lockedPeriod(l,d)===period));
      if (prior) continue;
      const message="Payroll is locked for "+dateLabel((period.start ?? 0)*7)+" – "+dateLabel(period.weeks*7-1)+
        ". "+conflict.person+" · "+conflict.title+" · "+dateLabel(day)+". "+conflict.reason+
        " Review the working, leave or training times, or unlock the affected handover.";
      throw Object.assign(Error(message),{conflictExplanation:"Payroll locked",conflictScope:{
        record:shiftId ?? conflict.session,people:[person],names:[conflict.person],
        first:affected[0],last:affected.at(-1),spans:affected.map(d=>[d,d]),
        scope:{session:conflict.session,...(shiftId ? {shifts:[shiftId]} : {})}
      }});
    }
  }
}
function checkProtectedCapacity(data,shift,record,added) {
  if (!added.length) return;
  const l=data.ledger;
  if (!l.closed && !l.periods?.length && !l.reservedLocks?.length) return;
  const days=dutyDates(added);
  const projected={...data,shifts:[...data.shifts.filter(s=>s.id!==shift.id),shift],
    ledger:{...l,actuals:l.actuals.filter(a=>a.id!==shift.id).concat(record ? [record] : [])}};
  checkReservedCapacity(data,projected,shift.person,shift.id,days);
}
export function addedWork(work,prior) {
  for (const [s,e] of prior) work=subtractInterval(work,s,e);
  return work;
}
// Validate only newly restored time so a manager can reduce an older conflict.
export function checkRestoredWork(data,shift,proposed,previous) {
  const added=addedWork(coverRanges(shift,proposed),coverRanges(shift,previous));
  const newReservations=addedWork(reservedLeaveRanges(shift,proposed),reservedLeaveRanges(shift,previous));
  checkProtectedCapacity(data,shift,proposed,[...added,...newReservations]);
  if (!added.length) return;
  checkTimeOff(data,shift,added,confirmedDuties(data,shift,proposed)[0][0]);
  const clash=conflictingShift(data,shift,added,true);
  if (clash) throw workConflict(data,shift,clash,"Restoring work would overlap another booking. ");
  const session=learningActivities(data).find(a=>{
    const slot=learningInterval(a);
    return slot && a.people.includes(shift.person) && a.status!=="Unavailable" && effectiveTrainingContext(a)==="separate" && added.some(r=>overlaps(r,slot));
  });
  if (session) throw Error("Restoring work on "+shift.id+" overlaps separate training: "+session.title+" ("+session.id+").");
}
function priorAttendance(data,shift,record) {
  if (record?.booking) {
    const booking=data.ledger.bookings?.find(b=>b.id===record.booking);
    record=booking?.rows.find(row=>row.key===shift.id || row.shift===shift.id)?.original;
  }
  return record && Object.hasOwn(record,"beforeDeparture") ? record.beforeDeparture : record;
}
// A return from absence belongs to the same duty as its pre-absence attendance.
export function confirmedDuties(data,shift,record) {
  if (record?.pairedLeave) return confirmedDuties(data,shift,record.pairedLeave.sick);
  const original=priorAttendance(data,shift,record);
  if (original?.intervals?.length && !original.absence && !timingUnresolved(shift,original)) return original.intervals;
  if ((record?.wholeShiftAbsent || record?.absence) && !coverRanges(shift,record).length) {
    const duties=absenceDuties(shift,record);
    if (duties?.length) return duties;
  }
  return ranges(shift);
}
export function roleNeedsReview(data,shift,record) {
  const person=data.people.find(p=>p.id===shift.person);
  if (assignedRole(data,shift)===roleOn(data,person,shift.day)) return false;
  record=priorAttendance(data,shift,record);
  return !record || record.pending || record.assumed || record.roleReview;
}
export function floorCoverExclusion(data,shift,record,person=data.people.find(p=>p.id===shift.person)) {
  if (shift.status!=="Confirmed") return "Cover requested";
  if (!person?.eligible) return "Staff member ineligible for cover";
  if (roleNeedsReview(data,shift,record)) return "Role needs review · excluded from cover";
  return null;
}
export function actualGridDay(shift,record,placeRemainingWork=true) {
  if (record?.reconciledLeave && record.intervals?.length)
    return dayOfMinute(record.intervals[0][0]);
  if (record?.pairedLeave) return dayOfMinute(absentRanges(shift,record)[0][0]);
  if (record?.reconciledLeave && record.absence?.span && !record.intervals?.length) return dayOfMinute(record.absence.span[0]);
  if (placeRemainingWork && record?.absence?.span) {
    const first=coverRanges(shift,record)[0];
    if (first) return dayOfMinute(first[0]);
  }
  return record?.actualDay ?? shift.day;
}
export function separateAbsence(shift,record,includeRostered=true,day=actualGridDay(shift,record)) {
  const span=record?.absence?.span;
  if (!span || !(record.intervals?.length || (includeRostered && coverRanges(shift,record).length))) return null;
  return day!==dayOfMinute(span[0]) ? span : null;
}
// Payroll keeps whole-absence credit in the category itself. Planner bookings
// keep absence credit beside the worked amount. Both reserve the actual duty.
export function absenceDuties(shift,record) {
  return record?.absence?.duties ?? record?.duties ??
    (record?.wholeShiftAbsent ? record.beforeDeparture?.intervals ?? (shift && ranges(shift)) : null);
}
// Old issues retain their original placement. On new grids, an absent duty
// corrected onto another date gets its own interval in that date's cell.
export function datedWholeAbsence(shift,record,includeLeave=true,corrected=true) {
  if (corrected && record && !timingUnresolved(shift,record) && !coverRanges(shift,record).length) {
    const duties=absenceDuties(shift,record);
    if (duties?.some(([start])=>dayOfMinute(start)!==shift.day)) return duties;
  }
  return wholeSplitAbsence(shift,record,includeLeave);
}
// A fully booked-off Split can still occupy two distinct staff rota cells.
export function wholeSplitAbsence(shift,record,includeLeave=true) {
  const category=record?.absence?.category ?? record?.category;
  if (shift.kind!=="Split" || !(includeLeave ? leaveTypes.includes(category) : category==="Sick leave") || coverRanges(shift,record).length) return null;
  const duties=record.absence?.duties ?? (record.wholeShiftAbsent ? record.beforeDeparture?.intervals ?? ranges(shift) :
    record.absence?.span && segments(shift,record.absence.span).filter(p=>p.absent).map(p=>[p.s,p.e]));
  if (!duties || duties.length<2) return null;
  return dayOfMinute(duties[0][0])!==dayOfMinute(duties.at(-1)[0]) ? duties : null;
}
export function gridAbsenceRanges(shift,record,dated=true,includeLeave=true,dutyDays=splitDutyDays(shift,record),corrected=true,includeRostered=true,day=actualGridDay(shift,record)) {
  if (dated) {
    const whole=datedWholeAbsence(shift,record,includeLeave,corrected);
    if (whole) return whole;
    if (record?.absence?.duties && dutyDays) return record.absence.duties;
  }
  if (record?.absence?.span && dutyDays) {
    return segments(shift,record.absence.span).filter(piece=>piece.absent).map(piece=>[piece.s,piece.e]);
  }
  const span=separateAbsence(shift,record,includeRostered,day);
  return span ? [span] : [];
}
// Recorded absence intervals are distinct from the payroll credit and the selected form span.
export function absentRanges(shift,record) {
  if (record?.pairedLeave) return Object.values(record.pairedLeave)
    .flatMap(part=>absentRanges(shift,part)).sort((a,b)=>a[0]-b[0]);
  if (!leaveTypes.includes(record?.absence?.category ?? record?.category)) return [];
  const saved=absenceDuties(shift,record);
  if (saved) return saved;
  const basis=ranges(shift);
  const span=record.absence?.span ?? (record.absence?.cutoff!=null ? [record.absence.cutoff,basis.at(-1)[1]] : null);
  return span ? segments(shift,span,basis).filter(p=>p.absent).map(p=>[p.s,p.e]) : basis;
}
// A lock and its audit explanation cover the plan and all dated attendance evidence,
// including disputed intervals which cannot currently supply staffing cover.
export function affectedDutyRanges(shift,record) {
  const absent=shift ? absentRanges(shift,record) : absenceDuties(null,record) ??
    (record?.absence?.span ? [record.absence.span] : []);
  return (shift ? ranges(shift) : []).concat(record?.intervals ?? [],absent);
}
// The lock decision and a rejected change's audit scope use the same evidence.
export function attendanceChangeRanges(shift,current,restored,proposed) {
  const intervals=affectedDutyRanges(shift,current);
  for (const other of [current?.beforeDeparture,restored,proposed])
    if (other) intervals.push(...affectedDutyRanges(shift,other));
  return intervals;
}
// Preserve the civil-date layout of publication versions 16 and 17.
export function dutyPlacement(shift,record) {
  const work=coverRanges(shift,record);
  const day=actualGridDay(shift,record);
  const splitDays=splitDutyDays(shift,record);
  const whole=datedWholeAbsence(shift,record);
  const separate=separateAbsence(shift,record,true,day);
  const absences=gridAbsenceRanges(shift,record,true,true,splitDays,true,true,day);
  return {work,day,splitDays,whole,separate,absences};
}
export function workInCell(work,splitDays,day) {
  return splitDays && day!=null ? work.filter(([start])=>dayOfMinute(start)===day) : work;
}
export function occupiedRanges(shift,record) {
  if (record?.pairedLeave) return addedWork(occupiedRanges(shift,record.pairedLeave.sick),absentRanges(shift,record.pairedLeave.annual));
  if ((record?.absence?.category ?? record?.category) === "Annual leave")
    return coverRanges(shift,record);
  return ranges(shift).concat(coverRanges(shift,record),absentRanges(shift,record));
}
const targetKeys = {
  "Registered nurse": "nurse",
  "Senior support": "senior",
  "Support worker": "support",
  Chef: "chef",
};
function recordedRoleTarget(entry, role) {
  return entry.counts?.[role] ?? entry[targetKeys[role]];
}
export function targetFor(data, day, band, role) {
  if (shiftRetiredOn(data.ledger,band,day)) return 0;
  const latest = latestEffective(data.ledger?.targets, day, "day", entry =>
    entry.band === band && Number.isInteger(recordedRoleTarget(entry,role)));
  return latest ? recordedRoleTarget(latest,role) :
    data.minima.find(b => b.name === band && b.role === role)?.need ?? 0;
}
export function nextStaffingTargetDay(data, day, band, role) {
  const retire = data.ledger.shiftTypes?.[band]?.retiredFrom;
  let next;
  for (const entry of data.ledger.targets ?? []) {
    if (entry.band !== band || entry.day <= day || (retire != null && entry.day >= retire) || (next !== undefined && next <= entry.day)) continue;
    if (role === null ? entry.female : Number.isInteger(recordedRoleTarget(entry,role))) next = entry.day;
  }
  return next;
}
export function femaleTargetFor(data, day, band) {
  const latest = !shiftRetiredOn(data.ledger,band,day) && latestEffective(data.ledger.targets, day, "day", entry => entry.female && entry.band === band);
  return latest?.female ?? { minimum: 0, roles: [] };
}
function bandHasTarget(data,day,band,roles) {
  return femaleTargetFor(data,day,band).minimum > 0 || roles.some(role=>targetFor(data,day,band,role.id)>0);
}
export function hasStaffingTargetOnDay(data, day) {
  const roles = roleList(data);
  return targetBands(data.ledger,day).some(band=>bandHasTarget(data,day,band,roles));
}
export function matchesStaffingGap(data, gap, person, role) {
  if (gap.check !== "female") return role === gap.role;
  return data.ledger.profiles?.[person]?.sex === "Female" && gap.roles.includes(role);
}
export const shiftBands = ["Early", "Late", "Night"];
export function targetBands(ledger, day) {
  return [...activeShiftKinds(ledger,day).filter(id => !isFixedShiftKind(id)), "Daily"];
}

// Keep untargeted named duties on the existing team. A named window with a target
// participates in handover on the calendar dates that target is in force.
function staffingWindows(data, first, last) {
  const ledger = data.ledger;
  const configured = new Set([...data.minima.map(t=>t.name), ...(ledger.targets ?? []).map(t=>t.band)]);
  const bands = namedShiftKinds(ledger,first).filter(id => shiftBands.includes(id) || configured.has(id));
  const roles = roleList(data);
  const teams = [], checks = [];
  for (let day = first; day <= last; day++) {
    const times = shiftTemplates(data, day);
    for (const name of bands) {
      if (shiftRetiredOn(ledger,name,day)) continue;
      const [s,e] = times[name];
      const start = day * 1440 + s;
      const end = Math.min(start + clockMinutes(s,e), (ledger.shiftTypes?.[name]?.retiredFrom ?? Infinity)*1440);
      const window = {name, day, start, end};
      checks.push(window);
      if (shiftBands.includes(name)) {
        teams.push(window);
        continue;
      }
      const midnight = (day+1)*1440;
      const from = bandHasTarget(data,day,name,roles) ? start : midnight;
      const until = end <= midnight || bandHasTarget(data,day+1,name,roles) ? end : midnight;
      if (from < until) teams.push({...window,start:from,end:until});
    }
  }
  teams.sort((a,b)=>a.start-b.start);
  return {teams, checks, handovers:handoverWindows(teams)};
}

// For a non-standard booking keep the team it joined until that team's finish.
function teamIntervals(shift, pair, windows, dutyStart=pair[0]) {
  const day = dayOfMinute(dutyStart);
  if (shift.kind !== "Long day" && windows.some(w=>w.name===shift.kind && w.day===day))
    return [{name:shift.kind, pair}];
  if (shift.kind === "Long day") {
    const early = windows.find(w => w.day === day && w.name === "Early");
    const late = windows.find(w => w.day === day && w.name === "Late");
    const slices = [{name:shift.kind,pair}];
    if (early) slices.push({name:"Early",pair:[Math.max(pair[0],early.start),Math.min(pair[1],early.end)]});
    if (late) slices.push({name:"Late",pair:[Math.max(pair[0],early?.end ?? late.start,late.start),Math.min(pair[1],late.end)]});
    return slices.filter(s=>s.pair[0]<s.pair[1]);
  }
  let cursor = dutyStart;
  const slices = isFixedShiftKind(shift.kind) ? [] : [{name:shift.kind,pair}];
  while (cursor < pair[1]) {
    const open = windows.filter(w => w.start <= cursor && w.end > cursor);
    const team = open.at(-1);
    if (!team) {
      const next = windows.find(w => w.start > cursor);
      if (!next) break;
      cursor = next.start;
      continue;
    }
    const start = Math.max(pair[0],cursor), end = Math.min(pair[1],team.end);
    if (end > start) slices.push({name:team.name, pair:[start,end]});
    cursor = team.end;
  }
  return slices;
}

// During a handover both bands measure the same people on the floor. Derive
// overlaps from effective shift times, including the preceding day's Night.
function handoverWindows(windows) {
  const edges = [...new Set(windows.flatMap(w => [w.start, w.end]))].sort((a,b) => a-b);
  const handovers = [];
  for (let i=1; i<edges.length; i++) {
    const start = edges[i-1], end = edges[i];
    const bands = new Set(windows.filter(w => w.start <= start && end <= w.end).map(w => w.name));
    if (bands.size > 1) handovers.push({start, end, bands});
  }
  return handovers;
}

function staffingIntervals(shift, duty, windows, handovers, dutyStart=duty[0]) {
  const slices = teamIntervals(shift, duty, windows, dutyStart);
  for (const {start, end, bands} of handovers) {
    if (!overlaps(duty, [start,end])) continue;
    const overlap = [Math.max(duty[0],start), Math.min(duty[1],end)];
    for (const name of bands) {
      const existing = slices.filter(s => s.name === name).map(s => s.pair);
      for (const pair of addedWork([overlap], existing)) slices.push({name,pair});
    }
  }
  return slices;
}

// Convert pre-1.7 partial bookings once. Issued weeks and signed payroll stay frozen.
// Apply the duration rule only to the working rota. Publications and signed reports
// have their own snapshots. Signed shifts become eligible when their period is unlocked.
export function alignShiftCredits(ledger, shifts) {
  const changed = [];
  for (const shift of shifts) {
    const credit = shiftCredit(shift.parts);
    if (credit === shift.credit || ledger.withdrawn?.[shift.id] || shiftLockedPeriod({ledger},shift)) continue;
    const previous = shift.credit;
    shift.credit = credit;
    shift.rev++;
    changed.push(shift);
    const record = ledger.actuals.find(a => a.id === shift.id);
    if (!record) continue;
    const booking = bookingFor({ledger}, shift.id);
    const row = booking?.rows.find(r => r.shift === shift.id);
    const absence = record.absence;
    const span = absence?.span ?? (Number.isInteger(absence?.cutoff)
      ? [absence.cutoff, ranges(shift).at(-1)[1]] : null);
    if (span) {
      const factual = reconciledAbsenceCredit(shift,record,booking,row);
      const split = factual ?? absenceCredit(shift, span);
      if (booking?.week != null) split.leave = 0; // The booking already credits the week.
      const original = row?.original;
      if (!factual && absence.category==="Annual leave" && original && !original.pending)
        split.worked=Math.min(split.worked, original.minutes);
      record.minutes=split.worked;
      if (factual) record.roundedWorkInterval=record.intervals.length>0 && !split.worked && booking?.week==null;
      absence.minutes = split.leave;
      if (row) Object.assign(row, split);
      Object.assign(record,weekendCredit({ledger},shift,record));
    } else if (leaveTypes.includes(record.category) && record.minutes === previous) {
      record.minutes = credit;
    } else if (record.assumed || record.pending) {
      record.minutes = credit;
    }
  }
  if (changed.length) ledger.rev++;
  return changed;
}
// Rebuild only editable, pre-fix composite outcomes from their retained originals.
export function alignLeaveAttendance(ledger,shifts) {
  let changed=0;
  for (const booking of ledger.bookings||[]) for (const row of booking.rows) {
    if (!row.original || !row.shift) continue;
    const shift=shifts.find(s=>s.id===row.shift), record=ledger.actuals.find(a=>a.id===row.key);
    if (!shift || record?.pairedLeave || shiftLockedPeriod({ledger},shift) || record?.booking!==booking.id ||
        !record.absence?.span || shiftLockedPeriod({ledger},shift,row.original)) continue;
    const source=row.original;
    if (booking.week!=null && source.intervals && !record.absence.duties) {
      record.absence.duties=structuredClone(source.intervals);
      changed++;
    }
    // Older planner bookings omitted the difference between departure and a bounded absence.
    if (booking.category==="Sick leave" && row.departure==null && row.start!=null &&
        row.end===shift.parts.at(-1)[1] && record.intervals?.some(([,end])=>end>record.absence.span[1]) && !record.review) {
      record.review=true;
      changed++;
    }
    const restoreCredit=source.extraPaid>0 && !record.extraPaid;
    if (restoreCredit) {
      record.extraPaid=source.extraPaid;
      record.extraReason=source.extraReason;
    }
    if ((booking.week!=null || booking.category==="Sick leave") && row.start===null && row.end===null) {
      if (!record.reconciledLeave || record.minutes || record.intervals?.length || record.weekend ||
          record.roundedWorkInterval || row.worked || restoreCredit) {
        Object.assign(record,{minutes:0,intervals:[],weekend:0,reconciledLeave:true,roundedWorkInterval:false});
        row.worked=0;
        changed++;
      }
      continue;
    }
    if (record.reconciledLeave) {
      const pay=reconciledAbsenceCredit(shift,record,booking,row);
      // A recorded duty basis also identifies the leave amount on older, already-converted rows.
      if (pay && !row.useDutyTimes && row.absenceDay==null) pay.leave=record.absence.minutes;
      const shortWork=!!record.intervals?.length && pay?.worked===0;
      if (pay && (record.minutes!==pay.worked || !!record.roundedWorkInterval!==shortWork ||
          record.absence.minutes!==pay.leave || row.worked!==pay.worked || row.leave!==pay.leave)) {
        record.minutes=pay.worked;
        record.roundedWorkInterval=shortWork;
        record.absence.minutes=pay.leave;
        Object.assign(row,pay);
        Object.assign(record,weekendCredit({ledger},shift,record));
        changed++;
      } else if (restoreCredit) changed++;
      continue;
    }
    try {
      const intervals=recordedWorkAfterLeave(shift,row.original,record.absence.span);
      if (!intervals) { if (restoreCredit) changed++; continue; }
      record.intervals=intervals;
      record.minutes=row.worked=quarter(intervalMinutes(intervals));
      record.roundedWorkInterval=intervals.length>0 && !record.minutes;
      record.reconciledLeave=true;
      Object.assign(record, weekendCredit({ledger},shift,record));
    } catch(error) {
      if (!timingUnresolved(shift,row.original)) throw error;
      record.review=true;
    }
    record.reconciledLeave=true;
    changed++;
  }
  for (const record of ledger.actuals) {
    if (record.pairedLeave || !record.beforeDeparture || record.booking || !record.absence?.span || record.absence.cutoff==null ||
        !record.intervals?.some(([,end])=>end>record.absence.cutoff)) continue;
    const shift=shifts.find(s=>s.id===record.id);
    if (!shift || shiftLockedPeriod({ledger},shift) || shiftLockedPeriod({ledger},shift,record.beforeDeparture)) continue;
    const pay=absenceOutcome(shift,record.absence.span,record.beforeDeparture,true);
    if (!pay.intervals) continue;
    record.intervals=pay.intervals;
    record.minutes=pay.worked;
    record.roundedWorkInterval=!!pay.intervals.length && !pay.worked;
    Object.assign(record, weekendCredit({ledger},shift,record));
    changed++;
  }
  for (const rec of ledger.actuals) {
    if (rec.category!=="Care worked" || rec.minutes!==0 || rec.intervals || rec.review ||
        rec.absence?.category!=="Sick leave" || !rec.absence.span) continue;
    const shift=shifts.find(s=>s.id===rec.id);
    if (!shift || shiftLockedPeriod({ledger},shift)) continue;
    const work=segments(shift,rec.absence.span).filter(p=>!p.absent).map(p=>[p.s,p.e]);
    if (!work.length || quarter(intervalMinutes(work))!==0) continue;
    Object.assign(rec,{intervals:work,reconciledLeave:true,roundedWorkInterval:true});
    changed++;
  }
  if(changed) ledger.rev++;
  return changed;
}
export function migrateShiftKinds(ledger, shifts) {
  if (!ledger.reliefTeams) return [];
  const changed = [];
  const deferred = {};
  for (const shift of shifts) {
    const kind = ledger.reliefTeams?.[shift.id];
    if (shift.kind !== "Custom" || !shiftBands.includes(kind)) continue;
    if (shiftLockedPeriod({ledger},shift)) { deferred[shift.id] = kind; continue; }
    shift.kind = kind;
    if (shift.reason?.startsWith("Relief for ") && shift.reason.includes(" gap on ")) shift.reason = "";
    shift.rev++;
    changed.push(shift);
  }
  if (Object.keys(deferred).length !== Object.keys(ledger.reliefTeams).length || !Object.keys(deferred).length) {
    if (Object.keys(deferred).length) ledger.reliefTeams = deferred;
    else delete ledger.reliefTeams;
    ledger.rev++;
  }
  return changed;
}
function sameStaffingFigures(a, b) {
  return a && a.have === b.have && a.need === b.need &&
    (a.roles === b.roles || JSON.stringify(a.roles) === JSON.stringify(b.roles));
}

export function staffing(data, week, describeGap, describeCover) {
  const first = week * 7, last = first + 6;
  const {teams:windows, checks:allWindows, handovers} = staffingWindows(data,first-2,last+2);
  const checks = allWindows.filter(w=>w.day<=last && w.end>first*1440);
  const targets = new Map();
  function addTarget(name, role) {
    if (!targets.has(name)) targets.set(name, new Set());
    targets.get(name).add(role);
  }
  for (const b of data.minima) addTarget(b.name,b.role);
  for (const target of data.ledger?.targets || []) {
    for (const role of Object.keys(target.counts ?? {})) addTarget(target.band,role);
    for (const [role,key] of Object.entries(targetKeys))
      if (Number.isInteger(target[key])) addTarget(target.band,role);
  }

  const staff = new Map(data.people.map(p => [p.id,p]));
  const actuals = new Map((data.ledger?.actuals || []).map(a => [a.id,a]));
  const train = new Map();
  for (const session of floorTraining(data))
    for (const id of session.people) {
      if (!train.has(id)) train.set(id,[]);
      train.get(id).push(session);
    }
  const rows = [], daily = [], reviewIntervals = [], reviewDays = [];
  const window=[first*1440,(last+2)*1440];
  const bookings=(data.ledger?.agencyBookings ?? []).filter(b=>agencyOnDuty(b) && b.day>=first-1 && b.day<=last+1);
  for (const shift of [...data.shifts,...bookings]) {
    const agency=Object.hasOwn(shift,"agency");
    const p=agency ? {id:agencyPerson(shift),eligible:true} : staff.get(shift.person);
    if (!p?.eligible) continue;
    const record=actuals.get(shift.id);
    const role=agency ? shift.role : assignedRole(data,shift);
    const duties=agency ? ranges(shift) : confirmedDuties(data,shift,record);
    const cover=agency ? agencyCover(shift) : floorCoverExclusion(data,shift,record,p) ? [] : coverRanges(shift,record);
    const available=cover.filter(pair=>overlaps(pair,window));
    const freeTime=[];
    for (const pair of available) {
      const dutyStart=duties.find(([start,end])=>start<=pair[0] && pair[0]<end)?.[0] ?? pair[0];
      const sessions=train.get(p.id) ?? [];
      const {available:free, blocked, unavailable}=shiftTrainingCover([pair],sessions,p.id);
      freeTime.push(...free);
      daily.push({id:p.id,role,day:dayOfMinute(dutyStart),free,blocked,unavailable});
      for (const slice of staffingIntervals(shift,pair,windows,handovers,dutyStart))
        rows.push({id:p.id, role, free, unavailable, female:agency ? shift.female : data.ledger.profiles?.[p.id]?.sex==="Female", ...slice});
    }
    if (!describeGap || agency) continue;
    // The manager can review a duty that lost cover or one that finished at
    // the start of the shortfall. Keep those links out of published gap data.
    const ref={shift:shift.id, person:p.id, role};
    for (const duty of duties) {
      if (duty[1]<first*1440 || duty[0]>=(last+2)*1440) continue;
      if (!freeTime.some(pair=>overlaps(pair,duty)))
        reviewDays.push({...ref,day:dayOfMinute(duty[0])});
      // Link a warning to the team this duty belongs to. Sharing headcount
      // during handover does not make the duty responsible for the next band.
      for (const {name,pair} of teamIntervals(shift,duty,windows)) {
        for (const missing of addedWork([pair],freeTime))
          reviewIntervals.push({...ref,name,pair:missing});
        if (pair[1]===duty[1] && freeTime.some(([start,end])=>start<pair[1] && end>=pair[1]))
          reviewIntervals.push({...ref,name,pair:[pair[1],pair[1]]});
      }
    }
  }

  if (describeCover) {
    const bands = new Set(["Daily",...checks.map(w=>w.name)]);
    for (const role of roleList(data))
      for (const band of bands) addTarget(band, role.id);
    for (const row of rows) addTarget(row.name, row.role);
  }
  const all = [];
  for (const w of checks) {
    const lo = Math.max(w.start,first*1440), hi = w.end;
    const criteria = [...(targets.get(w.name) || [])];
    if ((data.ledger.targets || []).some(t => t.band === w.name && t.female?.minimum > 0 && t.day <= dayOfMinute(hi))) criteria.push(null);
    for (const role of criteria) {
      const assigned = rows.filter(r => (role === null ? r.female : r.role === role) && r.name === w.name && overlaps(r.pair,[lo,hi]));
      const points = new Set([lo,hi]);
      const midnight = (w.day+1)*1440;
      if (midnight > lo && midnight < hi) points.add(midnight);
      for (const r of assigned) {
        // Only training during this duty can change its contribution to cover.
        const boundaries = [...r.pair,...[...r.free,...r.unavailable].flat().filter(t=>t>r.pair[0] && t<r.pair[1])];
        for (const time of boundaries) {
          if (time<=lo || time>=hi) continue;
          if (role===null && !femaleTargetFor(data,dayOfMinute(time),w.name).roles.includes(r.role)) continue;
          points.add(time);
        }
      }
      const edges = [...points].sort((a,b)=>a-b);
      let previous;
      for (let i=1; i<edges.length; i++) {
        const start=edges[i-1], end=edges[i], day=dayOfMinute(start);
        const female = role === null ? femaleTargetFor(data,day,w.name) : null;
        const need = female ? female.minimum : targetFor(data,day,w.name,role);
        if (!need && !describeCover) continue;
        const present=assigned.filter(r => (!female || female.roles.includes(r.role)) && r.pair[0]<=start && r.pair[1]>=end);
        const counted=new Set(present.filter(r => r.free.some(([lo,hi])=>lo<=start && end<=hi)).map(r=>r.id));
        const figures = {have:counted.size, need, ...(female ? {roles:female.roles} : {})};
        if (describeCover && w.day >= first)
          describeCover(w.day, w.name, role, {start, end, ...figures});
        if (counted.size >= need) continue;
        const gap={day, role, ...(day !== w.day ? {shiftDay:w.day} : {}), ...(female ? {check:"female"} : {}), band:w.name, start:start-day*1440, end:end-day*1440, ...figures};
        if (describeGap) describeGap({...gap,counted:[...counted],
          shifts:[...new Set(reviewIntervals.filter(r=>r.name===w.name && matchesStaffingGap(data,gap,r.person,r.role) &&
            (r.pair[0]===r.pair[1] ? r.pair[0]===start : overlaps(r.pair,[start,end]))).map(r=>r.shift))],
          ...(female ? {personRoles:Object.fromEntries(present.map(r=>[r.id,r.role]))} : {}),
          training:[...new Set(present.filter(r=>!counted.has(r.id) && !r.unavailable.some(span=>overlaps(span,[start,end]))).map(r=>r.id))],
          unavailable:[...new Set(present.filter(r=>!counted.has(r.id) && r.unavailable.some(span=>overlaps(span,[start,end]))).map(r=>r.id))]});
        if (sameStaffingFigures(previous, gap) && previous.day*1440+previous.end === start)
          previous.end=end-previous.day*1440;
        else { all.push(gap); previous=gap; }
      }
    }
  }
  for (let day=first; day<=last; day++) {
    for (const role of targets.get("Daily") || []) {
      const need=targetFor(data,day,"Daily",role);
      if (!need && !describeCover) continue;
      const present=daily.filter(r=>r.day===day && r.role===role);
      const counted=new Set(present.filter(r=>r.free.length).map(r=>r.id));
      const gap={day,role,band:"Daily",start:0,end:1440,need,have:counted.size};
      if (describeCover) describeCover(day, "Daily", role, {
        start: day*1440, end: (day+1)*1440, have: gap.have, need: gap.need
      });
      if (!need) continue;
      if (counted.size<need) all.push(gap);
      if (describeGap) describeGap({...gap,counted:[...counted],
        shifts:reviewDays.filter(r=>r.day===day && r.role===role && !counted.has(r.person)).map(r=>r.shift),
        training:[...new Set(present.filter(r=>!counted.has(r.id) && r.blocked.length).map(r=>r.id))],
        unavailable:[...new Set(present.filter(r=>!counted.has(r.id) && r.unavailable.length).map(r=>r.id))]});
    }
  }
  return all.sort((a,b)=>a.day-b.day || a.start-b.start);
}
// Each shift belongs to its starting day. Keep the exact intervals so a brief shortage
// or a target change after midnight remains visible in the weekly overview.
export function shiftStaffingOverview(data, week) {
  const overview = {};
  staffing(data, week, undefined, (day, band, role, interval) => {
    const days = overview[band] ??= Array.from({length:7}, () => new Map());
    const shift = days[day - week*7];
    if (!shift.has(role)) shift.set(role, []);
    const intervals = shift.get(role);
    const previous = intervals.at(-1);
    if (sameStaffingFigures(previous, interval) && previous.end === interval.start)
      previous.end = interval.end;
    else intervals.push(interval);
  });
  return overview;
}
// Compare people and their applicable target in the same interval. A night can
// have a different minimum on each side of midnight.
export function limitingCoverInterval(spans) {
  let limiting;
  for (const span of spans) {
    if (!span.need) continue;
    if (!limiting || span.have - span.need < limiting.have - limiting.need) limiting = span;
  }
  return limiting;
}
export function activeStaffing(data,week,describeGap,today=londonDay()) {
  if ((week+1)*7 < today) return [];
  function clip(g) {
    if (g.day >= today) return g;
    const remaining = g.end-(today-g.day)*1440;
    return remaining>0 ? {...g,shiftDay:g.shiftDay ?? g.day,day:today,start:0,end:remaining} : null;
  }
  return staffing(data,week,describeGap ? g=>{ const part=clip(g); if (part) describeGap(part); } : undefined)
    .map(clip).filter(Boolean);
}
export function gapOnDay(g,day) {
  const start=Math.max(0,(g.day-day)*1440+g.start), end=Math.min(1440,(g.day-day)*1440+g.end);
  return start < end ? {...g,...(g.day!==day ? {shiftDay:g.shiftDay ?? g.day} : {}),day,start,end} : null;
}
// The weekly planner files a Night under its starting date, even for an after-midnight shortfall.
export function gapShiftDay(gap) {
  return gap.shiftDay ?? gap.day;
}
export function affected(data,gap,details) {
  if (!gap.band) return [];
  if (!details) {
    details=[];
    staffing(data,weekOfDay(gap.day),segment=>details.push(segment));
  }
  const start=gap.day*1440+gap.start, end=gap.day*1440+gap.end;
  const segments=details.filter(s=>s.band===gap.band && s.role===gap.role &&
    s.have<s.need && overlaps([s.day*1440+s.start,s.day*1440+s.end],[start,end]));
  return [...new Set(segments.flatMap(s=>s.shifts))];
}
function timeOffConflict(data,shift,category,reference,first,last) {
  const person=data.people.find(p=>p.id===shift.person);
  const dates=dateLabel(first)+(first===last ? "" : " – "+dateLabel(last));
  const message=person.name+" · "+shiftName(data.ledger,shift.kind,shift.day)+" ("+shift.id+") conflicts with "+category+" on "+
    dates+" ("+reference+"). If the duty was missed, open the planner shift and select No hours worked in Record attendance. "+
    "If it was worked, amend or cancel the conflicting time off in Leave before confirming attendance.";
  return Object.assign(Error(message),{conflictExplanation:"Work overlaps booked time off",conflictScope:{
    record:shift.id,people:[person.id],names:[person.name],first,last,spans:[[first,last]],
    scope:{shifts:[shift.id],booking:reference}
  }});
}
export const bookedTimeOff=category=>category==="Compassionate leave" || category==="Maternity leave" || unpaidLeaveTypes.includes(category);
function weeklyTimeOff(data,person,day) {
  return data.ledger.bookings?.find(b=>b.person===person && b.week===weekOfDay(day) && bookedTimeOff(b.category));
}
function standaloneTimeOff(data,person) {
  return data.ledger.actuals.filter(r=>r.person===person && bookedTimeOff(r.absence?.category ?? r.category) &&
    (r.absence?.minutes ?? r.minutes)>0 && !data.shifts.some(s=>s.id===r.id));
}
function timeOffRange(record) {
  return record.absence?.span ?? [record.day*1440,(record.day+1)*1440];
}
export function checkWeeklyTimeOff(data,shift,day,inPeriod) {
  const week=weekOfDay(day);
  if (inPeriod && !inPeriod(shift.day) && !inPeriod(week*7)) return;
  const booking=weeklyTimeOff(data,shift.person,day);
  if (booking) throw timeOffConflict(data,shift,booking.category,booking.id,week*7,week*7+6);
}
function checkUnrosteredSickness(data,shift,intervals,inPeriod) {
  for (const [start,end] of intervals) {
    const booking=sickPeriodOn(data,shift.person,dayOfMinute(start),lastDutyDay(end));
    if (!booking) continue;
    const first=Math.max(dayOfMinute(start),booking.rows[0].day), last=Math.min(lastDutyDay(end),booking.rows.at(-1).day);
    if (inPeriod && !inPeriod(shift.day) && !booking.rows.some(r=>r.day>=first && r.day<=last && inPeriod(r.day))) continue;
    const conflict=timeOffConflict(data,shift,booking.category,booking.id,first,last);
    conflict.message="Sick leave already covers "+dateLabel(first)+". Amend the sickness dates in Leave before recording work on this date.";
    throw conflict;
  }
}
function checkTimeOff(data,shift,intervals,dutyStart,inPeriod) {
  checkUnrosteredSickness(data,shift,intervals,inPeriod);
  checkWeeklyTimeOff(data,shift,dayOfMinute(dutyStart),inPeriod);
  for (const record of standaloneTimeOff(data,shift.person)) {
    if (inPeriod && !inPeriod(shift.day) && !inPeriod(record.day)) continue;
    if (intervals.some(pair=>overlaps(pair,timeOffRange(record))))
      throw timeOffConflict(data,shift,record.absence?.category ?? record.category,record.booking ?? record.id,record.day,record.day);
  }
}
function leaveOnAllocation(data,a,prior) {
  if (prior && prior.person === a.person && prior.day === a.day && JSON.stringify(prior.parts) === JSON.stringify(a.parts)) return [];
  const intervals = ranges(a);
  const weekly = (data.ledger.bookings || []).filter(b => b.week === weekOfDay(a.day) && b.person === a.person)
    .map(b => ({id:b.id, day:b.week*7, category:b.category, minutes:b.weekMinutes}));
  return weekly.concat(data.ledger.actuals.flatMap(record=>record.pairedLeave ? Object.values(record.pairedLeave) : [record]).filter(record => {
    if (record.person !== a.person || record.id === a.id) return false;
    const category = record.absence?.category ?? record.category;
    if (!leaveTypes.includes(category)) return false;
    const duties=absenceDuties(null,record);
    if (!(record.absence?.minutes ?? record.minutes)) {
      // Time taken off still requires pickup consent when its paid credit rounds to zero.
      const reserved=duties ?? (record.absence?.span ? [record.absence.span] : []);
      return category==="Annual leave" && reserved.some(r=>intervals.some(pair=>overlaps(pair,r)));
    }
    const day = record.day;
    return day === a.day || duties?.some(r=>intervals.some(pair=>overlaps(pair,r))) || intervals.some(pair=>overlaps(pair,record.absence?.span ?? [day*1440,(day+1)*1440]));
  }));
}
export function annualPickup(data,a) {
  const prior = a.id && data.shifts.find(s=>s.id===a.id);
  const leave = leaveOnAllocation(data,a,prior).filter(r=>(r.absence?.category ?? r.category)==="Annual leave");
  return leave.length ? JSON.stringify(leave.map(r => [r.id,r.day,r.absence?.minutes ?? r.minutes,r.absence?.span]).sort()) : null;
}
export function checkPickup(data,a,confirmation) {
  if (annualPickup(data,a) !== (confirmation ?? null))
    throw Object.assign(Error("The annual leave on this date needs review. Refresh and confirm the shift with its leave hours."),{code:"STALE"});
}
export function validate(data, a, {checkTrainingCapacity=true, agreementOverride}={}) {
  const p = data.people.find((p) => p.id === a.person);
  if (
    !p?.eligible ||
    !validDay(a.day) ||
    !knownShift(data.ledger, a.kind)
  )
    throw Error("Choose an eligible staff member, date and shift type.");
  if (
    !["Requested", "Confirmed"].includes(a.status) ||
    !Number.isInteger(a.credit) ||
    a.credit < 0 ||
    a.credit > 1440
  )
    throw Error("Check the booking status and credited hours.");
  if (
    !Array.isArray(a.parts) ||
    a.parts.length !== (a.kind === "Split" ? 2 : 1) ||
    a.parts.some(
      (r) =>
        !Array.isArray(r) ||
        r.length !== 2 ||
        r.some((x) => !Number.isInteger(x) || x < 0 || x >= 1440) ||
        r[0] === r[1],
    )
  )
    throw Error("Enter a valid start and finish for each interval.");
  if (a.credit !== shiftCredit(a.parts)) throw Error("Credited hours must match the shift times.");
  const rs = ranges(a);
  validateSplitOrder(rs,a.secondDayOffset);
  if (a.reason != null && (typeof a.reason !== "string" || a.reason.length > 500))
    throw Error("Keep the reason within 500 characters.");
  const prior = data.shifts.find((s) => s.id === a.id);
  checkBookableKind(data.ledger,a.kind,a.day,prior);
  requireOpenPeriod(shiftLockedPeriod(data,prior) || shiftLockedPeriod(data,a));
  if (isArchived(data,a.person) && (!prior || prior.person !== a.person || prior.day !== a.day))
    throw Error("Restore the archived staff member before allocating a new shift.");
  const assignmentRole=allocationRole(data,a,prior);
  if (
    roleList(data).find((r) => r.id === assignmentRole)?.archived &&
    (!prior || prior.person !== a.person || prior.day !== a.day)
  )
    throw Error("This role is archived.");
  if (
    prior &&
    data.ledger.actuals.some((r) => r.id === prior.id) &&
    (prior.person !== a.person ||
      prior.day !== a.day ||
      prior.status !== a.status)
  )
    throw Error(
      "This shift has recorded attendance. Keep the original person, date and status and book a separate assignment.",
    );
  const recorded = data.ledger?.actuals.find((x) => x.id === a.id);
  if (
    prior &&
    recorded?.absence &&
    [
      a.person !== prior.person,
      a.day !== prior.day,
      a.status !== prior.status,
      a.credit !== prior.credit,
      JSON.stringify(a.parts) !== JSON.stringify(prior.parts),
    ].some(Boolean)
  )
    throw Error(
      "Correct the recorded early departure before changing its planned assignment.",
    );
  const away = leaveOnAllocation(data,a,prior).find(r=>!data.shifts.some(s=>s.id===r.id) &&
    bookedTimeOff(r.absence?.category ?? r.category));
  if (away) throw Error("Amend the booked leave before allocating a shift on this date.");
  if (a.status === "Confirmed") {
    checkUnrosteredSickness(data,a,rs);
    if (
      data.shifts.some(
        (s) =>
          s.id !== a.id &&
          s.person === a.person &&
          s.status === "Confirmed" &&
          occupiedRanges(s,data.ledger.actuals.find(r=>r.id===s.id)).some((r) => rs.some((t) => overlaps(t, r))),
      )
    )
      throw Error("This person already has a shift during that interval.");
    const priorWork=prior?.person===a.person && prior.status==="Confirmed" ? coverRanges(prior,recorded) : [];
    const nextRecord=recorded && planTimingChanged(a,prior) ? {...recorded,review:true} : recorded;
    if (checkTrainingCapacity) checkProtectedCapacity(data,a,nextRecord,addedWork(coverRanges(a,nextRecord),priorWork));
    const activities=learningActivities(data);
    if (
      rs.some(slot=>learningConflict(activities,a.person,slot,null,true))
    )
      throw Error(
        "This person is booked on group training during that interval.",
      );
  }
  const conflicts = agreementConflicts(data, a).filter(c => c.firm);
  if (agreementOverride) {
    if (agreementOverride.rev !== data.ledger.rev)
      throw Object.assign(Error("The rota changed. Review the restriction again."), {code:"STALE"});
    if (!conflicts.length) throw Error("There is no current firm restriction to override.");
    if (typeof agreementOverride.reason !== "string" || !agreementOverride.reason.trim() || agreementOverride.reason.length > 500)
      throw Error("Enter an override reason of up to 500 characters.");
  } else if (conflicts.length) {
    throw Object.assign(Error(conflicts.map(c => c.text).join(". ")), {agreementConflict:true});
  }
}

const paidLeaveTypes = ["Annual leave", "Compassionate leave", "Maternity leave", "Sick leave"];
export const unpaidLeaveTypes = ["Dependants’ leave (unpaid)", "Unpaid leave"];
export const leaveTypes = [...paidLeaveTypes, ...unpaidLeaveTypes];
export const payColumns = [
  "Care worked",
  "Training attended",
  "Total worked",
  "Training paid",
  "Contract",
  "Overtime",
  ...paidLeaveTypes,
  "Weekend worked",
  "Hours towards contract",
  "Overtime qualifying",
  "Exceptional paid credit",
  "Training to review",
  ...unpaidLeaveTypes,
];
export const handoverRulesVersion = 4;
// Project both current and historical payroll snapshots into the manual handover.
export const handoverColumns = ["Contracted hours", "Total hours", "Variance", "Overtime hours",
  "Care hours", "Training hours", ...paidLeaveTypes, "Weekend hours", "Exceptional hours", ...unpaidLeaveTypes];
function payComponents(row) {
  const training = row["Training paid"] ?? row["Training attended"] ?? 0;
  const care = row["Care worked"] ?? ((row["Total worked"] ?? 0) - (row["Training attended"] ?? 0));
  const leave = Object.fromEntries(leaveTypes.map(k => [k, row[k] ?? 0]));
  const exceptional = row["Exceptional paid credit"] ?? 0;
  const towardsContract = care + training;
  const qualifying = towardsContract + paidLeaveTypes.reduce((sum,type) => sum + leave[type], 0);
  return {care, training, leave, exceptional, towardsContract, qualifying, total:qualifying + exceptional};
}
export function handoverRow(row) {
  const {care, training, leave, exceptional, total} = payComponents(row);
  return {"Contracted hours":row.Contract ?? 0, "Total hours":total, Variance:total-(row.Contract ?? 0),
    "Overtime hours":row.Overtime ?? 0, "Care hours":care, "Training hours":training, ...leave,
    "Weekend hours":row["Weekend worked"] ?? 0, "Exceptional hours":exceptional};
}
export function sumReportColumns(rows, columns) {
  const totals = Object.fromEntries(columns.map(column => [column, 0]));
  for (const row of rows)
    for (const column of columns) totals[column] += row[column] ?? 0;
  return totals;
}
// Midnight at the end of a training date is stored at minute 1440.
export function trainingFinish(start,end) {
  return end===0 && start>0 ? 1440 : end;
}
export function partialTrainingMinutes(event,start,end) {
  end=trainingFinish(start,end);
  const elapsed = end-start;
  if (!event || !Number.isInteger(start) || !Number.isInteger(end) || start<0 || end>1440 ||
      elapsed<=0 || elapsed>event.credit || (event.start!=null && (start<event.start || end>event.end)))
    throw Error("Enter an attendance start and finish within the booked session duration.");
  return quarter(elapsed);
}

export function weekendShift(day, shift, data) {
  const team = shift?.kind;
  if (team === "Split" && shift.parts?.length)
    return ranges({...shift,day}).some(([lo,hi])=>dutyPremiumWindow(data,lo,hi));
  if (team === "Night" && shift?.parts?.length && data) {
    const [priorStart,priorEnd] = shiftTemplates(data,day-1).Night;
    if (priorEnd < priorStart && shift.parts.every(([s,e])=>s<e && e<=priorEnd)) day--;
  }
  const weekday = dayOfWeek(day);
  if (weekday === 4 && team === "Early") return false;
  if (weekday === 4 && team === "Night") return true;
  if (weekday !== 4) return weekday === 5 || weekday === 6;
  if (shift?.kind === "Late" || shift?.kind === "Night") return true;
  if (shift?.kind === "Early") return false;
  if (shift?.kind === "Long day") return fridayLongMinutes(data,day)>0;
  const late = (data ? shiftTemplates(data,day) : templates).Late[0];
  return (shift?.parts || []).some(([start,end]) => end < start || end > late);
}
export function fridayLongMinutes(data, day) {
  return latestEffective(data?.ledger?.fridayLong, day)?.minutes ?? 420;
}
function premiumInterval(data,shift) {
  if (dayOfWeek(shift.day) !== 4) return null;
  if (shift.kind !== "Long day") return null;
  const finish = ranges({day:shift.day,parts:[shiftTemplates(data,shift.day)["Long day"].slice(0,2)]})[0][1];
  return [finish-fridayLongMinutes(data,shift.day),finish];
}
function dutyPremiumWindow(data,start,end) {
  const day=dayOfMinute(start), weekday=dayOfWeek(day);
  if (weekday===5 || weekday===6) return [start,end];
  if (weekday!==4) return null;
  const late=(data ? shiftTemplates(data,day) : templates).Late[0];
  const from=Math.max(start,day*1440+late);
  return from<end ? [from,end] : null;
}
function premiumWindows(data,shift,record) {
  const duties=confirmedDuties(data,shift,record);
  const day=dayOfMinute(duties[0][0]);
  if (shift.kind==="Split" || shift.kind==="Custom" || !Object.hasOwn(templates,shift.kind)) {
    const weekday=dayOfWeek(day);
    if (shift.kind==="Split" && (weekday===5 || weekday===6)) return duties;
    return duties.map(([lo,hi])=>dutyPremiumWindow(data,lo,hi)).filter(Boolean);
  }
  // A Night that resumes before or at its booked morning finish still belongs
  // to the preceding Night, including an extension past the handover.
  if (shift.kind==="Night" && day===shift.day+1 && duties[0][0]<=ranges(shift).at(-1)[1])
    return weekendShift(shift.day,shift,data) ? null : [];
  const effective={...shift,day,parts:duties.map(pair=>pair.map(minuteOfDay))};
  const window=premiumInterval(data,effective);
  if (window) return [window];
  return weekendShift(day,effective,data) ? null : [];
}
function eligibleMinutes(intervals,windows) {
  if (!windows) return intervalMinutes(intervals);
  return intervals.reduce((sum,[lo,hi])=>sum+windows.reduce((n,[s,e])=>
    n+Math.max(0,Math.min(hi,e)-Math.max(lo,s)),0),0);
}
export function weekendCredit(data, shift, record) {
  const windows = premiumWindows(data, shift, record);
  const weekendShift = windows == null || windows.some(([start, end]) => end > start);
  let weekend = 0;
  if (record.category === "Care worked") {
    const worked = quarter(record.minutes);
    weekend = windows == null ? worked :
      Math.min(worked, quarter(eligibleMinutes(coverRanges(shift, record), windows)));
  }
  return {weekendShift, weekend};
}
export function premiumMinutes(data, shift, record) {
  return weekendCredit(data, shift, record).weekend;
}
export function weekendDuty(data, shift, record) {
  return weekendCredit(data, shift, record ?? {}).weekendShift;
}
function restoreFixedShiftTypes(ledger, today) {
  let changed = false;
  for (const kind of fixedShiftKinds) {
    const entry = ledger.shiftTypes?.[kind];
    if (entry?.archived) {
      delete entry.archived;
      changed = true;
    }
    const history = ledger.shiftNameChanges?.[kind] ?? [];
    if (shiftName(ledger,kind,today) === kind && !history.some(change => change.day > today)) continue;
    const earlierNames = history.filter(change => change.day < today);
    if (shiftName(ledger,kind,today-1) !== kind) earlierNames.push({day:today,name:kind});
    (ledger.shiftNameChanges ??= {})[kind] = earlierNames;
    changed = true;
  }
  return changed;
}
export function upgradeLedger(ledger, shifts, today = londonDay()) {
  // Historical standalone rows need a permanent reference for an in-place correction.
  let changed=restoreFixedShiftTypes(ledger,today);
  // Undated deletions kept their staffing targets live up to this upgrade.
  for (const entry of Object.values(ledger.shiftTypes ?? {})) {
    if (!entry.archived) continue;
    entry.retiredFrom ??= today;
    delete entry.archived;
    changed = true;
  }
  for (const record of ledger.actuals) {
    if (record.id == null) { record.id=crypto.randomUUID(); changed=true; }
  }
  if (ledger.payRules === 2) {
    if (changed) ledger.rev++;
    return changed;
  }
  const byId = new Map(shifts.map((s) => [s.id, s]));
  for (const a of ledger.actuals) {
    const shift = byId.get(a.id);
    if (payrollLocked(ledger,a.day) || (shift?.parts && shiftLockedPeriod({ledger},shift,a))) continue;
    if (shift?.parts?.length) {
      Object.assign(a, weekendCredit({ledger}, shift, a));
      continue;
    }
    // Some early pay entries retain only the shift kind and credited minutes.
    a.weekendShift = weekendShift(a.day, shift, {ledger});
    a.weekend = shift?.kind === "Long day" && dayOfWeek(a.day)===4
      ? Math.min(a.minutes,fridayLongMinutes({ledger},a.day)) * Number(a.category==="Care worked")
      : a.category === "Care worked" && a.weekendShift ? a.minutes : 0;
  }
  ledger.payRules = 2;
  ledger.rev++;
  return true;
}
export function initialLedger(fixture) {
  const actuals = fixture.shifts
    .filter((x) => x.day >= 0)
    .map((x, i) => {
      const category =
        !x.id.startsWith("anc-") && i % 97 === 0
          ? leaveTypes[Math.floor(i / 97) % 4]
          : "Care worked";
      const record = {
        id: x.id,
        person: x.person,
        day: x.day,
        minutes: x.credit,
        category,
      };
      return {...record, ...weekendCredit({ledger:{}}, x, record)};
    });
  return {
    rev: 1,
    payRules: 2,
    profiles: Object.fromEntries(
      fixture.people.map((p) => [
        p.id,
        { payRef: "TEST-" + p.id },
      ]),
    ),
    targets: [],
    attendance: {},
    actuals,
    contracts: Object.fromEntries(
      fixture.people.map((p, i) => [p.id, (i % 4 === 0 ? 28 : 35) * 60]),
    ),
    publications: [],
    closed: null,
  };
}
export function workedEntries(data) {
  // Some early fixtures stored independent pay entries without a linked shift ID.
  const entries = new Map(data.ledger.actuals.map((r) => [r.id ?? Symbol(), r]));
  for (const shift of data.shifts) {
    if (shift.status !== "Confirmed" || payrollLocked(data.ledger, shift.day)) continue;
    const recorded = entries.get(shift.id);
    if (recorded && !recorded.pending) {
      const worked = quarter(recorded.minutes);
      const outcome = {...recorded, minutes:worked, ...weekendCredit(data,shift,recorded)};
      if (recorded.minutes > 0 && !worked && (recorded.intervals || recorded.absence)) outcome.roundedWorkInterval = true;
      if (!recorded.pairedLeave && recorded.absence && recorded.minutes+recorded.absence.minutes===shift.credit)
        outcome.absence = {...recorded.absence, minutes:quarter(shift.credit)-worked};
      entries.set(shift.id,outcome);
      continue;
    }
    const intervals = ranges(shift);
    let minutes = shift.credit;
    if (recorded) {
      const row = bookingFor(data, shift.id)?.rows.find((r) => r.shift === shift.id);
      if (!row || !recorded.absence || recorded.review) continue;
      minutes = row.worked;
    }
    const outcome = {...recorded, id:shift.id, person:shift.person, day:shift.day,
      category:"Care worked", minutes, intervals, pending:false, assumed:true};
    entries.set(shift.id, {...outcome, ...weekendCredit(data, shift, outcome)});
  }
  return entries;
}
// A pay-only correction belongs to the recipient and pay date even if the source booking is later removed.
export function payCreditFor(ledger, entry) {
  return ledger.payCredits?.find(c=>c.id===entry.id && c.person===entry.person && c.day===entry.day);
}
export function payReport(data, weeks, entries = workedEntries(data), start = 0) {
  return hoursReport(data,weeks,entries,start,false);
}
// Pending bookings use planned time. Reviewed outcomes use attendance, including a recorded zero.
export function plannerWeekHours(data,week,entries = workedEntries(data)) {
  return new Map(hoursReport(data,1,entries,week,true).map(p => [p.id,{
    total:handoverRow(p.total)["Total hours"], training:p.total["Training paid"], timingReview:p.total["Training to review"]
  }]));
}
// The saved context is optional on historical courses. Editing and previewing an
// existing course must preserve that distinction when choosing new booking rules.
export function sessionContext(input, previous) {
  return input.context ?? (previous ? previous.context : "auto");
}
function pendingTraining(session, person, entry) {
  return session.people.includes(person) && (!entry || (entry.review &&
    !((entry.sickInterval || entry.unpaidIntervals?.length) && attendanceFacts(session,entry).day===session.day)));
}
function trainingTimingOutstanding(data,person,{event,interval,minutes}) {
  return minutes>0 && !interval && unknownLearning(data,event,person);
}
export function trainingRemovalCredit(data,session) {
  let count=0, paid=0, sick=0;
  for (const person of data.people) {
    const entry=data.ledger.attendance[session.id+"-"+person.id];
    if (!entry) continue;
    const facts=attendanceFacts(session,entry);
    count++;
    if (facts.sickInterval) sick+=trainingSickImpact(data,session,person.id,facts).sick;
    if (!trainingTimingOutstanding(data,person.id,facts)) paid+=facts.paidMinutes;
  }
  return {count,paid,...(sick ? {sick} : {})};
}
function* reportTrainingFacts(data,person,planner) {
  for (const session of data.sessions) {
    const entry=data.ledger.attendance[session.id+"-"+person];
    const recorded=entry && attendanceFacts(session,entry);
    if (planner && pendingTraining(session, person, entry)) {
      yield {...attendanceFacts(session,{attended:session.credit}),session};
      // A same-day amendment keeps the planned duration until reconciliation.
      if (recorded?.day===session.day) continue;
    }
    if (recorded) yield {...recorded,session};
  }
}
function trainingAdjustedWork(data,entries,person,trainingSlots,legacyPartial) {
  const adjusted=new Map();
  if (!trainingSlots.length && !legacyPartial.length) return adjusted;
  // Older partial attendance has only a credit to distribute. Use the stored
  // rota order (day, id) even when a preview edit has reordered its shifts.
  const shifts = legacyPartial.length ? data.shifts.slice().sort((a,b) =>
    a.day - b.day || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)) : data.shifts;
  for (const shift of shifts) {
    if (shift.person !== person) continue;
    const rec = entries.get(shift.id);
    if (!rec || rec.category !== "Care worked") continue;
    const worked = coverRanges(shift,rec);
    const remaining = trainingRelease(worked,trainingSlots,person);
    const elapsed = intervalMinutes(remaining);
    const windows = premiumWindows(data,shift,rec);
    let partial=0,partialPremium=0;
    for (const slot of legacyPartial) {
      const lo=slot.day*1440+slot.start, hi=slot.day*1440+slot.end;
      const during = clipIntervals(remaining, [lo,hi]);
      const deduction = Math.min(slot.remaining, quarter(intervalMinutes(during)));
      partial+=deduction;
      partialPremium+=Math.min(deduction,quarter(eligibleMinutes(during,windows)));
      slot.remaining-=deduction;
    }
    if (!partial && elapsed === intervalMinutes(worked)) continue;
    const care = Math.max(0,Math.min(quarter(rec.minutes),quarter(elapsed))-partial);
    const weekend=rec.weekend ? Math.max(0,Math.min(care,quarter(eligibleMinutes(remaining,windows))-partialPremium,quarter(rec.weekend))) : 0;
    adjusted.set(shift.id,{care,weekend});
  }
  return adjusted;
}
// Remove time already owned by a shift or time-off booking. Only the remainder
// is a separate training absence on the course date.
function standaloneSickIntervals(data, person, day, interval, entries) {
  let remaining=[interval];
  if (sickPeriodOn(data,person,day)) return [];
  if (data.ledger.bookings?.some(b=>b.person===person && b.week===weekOfDay(day) && !b.keepShifts)) return [];
  for (const r of standaloneTimeOff(data,person)) remaining=addedWork(remaining,[timeOffRange(r)]);
  for (const shift of data.shifts) {
    if (shift.person!==person || shift.status!=="Confirmed") continue;
    const record=entries.get(shift.id);
    remaining=addedWork(remaining,coverRanges(shift,record));
    remaining=addedWork(remaining,absentRanges(shift,record));
  }
  return remaining;
}
// Shift-linked sickness is displayed on the original shift's card, including overnight.
export function plannerSessionCards(data,activities,entries) {
  return activities.flatMap(a=>{
    if (a.status!=="Unavailable") return [a];
    return standaloneSickIntervals(data,a.people[0],a.day,learningInterval(a),entries).map(([lo,hi])=>({
      ...a,start:lo-a.day*1440,end:hi-a.day*1440}));
  });
}
export function recordedTrainingSickness(data,person,entries,onSick) {
  trainingHourAdjustments(data,person,entries,false,null,onSick);
}
function trainingHourAdjustments(data,person,entries,planner,addHours,onSick) {
  const trainingSlots = [], unpaidSlots = [], sickSlots = [], legacyPartial = [];
  for (const facts of reportTrainingFacts(data,person,planner)) {
    const {event,day,interval,minutes,paidMinutes,recordedOnly}=facts;
    const attendedCredit=quarter(minutes);
    for (const [start,end] of facts.unpaidIntervals ?? [])
      unpaidSlots.push({day,start,end,people:[person]});
    if (facts.sickInterval) {
      const [start,end]=facts.sickInterval;
      const slot={day,start,end,people:[person]};
      const outside=standaloneSickIntervals(data,person,day,learningInterval(slot),entries);
      const independent=intervalMinutes(trainingRelease(outside,sickSlots,person));
      // Round the combined paid duration once, then allocate the balance to sickness.
      slot.sick=quarter(minutes+independent)-attendedCredit;
      slot.session=facts.session;
      addHours?.(day,"Sick leave",slot.sick);
      sickSlots.push(slot);
    }
    if (trainingTimingOutstanding(data,person,facts)) {
      addHours?.(day,"Training to review",attendedCredit);
      if (planner) addHours?.(day,"Training paid",attendedCredit);
      continue;
    }
    if (effectiveTrainingContext(event)!=="separate" && minutes>0) {
      const times = interval ?? (event.start != null ? [event.start,event.end] : null);
      if (times) {
        const slot={day,start:times[0],end:times[1],people:[person]};
        if (recordedOnly)
          legacyPartial.push({...slot,remaining:attendedCredit});
        else trainingSlots.push(slot);
      }
    }
    addHours?.(day,"Training attended",attendedCredit);
    addHours?.(day,"Training paid",planner ? attendedCredit : paidMinutes);
  }
  // Move the exact reduction in credited care into sick leave on the shift's
  // payroll week. This preserves quarter-hour rounding and overnight ownership.
  const careAfter=slots=>trainingAdjustedWork(data,entries,person,slots,legacyPartial.map(slot=>({...slot})));
  const beforeUnpaid=unpaidSlots.length ? careAfter(trainingSlots) : null;
  const beforeSickness=careAfter(trainingSlots.concat(unpaidSlots));
  const base=trainingSlots.concat(unpaidSlots);
  let adjustments=beforeSickness;
  if (onSick) {
    // Attribute the same rounded care transfer to each course once, including
    // consecutive short absences on a single shift and duties across midnight.
    for (const slot of sickSlots) {
      base.push(slot);
      const after=careAfter(base);
      let sick=slot.sick;
      for (const [id,adjusted] of after) {
        const before=adjustments.get(id)?.care ?? quarter(entries.get(id).minutes);
        sick+=Math.max(0,before-adjusted.care);
      }
      onSick(slot.session,slot.day,sick);
      adjustments=after;
    }
  } else if (sickSlots.length) adjustments=careAfter(base.concat(sickSlots));
  return {adjustments,beforeSickness,beforeUnpaid};
}
function hoursReport(data,weeks,entries,start,planner,detailPerson) {
  const outcomes = Array.from(entries.values());
  if (!Number.isInteger(weeks) || weeks < 1 || weeks > 5) throw Error("Choose a valid payroll period.");
  return data.people.map((p) => {
    const rows = Array.from({ length: weeks }, () =>
      Object.fromEntries(payColumns.map((k) => [k, 0])),
    );
    const details=detailPerson===p.id ? [] : null;
    for (const b of data.ledger.bookings || []) {
      if (b.person!==p.id) continue;
      const periodSick=b.sickMinutes!=null;
      const week=periodSick ? weekOfDay(b.rows[0].day) : b.week;
      if (week==null || !rows[week-start]) continue;
      rows[week-start][b.category]+=periodSick ? b.sickMinutes : b.weekMinutes;
      if (periodSick && details) details.push({sickBooking:b.id,day:b.rows[0].day,lastDay:b.rows.at(-1).day,
        category:b.category,minutes:b.sickMinutes});
    }
    const {adjustments,beforeSickness,beforeUnpaid}=trainingHourAdjustments(data,p.id,entries,planner,(day,category,minutes)=>{
      const row=rows[weekOfDay(day)-start];
      if (row) row[category]+=minutes;
    });
    const credits=new Map((data.ledger.payCredits ?? []).filter(c=>c.person===p.id && rows[weekOfDay(c.day)-start])
      .map(c=>[JSON.stringify([c.id,c.day]),c]));
    for (const entry of outcomes) {
      if (entry.person!==p.id) continue;
      const w=rows[weekOfDay(entry.day)-start];
      if (!w) continue;
      const adjusted=adjustments.get(entry.id);
      const minutes=adjusted?.care ?? quarter(entry.minutes);
      const careBeforeSickness=beforeSickness.get(entry.id)?.care ?? quarter(entry.minutes);
      const unpaid=beforeUnpaid ? Math.max(0,(beforeUnpaid.get(entry.id)?.care ?? quarter(entry.minutes))-careBeforeSickness) : 0;
      const sickTransfer=Math.max(0,careBeforeSickness-minutes);
      w["Sick leave"]+=sickTransfer;
      const weekend=adjusted?.weekend ?? quarter(entry.weekend || 0);
      const leave=quarter(entry.absence?.minutes ?? 0);
      const key=JSON.stringify([entry.id,entry.day]);
      const exceptional=quarter(credits.get(key)?.extraPaid ?? entry.extraPaid ?? 0);
      credits.delete(key);
      w[entry.category]+=minutes;
      w["Weekend worked"]+=weekend;
      w["Exceptional paid credit"]+=exceptional;
      if (entry.absence) w[entry.absence.category]+=leave;
      if (entry.pairedLeave) w["Annual leave"]+=entry.annualMinutes;
      if (details) details.push({id:entry.id,day:entry.day,category:entry.category,minutes,weekend,exceptional,
        absence:entry.absence && {category:entry.absence.category,minutes:leave},
        ...(entry.pairedLeave ? {annualMinutes:entry.annualMinutes} : {}),
        assumed:entry.assumed,...(sickTransfer ? {trainingSickness:sickTransfer} : {}),
        ...(unpaid ? {trainingUnpaid:unpaid} : {}),trainingDeduction:quarter(entry.minutes)-minutes-sickTransfer-unpaid});
    }
    for (const credit of credits.values()) {
      if (!credit.extraPaid) continue;
      rows[weekOfDay(credit.day)-start]["Exceptional paid credit"]+=credit.extraPaid;
      if (details) details.push({id:credit.id,day:credit.day,creditOnly:true,exceptional:credit.extraPaid});
    }
    for (const [week, w] of rows.entries()) {
      const {towardsContract, qualifying} = payComponents(w);
      w["Hours towards contract"] = towardsContract;
      w.Contract = contractAt(data, p.id, start + week);
      w["Total worked"] = w["Care worked"] + w["Training attended"];
      w["Overtime qualifying"] = qualifying;
      w.Overtime = Math.max(0, w["Overtime qualifying"] - w.Contract);
    }
    return {
      id: p.id,
      name: p.name,
      payRef: data.ledger.profiles?.[p.id]?.payRef || "",
      rows,
      total: sumReportColumns(rows, payColumns),
      ...(details && {entries:details}),
    };
  });
}
export function attendanceEvent(session,previous) {
  return previous?.event ?? previous?.history?.find(h=>h.session && h.recordedDay===(previous.day ?? session?.day))?.session ?? session;
}
// Original timed course rows predate the context field and reserve their
// interval against care allocations. Apply the same rule to factual attendance.
export function effectiveTrainingContext(event) {
  return event.context ?? (event.start==null ? "auto" : "separate");
}
export function hasAttended(entry) {
  return !!(entry && (entry.attended > 0 || entry.fullAttendance || entry.attendedInterval));
}
export function paidTrainingMinutes(entry) {
  return quarter(entry?.paid ?? entry?.attended ?? 0);
}
// An older partial decision may retain a duration but no factual start or finish.
// Keep the occurrence available for reservation checks without inventing an interval.
export function attendanceFacts(session,entry) {
  const occurrence=attendanceEvent(session,entry);
  const day=entry?.day ?? occurrence.day;
  const event=day===occurrence.day ? occurrence : {...occurrence,day};
  const full=entry?.fullAttendance ?? (entry?.attended>0 && entry.attended===event.credit);
  const interval=entry?.attendedInterval ?? (full && event.start!=null ? [event.start,event.end] : null);
  const minutes=interval ? interval[1]-interval[0] : full ? event.credit : entry?.attended ?? 0;
  const recordedOnly=minutes>0 && !interval && !full;
  return {event,day,interval,minutes,recordedOnly,paidMinutes:paidTrainingMinutes(entry),
    ...(entry?.sickInterval ? {sickInterval:entry.sickInterval} : {}),
    ...(entry?.unpaidIntervals ? {unpaidIntervals:entry.unpaidIntervals} : {})};
}
function attendanceTimes(selectedEvent,previous,input) {
  const mode=input.attendanceMode;
  if (mode!=null && !["full","partial","missed","leftSick","sick","absent","recorded"].includes(mode))
    throw Error("Choose a training attendance outcome.");
  if (mode==="recorded" && (!previous || previous.attended!==input.attended || !attendanceFacts(selectedEvent,previous).recordedOnly))
    throw Error("Enter actual attendance times or choose a session outcome.");
  if (["sick","leftSick","missed"].includes(mode)) {
    const start=selectedEvent.start ?? input.scheduledStart ?? input.sickStart;
    const end=selectedEvent.start!=null ? selectedEvent.end : start+selectedEvent.credit;
    if (!Number.isInteger(start) || start<0 || start>=1440 || end>1440 || end<=start)
      throw Error("Enter the scheduled training start. The session must finish on its booked date.");
    if (mode==="sick") {
      if (input.attendStart!=null || input.attendEnd!=null || input.attended>0)
        throw Error("Choose Went home sick to record attendance before sickness.");
      return {attendedInterval:null,attended:0,fullAttendance:false,sickInterval:[start,end]};
    }
    const attended=partialTrainingMinutes({...selectedEvent,start,end},input.attendStart,input.attendEnd);
    const finish=trainingFinish(input.attendStart,input.attendEnd);
    if (mode==="leftSick" && finish===end)
      throw Error("Enter the time the person went home sick, before the scheduled finish.");
    const unpaidIntervals=[];
    if (input.attendStart>start) unpaidIntervals.push([start,input.attendStart]);
    if (mode==="missed" && finish<end) unpaidIntervals.push([finish,end]);
    return {attendedInterval:[input.attendStart,finish],attended,fullAttendance:false,unpaidIntervals,
      ...(mode==="leftSick" ? {sickInterval:[finish,end]} : {})};
  }
  let attendedInterval = null;
  let attended = input.attended;
  if (input.attendStart != null || input.attendEnd != null || input.attendanceMode === "partial") {
    attended = partialTrainingMinutes(selectedEvent,input.attendStart,input.attendEnd);
    attendedInterval = [input.attendStart,trainingFinish(input.attendStart,input.attendEnd)];
  } else if (input.attendanceMode === "full") attended = selectedEvent?.credit;
  else if (input.attendanceMode === "absent") attended = 0;
  else if (selectedEvent?.start != null && effectiveTrainingContext(selectedEvent)!=="separate" &&
      attended > 0 && attended < selectedEvent.credit) {
    if (!previous?.attendedInterval || previous.attended !== attended)
      throw Error("Enter the attended start and finish within this on-duty session.");
    attendedInterval = previous.attendedInterval;
  }
  const fullAttendance = !attendedInterval && attended>0 && attended===selectedEvent?.credit;
  if (fullAttendance && selectedEvent.start!=null && quarter(attended)===0)
    attendedInterval = [selectedEvent.start,selectedEvent.end];
  return {attendedInterval,attended,fullAttendance};
}
export function projectTrainingAttendance(session,previous,input) {
  const retain=input.keepDate!==false;
  const event=attendanceEvent(session,retain ? previous : null);
  if (!event) throw Error("Check the attendee and minutes.");
  const times=attendanceTimes(event,previous,input);
  const day=retain ? previous?.day ?? event.day : event.day;
  const facts=attendanceFacts(event,{...times,day});
  if (input.paid!=null && (!Number.isInteger(input.paid) || input.paid<0 || input.paid>1440 || quarter(input.paid)!==facts.paidMinutes))
    throw Error("Training pay is calculated from attendance. Reopen attendance to record the actual times.");
  return {...facts,...times};
}
// Use the same payroll calculation as the saved handover. The preceding week
// can own an overnight shift that contains this session.
export function trainingSickImpact(data,session,person,proposal) {
  const key=session.id+"-"+person;
  const week=weekOfDay(proposal.day);
  function totals(sickInterval) {
    const d={...data,people:data.people.filter(p=>p.id===person),ledger:{...data.ledger,attendance:{
      ...data.ledger.attendance,[key]:{...proposal,attendedInterval:proposal.interval,attended:proposal.minutes,
        paid:proposal.paidMinutes,review:false,sickInterval}}}};
    return payReport(d,3,undefined,week-1)[0].total;
  }
  const before=totals(null), after=totals(proposal.sickInterval);
  return {sick:after["Sick leave"]-before["Sick leave"],care:before["Care worked"]-after["Care worked"]};
}
// A course amendment affects its booking. An attendance decision replaces one person's
// previous factual interval, or the provisional booking while attendance is outstanding.
function trainingDutyRanges(data,event,person,sickness) {
  const duty=[];
  const onDuty=effectiveTrainingContext(event)!=="separate";
  for (const shift of data.shifts) {
    if (shift.person!==person || shift.status!=="Confirmed") continue;
    const actual=data.ledger.actuals.find(a=>a.id===shift.id);
    const intervals=sickness ? [...absentRanges(shift,actual)] : [...reservedLeaveRanges(shift,actual)];
    if (onDuty || sickness) intervals.push(...coverRanges(shift,actual));
    for (const interval of intervals) duty.push({day:shift.day,interval});
  }
  return duty;
}
function eventWindow(event) {
  return event.start!=null ? [event.start,event.end] : event.context==="separate" ? null : [0,1440];
}
export function trainingImpactDays(data, session, person, attempt) {
  // A settled individual record can belong to an earlier occurrence. Include
  // the current booking when it is provisional or the decision moves to it.
  const days=new Set(person ? [] : [session.day]);
  function include(event,id,window,sickness=false) {
    days.add(event.day);
    if (!window) return;
    const slot=window.map(t=>event.day*1440+t);
    for (const r of trainingDutyRanges(data,event,id,sickness)) if (overlaps(r.interval,slot)) days.add(r.day);
  }
  for (const id of person ? [person] : data.people.map(p=>p.id)) {
    const booked=session.people.includes(id);
    const entry=data.ledger.attendance[session.id+"-"+id];
    if (!booked && !entry) continue;
    const {event:recorded}=attendanceFacts(session,entry);
    if (booked && (!attempt || !entry || entry.review)) include(session,id,eventWindow(session));
    if (entry) {
      days.add(attendanceEvent(session,entry).day);
      const absenceIntervals=[entry.sickInterval,...(entry.unpaidIntervals ?? [])].filter(Boolean);
      include(recorded,id,entry.attendedInterval ?? (hasAttended(entry) || (!attempt && !absenceIntervals.length) ? eventWindow(recorded) : null));
      for (const interval of absenceIntervals)
        include(recorded,id,interval,true);
    }
    if (!attempt) continue;
    const next=attempt.keepDate===false ? session : recorded;
    let window=eventWindow(next), outcome;
    try {
      outcome=projectTrainingAttendance(session,entry,attempt);
    } catch {
      // Invalid attempts can still be indexed by the established course dates.
    }
    if (outcome) {
      const {attendedInterval,attended}=outcome;
      if (attendedInterval || attended===0) window=attendedInterval;
      for (const interval of [outcome.sickInterval,...(outcome.unpaidIntervals ?? [])].filter(Boolean))
        include(outcome.event,id,interval,true);
      if (attended>0 || attendedInterval || outcome.sickInterval) {
        // Both attendance and recorded sickness can use the time a direct-hours course needs.
        const attendance={...data.ledger.attendance,[session.id+"-"+id]:outcome};
        const projected={...data,ledger:{...data.ledger,attendance}};
        for (const conflict of conflictingAttendance(projected,{day:next.day,personId:id}))
          for (const origin of conflict.dutyDays ?? []) days.add(origin);
      }
    }
    include(outcome?.event ?? next,id,window);
  }
  return days;
}
export function canRecordAttendance(data,session,id) {
  // A non-attendance decision can leave protected care untouched. Check the selected outcome in the form.
  return !trainingLockedPeriods(data,session,id,{attendanceMode:"absent"}).length;
}
export function attendanceNeedsTimes(data,session,person) {
  const entry=data.ledger.attendance[session.id+"-"+person];
  if (!entry || entry.review) return session.people.includes(person) && unknownLearning(data,session,person);
  return trainingTimingOutstanding(data,person,attendanceFacts(session,entry));
}
export function trainingToReconcile(data,start,end) {
  const outstanding = conflictingAttendance(data,{start,end});
  for (const session of data.sessions) {
    for (const person of data.people) {
      const booked = session.people.includes(person.id);
      const entry = data.ledger.attendance[session.id+"-"+person.id];
      if (!booked && !entry) continue;
      const {day}=attendanceFacts(session,entry);
      const needsTimes=attendanceNeedsTimes(data,session,person.id);
      const unresolved = !entry || entry.review || needsTimes;
      if (unresolved && [...trainingImpactDays(data,session,person.id)].some(day=>day>=start*7 && day<end*7))
        outstanding.push({session:session.id,title:attendanceTitle(session,entry,person.id),person:person.name,personId:person.id,day,
          ...(needsTimes ? {reason:"Enter attendance start and finish times to reconcile training with care before sign-off."} : {})});
    }
  }
  return outstanding;
}
export function trainingLockedPeriods(data, session, person, attempt) {
  if (!data.ledger.closed && !data.ledger.periods?.length && !data.ledger.reservedLocks?.length) return [];
  const periods = new Set();
  for (const day of trainingImpactDays(data,session,person,attempt)) {
    const period = lockedPeriod(data.ledger,day);
    if (period) periods.add(period);
  }
  return [...periods];
}
// An amendment changes current bookings. Deletion also removes attendance
// retained by people who are no longer on the course.
export function trainingBookingDays(data,session) {
  const days=new Set([session.day]);
  for (const id of session.people) {
    for (const day of trainingImpactDays(data,session,id)) days.add(day);
  }
  return days;
}
export function trainingBookingLock(data,session) {
  const l=data.ledger;
  if (!l.closed && !l.periods?.length && !l.reservedLocks?.length) return;
  for (const day of trainingBookingDays(data,session)) {
    const period=lockedPeriod(l,day);
    if (period) return period;
  }
}
function deleteTraining(data,input) {
  const session = data.sessions.find(s => s.id === input.id);
  if (!session) throw Error("This training session no longer exists.");
  const ledger = data.ledger;
  const periods = trainingLockedPeriods(data,session);
  if (periods.length) throw Error("Unlock each affected payroll period before deleting this training session.");
  for (const person of data.people) delete ledger.attendance[session.id+"-"+person.id];
  data.sessions = data.sessions.filter(s => s.id !== session.id);
  ledger.sessions = (ledger.sessions || []).filter(s => s.id !== session.id);

}
function assignmentDays(data,shift) {
  if (!shift) return [];
  const record=data.ledger.actuals.find(a=>a.id===shift.id);
  const days=dutyDates(affectedDutyRanges(shift,record));
  days.add(shift.day);
  return [...days].sort((a,b)=>a-b);
}
export function shiftStaffingImpact(data,next,shift,proposed) {
  const days=new Set([...assignmentDays(data,shift),...assignmentDays(next,proposed)]);
  const deficits=[];
  for (const week of new Set([...days].map(weekOfDay))) {
    const before=staffing(data,week), after=staffing(next,week);
    for (const day of days) {
      if (weekOfDay(day)!==week) continue;
      const previous=before.map(g=>gapOnDay(g,day)).filter(Boolean);
      for (const gap of after.map(g=>gapOnDay(g,day)).filter(Boolean)) {
        const unchanged=previous.filter(g=>g.band===gap.band && g.role===gap.role && g.check===gap.check &&
          gapShiftDay(g)===gapShiftDay(gap) && g.have<=gap.have);
        let changed=[[gap.start,gap.end]];
        for (const g of unchanged) changed=subtractInterval(changed,g.start,g.end);
        for (const [start,end] of changed) deficits.push({...gap,start,end});
      }
    }
  }
  return {days,deficits};
}
export function hasRoleTarget(state,role,person,days) {
  return [...days].some(day=>targetBands(state.ledger,day).some(band=>{
    if (targetFor(state,day,band,role)>0) return true;
    const female=femaleTargetFor(state,day,band);
    return female.minimum>0 && matchesStaffingGap(state,{check:"female",roles:female.roles},person,role);
  }));
}
function applicableShiftGaps(state,days,person,role,intendedRole) {
  const relevant=[];
  for (const week of new Set(days.map(weekOfDay))) {
    const gaps=activeStaffing(state,week).filter(g=>matchesStaffingGap(state,g,person,role) ||
      (intendedRole && matchesStaffingGap(state,g,person,intendedRole)));
    for (const day of days) {
      if (weekOfDay(day)!==week) continue;
      for (const gap of gaps) {
        const part=gapOnDay(gap,day);
        if (part) relevant.push(part);
      }
    }
  }
  return relevant;
}
// Project the same attendance and cover changes for the editor and the atomic save.
export function projectedShift(data,original,proposed,intendedRole) {
  const next={...data,ledger:{...data.ledger,shiftRoles:{...data.ledger.shiftRoles},
    actuals:data.ledger.actuals.map(r=>r.id===proposed.id ? {...r} : r)},
    shifts:[...data.shifts.filter(s=>s.id!==proposed.id),proposed]};
  saveMetadata(next,proposed,original,{},"preview");
  const deficits=original ? shiftStaffingImpact(data,next,original,proposed).deficits.filter(g=>g.day>=londonDay()) : [];
  const days=assignmentDays(next,proposed);
  const role=assignedRole(next,proposed);
  const relevant=applicableShiftGaps(next,days,proposed.person,role,intendedRole);
  for (const gap of deficits) {
    if (!relevant.some(g=>g.day===gap.day && gapShiftDay(g)===gapShiftDay(gap) &&
        g.role===gap.role && g.band===gap.band && g.check===gap.check &&
        g.start<=gap.start && g.end>=gap.end)) relevant.push(gap);
  }
  const targetDays=days.filter(day=>hasRoleTarget(next,role,proposed.person,[day]));
  const warnings=relevant.map(g=>JSON.stringify([g.day,gapShiftDay(g),g.band,g.role,g.check,
    g.roles?.slice().sort(),g.start,g.end,g.have,g.need])).sort();
  const clearedGaps=!relevant.length && targetDays.length
    ? applicableShiftGaps(data,days,proposed.person,role,intendedRole).length : 0;
  const review=JSON.stringify([role,warnings.length ? [] : targetDays,warnings,...(clearedGaps ? [clearedGaps] : [])]);
  return {next,days,relevant,targetDays,clearedGaps,deficits,review};
}
export function checkStaffingReview(data,prior,proposed,review,intendedRole) {
  // Quick allocations display no staffing assessment. Full editors send the assessment they displayed.
  if (!prior && review==null) {
    if (!intendedRole || allocationRole(data,proposed,prior)===intendedRole) return;
  } else {
    const result=projectedShift(data,prior,proposed,intendedRole);
    if (review==null ? !result.relevant.length : result.review===review) return;
  }
  throw Object.assign(Error("Staffing has changed. Review the updated cover warning, then save again to proceed or cancel."),{code:"STALE"});
}
function withdrawShift(data,shift,reason,actor,stamp) {
  const l = data.ledger;
  const effective = workedEntries(data).get(shift.id);
  const booking = bookingFor(data, shift.id);
  const linkedBookings=l.bookings?.filter(b=>b.rows.some(r=>r.shift===shift.id)) ?? [];
  if (booking)
    l.bookings = l.bookings.flatMap((b) => {
      if (!b.rows.some(r=>r.shift===shift.id)) return [b];
      const rows = b.rows.filter((r) => r.shift !== shift.id);
      return rows.length ? [{ ...b, rows }] : [];
    });
  (l.withdrawn ??= {})[shift.id] = {
    plan: structuredClone(shift),
    booking: booking ? structuredClone(booking) : undefined,
    ...(linkedBookings.length>1 ? {bookings:structuredClone(linkedBookings)} : {}),
    actual: effective,
    ...(l.shiftNotes?.[shift.id] ? {shiftNote:l.shiftNotes[shift.id]} : {}),
    actor,
    stamp,
    reason,
  };
  for (const approval of l.agreementOverrides ?? []) {
    if (approval.shift===shift.id && approval.status==="Approved")
      Object.assign(approval,{status:"Superseded",endedBy:actor,endedAt:stamp});
  }
  if (l.shiftNotes) delete l.shiftNotes[shift.id];
  l.actuals = l.actuals.filter((a) => a.id !== shift.id);
  data.shifts = data.shifts.filter((a) => a.id !== shift.id);
}

export function overrideWithdrawalImpact(data,id) {
  const approval = data.ledger.agreementOverrides?.find(o => o.id === id && o.status === "Approved");
  if (!approval) throw Error("This approval is no longer current.");
  const shift = data.shifts.find(s => s.id === approval.shift);
  if (!shift) throw Error("This shift is no longer on the rota.");
  requireOpenPeriod(shiftLockedPeriod(data,shift));
  const ledger = {...data.ledger, agreementOverrides:data.ledger.agreementOverrides.filter(o => o !== approval)};
  const conflicts = agreementConflicts({...data,ledger},shift).filter(c => c.firm);
  return {approval,shift,conflicts,removal:conflicts.length ? withdrawalImpact(data,shift) : null};
}

export function withdrawalImpact(data,shift) {
  const next={...data,ledger:structuredClone(data.ledger)};
  applyDecision(next,{type:"withdraw",id:shift.id,shiftRev:shift.rev,rev:data.ledger.rev,reason:"Preview"},"preview",null);
  const {days,deficits}=shiftStaffingImpact(data,next,shift,null);
  const pay={};
  for (const week of new Set([...days].map(weekOfDay))) {
    const row=d=>handoverRow(payReport(d,1,undefined,week).find(p=>p.id===shift.person).total);
    const original=row(data), revised=row(next);
    for (const key of Object.keys(original)) pay[key]=(pay[key] ?? 0)+original[key]-revised[key];
  }
  const gaps=deficits.map(g=>[g.day,gapShiftDay(g),g.band,g.role,g.check,g.roles,g.start,g.end,g.have,g.need]);
  const linked=(data.ledger.bookings ?? []).flatMap(b=>b.rows.filter(r=>r.shift===shift.id)
    .map(r=>[b.id,b.category,r.day,r.start,r.end]));
  const review=JSON.stringify([shift.rev,assignedRole(data,shift),pay,gaps,
    linked.length>1 ? linked : linked[0]]);
  return {deficits,pay,review};
}
// The form and commit project the same attendance before on-duty training deductions.
export function projectActualAttendance(data,source,previous,input) {
  const a=previous ? {...previous} : {id:source.id,person:source.person,day:source.day};
  let intervals = null;
  const parts = input.parts ?? (input.start != null && input.end != null ? [[input.start,input.end]] : null);
  if ((input.start == null) !== (input.end == null))
    throw Error("Enter both actual times.");
  if (input.parts != null && (source?.kind !== "Split" || input.start != null ||
      !Array.isArray(parts) || parts.length < 1 || parts.length > 2))
    throw Error("Enter the worked intervals for this Split assignment.");
  const secondOnly=input.singleSecondOffset!=null;
  if (secondOnly && (source?.kind!=="Split" || parts?.length!==1 ||
      input.category!=="Care worked" || ![0,1].includes(input.singleSecondOffset)))
    throw Error("Check the working date of the second Split duty.");
  if (source && parts && input.category === "Care worked") {
    shiftCredit(parts);
    const overnight = ranges(source).at(-1)[1] >= (source.day+1)*1440;
    const day=input.actualDay ?? (overnight ? null : source.day);
    const firstDay=day-(input.singleSecondOffset ?? 0);
    if (!Number.isInteger(day) || firstDay<source.day || firstDay>source.day+Number(overnight))
      throw Error("Select the civil date when actual work started on this shift.");
    intervals=ranges({day,parts});
    validateSplitOrder(intervals,input.secondDayOffset);
  }
  const actualDuration = source ? intervalMinutes(intervals || ranges(source)) : 0;
  if (input.noWork===true && input.category==="Care worked" && (intervals || (input.minutes!=null && input.minutes!==0)))
    throw Error("Choose no work or enter the worked interval.");
  // An explicitly confirmed short duty keeps its factual intervals even when care pay rounds to zero.
  if (source && input.category==="Care worked" && input.noWork===false && !intervals && quarter(actualDuration)===0)
    intervals=ranges(source);
  // Older callers used zero minutes alone to clear attendance.
  const unworked=input.category==="Care worked" && (input.noWork===true ||
    (input.noWork==null && input.minutes===0 && !intervals));
  const paid=source ? (unworked ? 0 : quarter(actualDuration)) : quarter(input.minutes);
  if (source && input.minutes!=null && quarter(input.minutes)!==paid)
    throw Error("Hours must fit the attendance interval. Change the actual start and finish times.");
  // Capture before clearing attendance, also when amending an existing absence.
  let duties;
  if (source && input.category!=="Care worked") {
    duties=a.absence && Object.hasOwn(a,"beforeDeparture")
      ? a.beforeDeparture?.intervals ?? ranges(source)
      : absenceDuties(source,a) ?? a.intervals ?? ranges(source);
  }
  const wasSick = (a.absence?.category ?? a.category) === "Sick leave";
  if (input.category === "Sick leave" && !wasSick)
    a.beforeDeparture = previous ? structuredClone(previous) : null;
  if (input.category !== "Sick leave") delete a.beforeDeparture;
  a.roleReview=!!source && !!roleNeedsReview(data,source,previous ? a : null);
  if (duties) a.duties=structuredClone(duties);
  else delete a.duties;
  if (secondOnly) a.singleSecondOffset=input.singleSecondOffset;
  else delete a.singleSecondOffset;
  delete a.assumed;
  delete a.absence;
  delete a.reconciledLeave;
  Object.assign(a, {
    actualDay:intervals ? dayOfMinute(intervals[0][0]) : null,
    intervals,
    pending: false,
    review: false,
    roundedWorkInterval: !!intervals && actualDuration > 0 && quarter(actualDuration) === 0,
    wholeShiftAbsent: input.category !== "Care worked",
    minutes: paid,
    category: input.category,
  });
  Object.assign(a, source ? weekendCredit(data,source,a) : {weekend:0, weekendShift:false});
  return a;
}
export const agencyStatuses=["Requested","Confirmed","Attended","No-show","Cancelled"];
export function agencyOnDuty(b) {
  return b.status==="Confirmed" || b.status==="Attended";
}
export function agencyCover(b) {
  return agencyOnDuty(b) ? b.intervals ?? ranges(b) : [];
}
export function agencyBookingLock(ledger,booking) {
  return lockedIntervals(ledger,ranges(booking));
}
export function agencyPerson(b) {
  return b.workerId || b.id;
}
export function agencyRequestsForGap(data,gap) {
  const requests=(data.ledger.agencyBookings ?? []).filter(b=>b.status==="Requested" &&
    b.day>=gap.day-1 && b.day<=gap.day+1 && (gap.check==="female" ? b.female && gap.roles.includes(b.role) : b.role===gap.role));
  if (!requests.length) return [];
  if (gap.band==="Daily") return requests.filter(b=>ranges(b).some(([lo])=>dayOfMinute(lo)===gap.day));
  const window=[gap.day*1440+gap.start,gap.day*1440+gap.end];
  const {teams,handovers}=staffingWindows(data,gap.day-2,gap.day+2);
  return requests.filter(b=>ranges(b).some(pair=>overlaps(pair,window) &&
    staffingIntervals(b,pair,teams,handovers,pair[0]).some(s=>s.name===gap.band && overlaps(s.pair,window))));
}
function saveAgencyBooking(data,input) {
  const bookings=data.ledger.agencyBookings ?? [];
  const old=bookings.find(b=>b.id===input.id);
  if (input.id && !old) throw Error("Booking no longer exists. Reopen the planner.");
  const {day,kind,role,parts,status}=input;
  if (!validDay(day) || !knownShift(data.ledger,kind) || !agencyStatuses.includes(status))
    throw Error("Choose a valid date, shift type and booking status.");
  checkBookableKind(data.ledger,kind,day,old);
  if (!roleList(data).some(r=>r.id===role && (!r.archived || old?.role===role)))
    throw Error("Choose an available role.");
  const agency=String(input.agency ?? "").trim(), name=String(input.name ?? "").trim();
  if (!agency) throw Error("Choose an agency.");
  if (agency.length>100 || name.length>100) throw Error("Keep agency and worker names within 100 characters.");
  if (!Array.isArray(parts) || parts.length!==(kind==="Split" ? 2 : 1)) throw Error("Enter the hours for each shift interval.");
  shiftCredit(parts);
  const b={id:old?.id ?? "agency-"+crypto.randomUUID(),agency,name,day,kind,role,parts,status,female:input.female===true};
  const plan=ranges(b);
  validateSplitOrder(plan);
  if (old) requireOpenPeriod(agencyBookingLock(data.ledger,old));
  requireOpenPeriod(lockedIntervals(data.ledger,plan));
  if (status==="Attended") {
    if (!Array.isArray(input.intervals) || !input.intervals.length || input.intervals.length>plan.length)
      throw Error("Enter the hours attended, or choose No-show.");
    b.intervals=input.intervals.map((pair,i)=>{
      if (!Array.isArray(pair) || pair.length!==2 || !pair.every(Number.isSafeInteger) || pair[0]>=pair[1] ||
          !plan.some(([lo,hi])=>lo<=pair[0] && pair[1]<=hi) || (i && input.intervals[i-1][1]>pair[0]))
        throw Error("Attended hours must be within the booked intervals. Amend the booking times first if needed.");
      return pair;
    });
  }
  const directory=resolveAgencyBooking(data.ledger,input,b,old);
  if (b.workerId) {
    if (agencyOnDuty(b) && bookings.some(other=>other.id!==b.id && other.workerId===b.workerId &&
        agencyCover(other).some(a=>agencyCover(b).some(c=>overlaps(a,c)))))
      throw Error("This agency worker is already covering another booking during these hours.");
  }
  data.ledger.agencyDirectory=directory;
  data.ledger.agencyBookings=old ? bookings.map(x=>x.id===old.id ? b : x) : [...bookings,b];
}

export function applyDecision(data, input, actor, stamp) {
  const l = data.ledger;
  const reviewedWithdrawal=input.type==="withdraw" && typeof input.reviewedWithdrawal==="string";
  if (reviewedWithdrawal && Number.isInteger(input.rev) && input.rev<=l.rev) {
    const shift=data.shifts.find(s=>s.id===input.id);
    if (!shift || shift.rev!==input.shiftRev || withdrawalImpact(data,shift).review!==input.reviewedWithdrawal)
      throw Object.assign(Error("The shift or its impact changed. Review the updated cover and pay before deleting."),{code:"STALE"});
  } else if (input.rev !== l.rev)
    throw Object.assign(
      Error(
        "Another manager saved a change. Refresh and review before saving.",
      ),
      { code: "STALE" },
    );
  const integer = (x, max) => Number.isInteger(x) && x >= 0 && x <= max;
  const reason = String(input.reason || "")
    .trim()
    .slice(0, 500);
  if (input.type==="agencyProfile" || input.type==="agencyWorkerProfile") {
    manageAgencyProfile(l,input);
    l.rev++;
    return;
  }
  if (input.type==="agencyBooking") {
    saveAgencyBooking(data,input);
    l.rev++;
    return;
  }
  if (input.type==="deleteAgencyBooking") {
    const bookings=l.agencyBookings ?? [];
    const booking=bookings.find(b=>b.id===input.id);
    if (!booking) throw Error("This agency booking no longer exists.");
    requireOpenPeriod(agencyBookingLock(l,booking));
    l.agencyDirectory=readAgencyDirectory(l);
    l.agencyBookings=bookings.filter(b=>b.id!==booking.id);
    l.rev++;
    return;
  }
  if(input.type==="copyWeek"){
    if(!validWeek(input.week)||!validWeek(input.to)||input.week===input.to)throw Error("Select a different destination week.");
    requireOpenDates(l,input.to*7,input.to*7+6);
    const allocated=copySourceShifts(data,input.week);
    if (!allocated.length) throw Error("No allocated shifts in the source week.");
    const source=allocated.filter(s=>!shiftRetiredOn(l,s.kind,s.day+(input.to-input.week)*7));
    if (!source.length) throw Error("All shifts use types retired by their destination date.");
    const next={...data,shifts:data.shifts.slice(),ledger:structuredClone(l)};
    for(const original of source){
      const shift={...original,id:crypto.randomUUID(),day:original.day+(input.to-input.week)*7,credit:shiftCredit(original.parts),rev:1,reason:""};
      validate(next,shift);checkPickup(next,shift);
      saveMetadata(next,shift,null,{},actor);
      next.shifts.push(shift);
    }
    Object.assign(l,next.ledger);data.shifts=next.shifts;l.rev++;return;
  }
  if (input.type === "exceptionalPay") {
    const source=workedEntries(data).get(input.id);
    const entry=source?.person===input.person && source.day===input.day ? source : null;
    const existing=payCreditFor(l,input);
    if ((!entry && !existing) || !integer(input.extraPaid,1440) || input.extraPaid%15 || !reason)
      throw Error("Choose a current pay entry, enter quarter hours and give a reason for the correction.");
    const shift=entry && data.shifts.find(s=>s.id===entry.id);
    requireOpenPeriod(attendanceLock(data,input.day,shift,{current:entry}));
    const credit={id:input.id,person:input.person,day:input.day,extraPaid:input.extraPaid,extraReason:reason,actor,stamp};
    if (existing) Object.assign(existing,credit);
    else (l.payCredits ??= []).push(credit);
    l.rev++;
    return;
  }
  if (input.type === "shiftNote") {
    const shift = data.shifts.find(s => s.id === input.id);
    if (!shift) throw Error("This shift is no longer on the rota.");
    requireOpenPeriod(shiftLockedPeriod(data,shift));
    setShiftNote(l,shift.id,input.shiftNote);
    shift.rev++;
    l.rev++;
    return;
  }
  if (input.type === "withdrawAgreementOverride") {
    const {approval,shift,removal} = overrideWithdrawalImpact(data,input.id);
    if ((input.reviewedWithdrawal ?? null) !== (removal?.review ?? null))
      throw Object.assign(Error("Review the current shift and the impact of withdrawing its override."),{code:"STALE"});
    if (removal) withdrawShift(data,shift,"Flexible working override withdrawn",actor,stamp);
    Object.assign(approval, {status:"Withdrawn", endedBy:actor, endedAt:stamp});
    l.rev++;
    return;
  }
  if (input.type === "unlock") {
    const period = payrollPeriods(l).findLast(p => p.weeks === input.weeks);
    if (!period || period.version !== input.version || reopenedPeriod(l,input.weeks) || !reason)
      throw Error("Select the latest signed version and give a reason to unlock the period.");
    (l.unlocks ??= []).push({start:period.start ?? 0,weeks:period.weeks,version:period.version,actor,stamp,reason});
    // Thaw roster-derived hours only. Real attendance, absence and pay decisions survive.
    const assumed = new Set(period.assumedIds ?? l.actuals.filter(a=>a.assumed && !a.absence && !a.extraPaid).map(a=>a.id));
    l.actuals = l.actuals.filter(a=>!(a.day >= (period.start ?? 0)*7 && a.day < period.weeks*7 && assumed.has(a.id)));
    alignLeaveAttendance(l,data.shifts);
    l.rev++;
    return;
  }
  if (input.type === "correction") throw Error("Unlock the signed payroll period before changing an entry.");
  if (input.type === "withdraw") {
    const shift = data.shifts.find((a) => a.id === input.id);
    requireOpenPeriod(shiftLockedPeriod(data,shift));
    if (!shift || !reason || (input.shiftRev != null && input.shiftRev !== shift.rev))
      throw Error("Reopen the current shift and enter a withdrawal reason.");
    withdrawShift(data,shift,reason,actor,stamp);
    l.rev++;
    return;
  }
  if (input.type === "fridayLong") {
    if (!validDay(input.day) || !integer(input.minutes,1440)) throw Error("Enter an effective date and between 0 and 24 hours.");
    requireOpenEffective(l,input.day,(l.fridayLong || []).map(r=>r.day));
    l.fridayLong = [...(l.fridayLong || []).filter(r=>r.day!==input.day),{day:input.day,minutes:quarter(input.minutes),actor,stamp}];
    l.rev++;
    return;
  }
  if (input.type === "payrollWindow") {
    if (!validWeek(input.start) || ![4,5].includes(input.length) || !validWeek(input.start+input.length))
      throw Error("Choose four or five weeks and a valid starting week.");
    checkPayrollOverlap(l,input.start,input.start+input.length);
    l.payrollWindow = {start:input.start,length:input.length};
    l.rev++; return;
  }
  if ((input.type === "shiftType" || input.type === "deleteShiftType") && isFixedShiftKind(input.id))
    throw Error(input.id + " is a fixed shift type and cannot be edited or deleted.");
  if (input.type === "deleteShiftType") {
    const day = input.day === undefined ? londonDay(stamp) : input.day;
    if (!validDay(day)) throw Error("Choose a valid retirement date.");
    if (!knownShift(l,input.id) || shiftRetiredOn(l,input.id,londonDay(stamp))) throw Error("Choose an active shift type.");
    const previous = l.shiftTypes?.[input.id]?.retiredFrom;
    requireOpenEffective(l, Math.min(previous ?? day, day), previous == null ? [] : [Math.max(previous,day)]);
    const types = l.shiftTypes ??= {};
    types[input.id] = {...types[input.id], retiredFrom:day};
    l.rev++;
    return;
  }
  if (input.type === "shiftType") {
    saveShiftType(l,input,stamp);
    l.rev++;
    return;
  }
  if (input.type === "shiftTimes") {
    const kinds = namedShiftKinds(l);
    const times = {};
    if (!validDay(input.day)) throw Error("Choose an effective date.");
    const current = shiftTemplates(data,input.day);
    for (const kind of kinds) {
      if (shiftRetiredOn(l,kind,input.day)) {
        times[kind] = current[kind].slice(0,2);
        continue;
      }
      // Older clients submit only the four original defaults.
      const pair = !Object.hasOwn(templates,kind) && !Object.hasOwn(input.times ?? {},kind)
        ? current[kind].slice(0,2) : input.times?.[kind];
      if (!Array.isArray(pair) || pair.length !== 2 || pair.some((v) => !integer(v,1439)) || pair[0] === pair[1])
        throw Error("Enter a start and finish for every shift.");
      if (!Object.hasOwn(templates,kind) && (pair[0] !== current[kind][0] || pair[1] !== current[kind][1])) {
        const replacements = (l.shiftTimes ?? []).filter(row => row.times?.[kind]);
        requireOpenEffective(l,input.day,replacements.map(row => row.day));
      }
      times[kind] = pair;
    }
    const orderedBands = shiftBands.filter(id=>!shiftRetiredOn(l,id,input.day));
    if (orderedBands.some((id,i)=>i>0 && times[orderedBands[i-1]][0]>=times[id][0]))
      throw Error(orderedBands.map(id => shiftName(l,id,input.day)).join(", ")+" must start in that order on the rota date.");
    requireOpenEffective(l,input.day,(l.shiftTimes || []).map(r=>r.day));
    l.shiftTimes = [...(l.shiftTimes || []).filter((r) => r.day !== input.day), {day:input.day,times,actor,stamp}];
    l.rev++;
    return;
  }
  if (workforceDecision(data, input, actor, stamp)) {
    l.rev++;
    return;
  }
  if (input.type === "deleteTraining") {
    deleteTraining(data,input);
    l.rev++;
    return;
  }
  if (input.type === "session") {
    const prior = input.id
      ? data.sessions.find((s) => s.id === input.id)
      : null;
    if (input.id && !prior) throw Error("Session no longer exists.");
    if (prior) requireOpenPeriod(trainingBookingLock(data,prior));
    const { day, mode, start, credit } = input;
    const end=trainingFinish(start,input.end);
    const unpaid = 0;
    const context = sessionContext(input, prior);
    if (!validDay(day)) throw Error("Choose a valid training date.");
    requireOpenDates(l,day);
    const people = [...new Set(input.people)],
      title = String(input.title || "").trim();
    if (
      !title ||
      title.length > 100 ||
      !people.length ||
      people.some((id) => !data.people.some((p) => p.id === id))
    )
      throw Error("Enter a title and select attendees.");
    if (!["timed", "direct"].includes(mode))
      throw Error("Check the session type and attendee selection.");
    if (people.some((id) => isArchived(data,id) && !(prior?.day === day && prior.people.includes(id))))
      throw Error("Restore an archived attendee before adding a new training booking.");
    const timed = mode === "timed",
      duration = timed ? end - start - unpaid : credit;
    if (
      !integer(duration, 1440) ||
      duration <= 0 ||
      (timed &&
        (!integer(start, 1439) ||
          !integer(end, 1440) ||
          !integer(unpaid, 1440)))
    )
      throw Error("Enter a valid duration or start and finish time.");
    const sameSchedule=prior && day===prior.day && context===prior.context &&
      (timed ? start===prior.start && end===prior.end : prior.start==null) && duration===prior.credit;
    const changedBookings=sameSchedule ? people.filter(id=>!prior.people.includes(id)) : people;
    if (changedBookings.some(id=>sickPeriodOn(data,id,day)))
      throw Error("An attendee is off sick on "+dateLabel(day)+". Amend the sickness dates in Leave before booking training.");
    if (timed && changedBookings.length) {
      const slot = [day * 1440 + start, day * 1440 + end];
      const activities=learningActivities(data);
      if (changedBookings.some(id=>learningConflict(activities,id,slot,prior?.id)))
        throw Error("An attendee already has booked or recorded training in that interval.");
      if (
        effectiveTrainingContext({context,start})==="separate" &&
          data.shifts.some(
            (a) =>
              changedBookings.includes(a.person) &&
              a.status === "Confirmed" &&
              coverRanges(a,l.actuals.find(r=>r.id===a.id)).some((r) => overlaps(r, slot)),
          )
      )
        throw Error("An attendee is already booked in that interval.");
    }
    if ((context ?? "auto") === "auto" && !timed && changedBookings.some((id) => unknownLearning(data,{day,start:null,context},id)))
      throw Error("Enter start and finish times because an attendee has a shift on this date.");
    if (context!=null && !["auto","on","separate"].includes(context))
      throw Error(
        "Specify whether learning was separate from work or during a shift.",
      );
    if (
      changedBookings.length && context === "on" &&
      (!timed ||
        changedBookings.some(
          (id) =>
            !data.shifts.some(
              (a) =>
                a.person === id &&
                a.status === "Confirmed" &&
                coverRanges(
                  a,
                  l.actuals.find((r) => r.id === a.id),
                ).some(
                  ([lo, hi]) =>
                    lo <= day * 1440 + start && hi >= day * 1440 + end,
                ),
            ),
        ))
    )
      throw Error(
        "On-duty learning needs times inside each attendee’s available shift.",
      );
    const session = {
      context,
      id: prior?.id ?? "TR-" + (l.rev + 1),
      ...(prior && (!sameSchedule || prior.occurrence) ? {occurrence:(prior.occurrence ?? 0)+Number(!sameSchedule)} : {}),
      day,
      title,
      mode,
      individual: false,
      start: timed ? start : null,
      end: timed ? end : null,
      unpaid: timed ? unpaid : 0,
      credit: duration,
      people,
    };
    requireOpenPeriod(trainingBookingLock(data,session));
    if (prior) {
      for (const [key, entry] of Object.entries(l.attendance)) {
        if (!key.startsWith(prior.id + "-")) continue;
        const id=key.slice(prior.id.length+1);
        const wasBooked=prior.people.includes(id), booked=people.includes(id);
        if ((!wasBooked && !booked) || (sameSchedule && wasBooked===booked)) continue;
        const facts=attendanceFacts(prior,entry);
        entry.event ??= structuredClone(attendanceEvent(prior,entry));
        // Carry any spelling correction made before this occurrence was rescheduled.
        if (sameOccurrence(prior,entry,id) && entry.event.title!==prior.title)
          entry.event={...entry.event,title:prior.title};
        entry.day ??= prior.day;
        entry.review = true;
        (entry.history ??= []).push({
          session: structuredClone(prior),
          recordedDay: entry.day,
          attended: entry.attended,
          ...(entry.sickInterval ? {sickInterval:entry.sickInterval} : {}),
          ...(entry.unpaidIntervals ? {unpaidIntervals:entry.unpaidIntervals} : {}),
          ...(facts.recordedOnly ? {} : {attendanceMinutes:facts.minutes}),
          paid: facts.paidMinutes,
          reason: entry.reason,
          actor: entry.actor,
          stamp: entry.stamp,
        });
      }
    }
    l.sessions = (l.sessions || [])
      .filter((s) => s.id !== session.id)
      .concat(session);
    data.sessions = data.sessions
      .filter((s) => s.id !== session.id)
      .concat(session);
  } else if (input.type === "attendance") {
    const s = data.sessions.find((s) => s.id === input.session);
    const previous = l.attendance[input.session + "-" + input.person];
    const {event:selectedEvent,day,attendedInterval,attended,fullAttendance,paidMinutes,sickInterval,unpaidIntervals}=projectTrainingAttendance(s,previous,input);
    if (
      !s ||
      (!s.people.includes(input.person) && !previous) ||
      !integer(attended, Math.max(selectedEvent?.credit,quarter(selectedEvent?.credit)))
    )
      throw Error("Check the attendee and minutes.");
    requireOpenPeriod(trainingLockedPeriods(data,s,input.person,input)[0]);
    if (payrollLocked(l, day))
      throw Error("This handover is locked.");
    if ((attended || sickInterval) && sickPeriodOn(data,input.person,day))
      throw Error("Sick leave already covers this date. Review it in Leave before recording training hours.");
    const worked=attendedInterval ?? (attended && selectedEvent.start!=null ? [selectedEvent.start,selectedEvent.end] : null);
    const activities=learningActivities(data);
    for (const interval of [worked,sickInterval,...(unpaidIntervals ?? [])].filter(Boolean)) {
      const slot=interval.map(t=>day*1440+t);
      if (learningConflict(activities,input.person,slot,s.id) ||
          (interval===worked && effectiveTrainingContext(selectedEvent)==="separate" && data.shifts.some(shift=>shift.person===input.person &&
            shift.status==="Confirmed" && coverRanges(shift,l.actuals.find(a=>a.id===shift.id)).some(r=>overlaps(slot,r)))))
        throw Error("Attendance overlaps another booking or recorded working time. Reconcile the times first.");
    }
    l.attendance[s.id + "-" + input.person] = {
      day,
      event: structuredClone(selectedEvent),
      attendedInterval, fullAttendance,
      ...(sickInterval ? {sickInterval} : {}),
      ...(unpaidIntervals ? {unpaidIntervals} : {}),
      roundedPartial: attendedInterval != null && (input.attendStart != null || previous?.roundedPartial === true),
      review: false,
      history: previous?.history || [],
      attended:quarter(attended),
      paid:paidMinutes,
      ...(sickInterval || (!fullAttendance && !attendedInterval && attended === 0) ? absenceReasonFields(input,previous) : {}),
      reason,
      actor,
      stamp,
    };
  } else if (input.type === "departure") {
    const shift = data.shifts.find(
      (s) => s.id === input.id && s.status === "Confirmed",
    );
    if (
      !shift ||
      !leaveTypes.includes(input.category) ||
      !integer(input.worked, 1440) ||
      !integer(input.leave, 1440) ||
      !reason
    )
      throw Error("Enter the worked hours, leave hours, category and reason.");
    requireOpenPeriod(attendanceLock(data,shift.day,shift));
    const current=l.actuals.find(a=>a.id===shift.id);
    const pair=current?.pairedLeave;
    const editingAnnual=input.annualComponent===true && input.category==="Annual leave" &&
      pair?.annual?.absence?.category==="Annual leave" && !pair.annual.booking && pair.sick?.booking &&
      bookingFor(data,shift.id,"Sick leave")?.id===pair.sick.booking;
    if (bookingFor(data,input.id) && !editingAnnual)
      throw Error("Amend or cancel the linked absence booking first.");
    const old=editingAnnual ? pair.annual : current;
    const original=old && Object.hasOwn(old,"beforeDeparture") ? attendanceBeforeSickness(shift,old) : old ?? null;
    const {span,basis}=sicknessTiming(shift,original,input.finish,shift.parts.at(-1)[1],input.absenceDay,true);
    const pay=absenceOutcome(shift,span,original,true,false,basis);
    if (quarter(input.worked)!==pay.worked || quarter(input.leave)!==pay.leave)
      throw Error("Worked and leave hours must match recorded attendance and the departure time.");
    const record = {
      id: shift.id,
      person: shift.person,
      day: shift.day,
      minutes: pay.worked,
      beforeDeparture:original,
      ...absenceReasonFields(input,old),
      ...(pay.intervals ? {intervals:pay.intervals,reconciledLeave:true,actualDay:original?.actualDay} : {}),
      ...(old?.extraPaid != null ? {extraPaid:old.extraPaid,extraReason:old.extraReason} : {}),
      roundedWorkInterval: pay.intervals?.length>0 && !pay.worked,
      category: "Care worked",
      actor,
      reason,
      stamp,
      absence: {
        cutoff:span[0], span,
        ...(input.absenceDay!=null ? {absenceDay:input.absenceDay} : {}),
        duties:pay.duties,
        category: input.category,
        minutes: quarter(input.leave),
      },
    };
    Object.assign(record, weekendCredit(data,shift,record));
    const effective=editingAnnual ? pairedAttendance(data,shift,pair.sick,record) : record;
    requireOpenPeriod(attendanceLock(data,shift.day,shift,{current,proposed:effective}));
    checkRestoredWork(data,shift,effective,current);
    l.actuals = l.actuals.filter(a=>a.id!==shift.id).concat(effective);
  } else if (input.type === "actual") {
    if (bookingFor(data, input.id))
      throw Error("Amend or cancel the linked absence booking first.");
    const source = data.shifts.find(
      (s) => s.id === input.id && s.status === "Confirmed",
    );
    const previous=l.actuals.find(a=>a.id===input.id);
    if ((!previous && !source) || !["Care worked", ...leaveTypes].includes(input.category) ||
        !integer(input.minutes,1440) || !reason)
      throw Error("Check the hours and give a reason.");
    const day=previous?.day ?? source.day;
    requireOpenPeriod(attendanceLock(data,day,source,{current:previous}));
    if (!source && previous && input.minutes>0 && sickPeriodOn(data,previous.person,day))
      throw Error("Sick leave already covers this date. Amend the sickness in Leave before recording other hours.");
    if (input.leaveComponent===true) {
      if (source || !previous?.absence || previous.pairedLeave || !leaveTypes.includes(input.category))
        throw Error("Open the original leave record to correct these hours.");
      const notes=absenceReasonFields(input,previous);
      delete previous.absenceReason;
      Object.assign(previous,notes,{absence:{...previous.absence,category:input.category,minutes:quarter(input.minutes)},reason,actor,stamp});
      l.rev++;
      return;
    }
    const next=projectActualAttendance(data,source,previous,input);
    delete next.absenceReason;
    if (next.wholeShiftAbsent || (input.category === "Care worked" && next.minutes === 0 && !next.intervals?.length))
      Object.assign(next,absenceReasonFields(input,previous));
    requireOpenPeriod(attendanceLock(data,day,source,{current:previous,proposed:next}));
    if (!integer(input.extraPaid ?? 0,1440) || (input.extraPaid && !String(input.extraReason || "").trim()))
      throw Error("Give a separate reason for exceptional paid credit.");
    if (source && next.category==="Care worked") {
      const worked=coverRanges(source,next);
      if (worked.length) {
        checkTimeOff(data,source,worked,worked[0][0]);
        const clash=conflictingShift(data,source,worked);
        if (clash) throw Error(shiftConflictMessage(data,source,clash));
        if (worked.some(slot=>learningConflict(learningActivities(data),source.person,slot,null,true)))
          throw Error("Actual care overlaps separate training. Reconcile the working times first.");
      }
      checkProtectedCapacity(data,source,next,addedWork(worked,coverRanges(source,previous)));
    } else if (source && next.duties) {
      checkUnrosteredSickness(data,source,next.duties);
      checkProtectedCapacity(data,source,next,next.duties);
    }
    // Older clients submitted pay and attendance together. A current attendance edit leaves pay alone.
    if (input.extraPaid!=null) {
      Object.assign(next,{extraPaid:quarter(input.extraPaid),extraReason:input.extraReason || ""});
      const credit=payCreditFor(l,next);
      if (credit) Object.assign(credit,{extraPaid:next.extraPaid,extraReason:next.extraReason,actor,stamp});
    }
    Object.assign(next,{reason,actor,stamp});
    if (previous) {
      for (const key of Object.keys(previous)) if (!Object.hasOwn(next,key)) delete previous[key];
      Object.assign(previous,next);
    } else l.actuals.push(next);
    // An open plan editor must review the staffing effect against the newly recorded attendance.
    if (source) source.rev++;
  } else if (input.type === "target") {
    if (
      !validDay(input.day) ||
      !targetBands(l,input.day).includes(input.band)
    )
      throw Error("Choose a valid target date and band.");
    const values = input.counts
      ? { counts: input.counts }
      : input.band === "Daily"
        ? { chef: input.chef }
        : {
            support: input.support,
            senior: input.senior,
            ...(input.nurse === undefined ? {} : {nurse:input.nurse}),
          };
    if (
      (input.counts &&
        ((!input.female && !Object.keys(input.counts).length) ||
          Object.keys(input.counts).some(
            (id) =>
              !roleList(data).some(
                (r) =>
                  r.id === id &&
                  (!r.archived ||
                    input.counts[id] === 0 ||
                    input.counts[id] ===
                      targetFor(data, input.day, input.band, id)),
              ),
          ))) ||
      !Object.values(input.counts ?? values).every((n) => integer(n, 100))
    )
      throw Error("Targets must be whole numbers from 0 to 100.");
    if (input.female !== undefined) {
      const f = input.female;
      if (input.band === "Daily" || !f || !integer(f.minimum,100) || !Array.isArray(f.roles) ||
          (f.minimum > 0 && !f.roles.length))
        throw Error("Choose at least one counting role for a positive female shift staffing target and enter a whole number from 0 to 100.");
      const known = roleList(data);
      const previous = femaleTargetFor(data,input.day,input.band);
      if (f.roles.some(id => !known.some(r => r.id === id && (!r.archived || previous.roles.includes(id)))))
        throw Error("Choose existing counting roles.");
      values.female = {minimum:f.minimum, roles:[...new Set(f.roles)].sort()};
    }
    const sameBand = l.targets.filter(row=>row.band===input.band);
    for (const role of roleList(data)) {
      const key = targetKeys[role.id];
      if ((values.counts?.[role.id] ?? values[key]) == null) continue;
      requireOpenEffective(l,input.day,[l.shiftTypes?.[input.band]?.retiredFrom,...sameBand.filter(r=>(r.counts?.[role.id] ?? r[key]) != null).map(r=>r.day)]);
    }
    if (values.female) requireOpenEffective(l,input.day,[l.shiftTypes?.[input.band]?.retiredFrom,...sameBand.filter(r=>r.female).map(r=>r.day)]);
    l.targets.push({
      day: input.day,
      band: input.band,
      ...values,
      actor,
      stamp,
    });
  } else if (input.type === "publish") {
    if (!validWeek(input.week)) throw Error("Unknown week.");
    requireOpenDates(l,input.week*7,input.week*7+6);
    const shifts=weekAssignments(data,input.week);
    const warnings = issueConflicts(data,input.week,input.week*7,shifts);
    if (warnings.some((x) => x.firm))
      throw Error(
        warnings
          .filter((x) => x.firm)
          .map((x) => x.text)
          .join(" · "),
      );
    const dailyMet=[];
    const gaps = activeStaffing(data,input.week,({day,role,band,have,need})=>{
      if (band==="Daily" && have>=need) dailyMet.push({day,role,band,have,need});
    },londonDay(stamp));
    if (gaps.length && !reason)
      throw Error("Enter the manager’s reason for publishing with gaps.");
    l.publications.push({
      version: l.publications.length + 1,
      actor,
      stamp,
      reason,
      gaps:gaps.map(g=>gapShiftDay(g)<input.week*7 || g.band.startsWith("shift-") ? {...g,bandLabel:shiftName(l,g.band,gapShiftDay(g))} : g),
      dailyMet,
      warnings,
      minima: structuredClone(data.minima),
      targets: structuredClone(l.targets),
      ...structuredClone(workingPublication(data,input.week,shifts)),
    });
  } else if (input.type === "close") {
    if (!data.people.length) throw Error("Add staff before signing a payroll handover.");
    const start = input.start ?? l.closed?.weeks ?? 0;
    const end = input.weeks;
    if (!validWeek(start) || !validWeek(end) || ![4,5].includes(end-start) &&
        !(input.start == null && start === 4 && end === 5))
      throw Error("Choose a four- or five-week payroll period.");
    const reopened = reopenedPeriod(l,end);
    const resign = reopened && reopened.start === start && input.resignVersion === reopened.version;
    if (input.resignVersion != null && !resign) throw Error("Reopen the latest unlocked payroll handover before signing again.");
    checkPayrollOverlap(l,start,end,!!resign);
    const inPeriod = (day) => day >= start*7 && day < end*7;
    const outcomes = workedEntries(data);
    for (const shift of data.shifts.filter(s=>s.status==="Confirmed")) {
      const intervals=coverRanges(shift,outcomes.get(shift.id));
      if (intervals.length) checkTimeOff(data,shift,intervals,confirmedDuties(data,shift,outcomes.get(shift.id))[0][0],inPeriod);
      if (!inPeriod(shift.day)) continue;
      const clash=conflictingShift(data,shift,intervals,true,reservedLeaveRanges(shift,outcomes.get(shift.id)));
      if (clash) throw workConflict(data,shift,clash);
    }
    const pending = trainingToReconcile(data,start,end);
    if (pending.length) throw Error((pending[0].reason || "Reconcile attendance for this training booking before sign-off.")+" "+pending[0].person+" · "+dateLabel(pending[0].day)+" · "+pending[0].title+".");
    const refs = payrollIssues(data);
    if (refs.length) throw Error("Check missing or duplicate payroll references for " + refs.join(", "));
    if (data.shifts.some((a) => inPeriod(a.day) && timingUnresolved(a, outcomes.get(a.id))))
      throw Error("Resolve attendance times before sign-off.");
    l.periods = [...payrollPeriods(l)];
    // Freeze the exact sources used for this period, including assumed work,
    // recording which entries should resume following the rota when unlocked.
    const existingIds = new Set(l.actuals.map(a=>a.id));
    const assumedIds = [...outcomes.values()].filter(a=>inPeriod(a.day) && !existingIds.has(a.id) && a.assumed).map(a=>a.id);
    const outside = l.actuals.filter((r) => r.day < start * 7 || r.day >= input.weeks * 7);
    l.actuals = outside.concat([...outcomes.values()].filter((r) =>
      r.day >= start * 7 && r.day < input.weeks * 7));
    l.closed = {
      payRules: handoverRulesVersion,
      weeks: input.weeks,
      actor,
      stamp,
      version: reopened ? reopened.version+1 : 1,
      ...(reopened ? {reopenedFrom:reopened.version} : {}),
      assumedIds,
      start,
      agencyBookings:structuredClone((l.agencyBookings ?? []).filter(b=>b.day>=start*7 && b.day<input.weeks*7)),
      report: periodReport(data, start, input.weeks),
    };
    l.periods.push(structuredClone(l.closed));
  } else throw Error("Unknown change.");
  l.rev++;
}

export function roleOn(data, person, day) {
  const history = data.ledger.roleDates?.[person.id] || [];
  return latestEffective(history, day)?.role ?? history[0]?.role ?? person.role;
}
export function assignedRole(data, a) {
  return (
    data.ledger.shiftRoles?.[a.id] ??
    roleOn(
      data,
      data.people.find((p) => p.id === a.person),
      a.day,
    )
  );
}
export function timingUnresolved(a, r) {
  return (
    !!r &&
    (r.review ||
      (!r.absence && !r.intervals && r.minutes > 0 && quarter(r.minutes) !== quarter(a.credit)))
  );
}
export function copySourceShifts(data,week) {
  return data.shifts.filter(s=>s.status==="Confirmed" && weekOfDay(s.day)===week);
}
export function weeklyDirectory(data,week,activities) {
  return data.people.filter(p=>visibleInWeek(data,p,week,activities)).map(p=>{
    const dayRoles=Array.from({length:7},(_,i)=>roleOn(data,p,week*7+i));
    return {id:p.id,name:p.name,role:dayRoles[0],...(dayRoles.some(r=>r!==dayRoles[0]) ? {dayRoles} : {})};
  });
}
// The working staff planner and an issued week use the same snapshot fields.
export function workingPublication(data,week,shifts=weekAssignments(data,week)) {
  const l=data.ledger;
  const shiftIds=new Set(shifts.map(s=>s.id));
  const attendance=new Map(l.actuals.map(r=>[r.id,r]));
  const dutyDays=dutyDates(shifts.filter(s=>weekOfDay(s.day)===week)
    .flatMap(s=>coverRanges(s,attendance.get(s.id))));
  const allActivities=learningActivities(data);
  const activities=allActivities.filter(s=>weekOfDay(s.day)===week);
  const issuedActivities=plannerSessionCards(data,activities,attendance).map(a=>a.status==="Unavailable"
    ? {id:a.id,status:a.status,day:a.day,people:a.people,start:a.start,end:a.end} : a);
  const agencyDuties = (l.agencyBookings ?? []).filter(b=>agencyOnDuty(b) && weekOfDay(b.day)===week)
    .map(b=>({person:agencyPerson(b),name:b.name || "Name pending",day:b.day,role:b.role,kind:b.kind,time:cardTime(agencyCover(b),b.day)}));
  const visibleKinds = new Set([...shiftBands,"Long day",...shifts.map(s=>s.kind),...agencyDuties.map(b=>b.kind)]);
  const shiftLabels = {}, shiftNameChanges = {};
  const start = week*7;
  for (const kind of visibleKinds) {
    const name = shiftName(l,kind,start);
    if (name !== kind) shiftLabels[kind] = name;
    const changes = l.shiftNameChanges?.[kind]?.filter(c => start < c.day && c.day < start+7);
    if (changes?.length) shiftNameChanges[kind] = changes.map(c=>({...c}));
  }
  return {
    week,
    intervalsVersion: 18,
    ...(Object.keys(shiftLabels).length ? {shiftLabels} : {}),
    ...(Object.keys(shiftNameChanges).length ? {shiftNameChanges} : {}),
    agencyDuties,
    trainingBlocks: floorTraining(data,allActivities).filter(s=>weekOfDay(s.day)===week || dutyDays.has(s.day)),
    absences: publicationRecords(
      l.actuals.filter(
        (a) => shiftIds.has(a.id) || weekOfDay(a.day)===week,
      ),
    ),
    bookings: publicationRecords(
      (l.bookings || []).filter((b) =>
        b.rows.some((r) => weekOfDay(r.day) === week),
      ),
    ),
    roleLabels: roleList(data),
    ...(l.plannerRoleOrder ? {plannerRoleOrder: [...l.plannerRoleOrder]} : {}),
    staff: weeklyDirectory(data,week,activities),
    shiftNotes: Object.fromEntries(shifts.filter(s=>l.shiftNotes?.[s.id]).map(s=>[s.id,l.shiftNotes[s.id]])),
    shiftRoles: Object.fromEntries(shifts.map(s=>[s.id,assignedRole(data,s)])),
    shifts,
    sessions: issuedActivities,
  };
}
export function weekAssignments(data,week,firstDay=week*7) {
  const start=Math.max(week*7,firstDay), end=(week+1)*7;
  if (start>=end) return [];
  const inWeek=day=>day>=start && day<end;
  const window=[start*1440,end*1440];
  const actuals=new Map(data.ledger.actuals.map(a=>[a.id,a]));
  return data.shifts.filter(shift=>{
    const record=actuals.get(shift.id);
    return inWeek(shift.day) || inWeek(actualGridDay(shift,record)) ||
      coverRanges(shift,record).some(interval=>overlaps(interval,window)) ||
      (record?.absence?.span && overlaps(record.absence.span,window)) ||
      datedWholeAbsence(shift,record)?.some(interval=>overlaps(interval,window));
  });
}
export function issueConflicts(d, week, firstDay=week*7, shifts=weekAssignments(d,week,firstDay)) {
  const window=[Math.max(firstDay,week*7)*1440,(week+1)*7*1440];
  return scheduledAgreementConflicts(d, shifts, window);
}
// The agreement editor checks all allocated work; publication checks work reaching the issue.
export function scheduledAgreementConflicts(d, shifts = d.shifts, window) {
  const actuals=new Map(d.ledger.actuals.map(record=>[record.id,record]));
  const working = agreementWorkloads(d, actuals);
  return shifts.flatMap(shift=>{
    const assignment=working.get(shift.id);
    if (!assignment || (window && !assignment.duties.some(interval=>overlaps(interval,window)))) return [];
    const {duties,total}=assignment;
    const day=dayOfMinute(duties[0][0]);
    const label=d.people.find(p=>p.id===shift.person).name+" · "+
      dateLabel(day,{weekday:"short",day:"numeric",month:"short"})+" · "+shiftName(d.ledger,shift.kind,shift.day)+" "+
      duties.map(pair=>pair.map(clock).join("–")).join(" / ");
    return agreementConflicts(d,shift,duties,total,actuals.get(shift.id)).map(c=>({...c,shift:shift.id,text:label+" · "+c.text}));
  });
}
function subtractInterval(intervals,lo,hi) {
  return intervals.flatMap(([start,end]) => !overlaps([start,end],[lo,hi]) ? [[start,end]] :
    [[start,Math.min(end,lo)],[Math.max(start,hi),end]].filter(([a,b])=>a<b));
}
export function trainingRelease(intervals, sessions, person) {
  let out = intervals;
  for (const s of sessions.filter(
    (s) => s.start != null && s.people.includes(person),
  )) {
    const lo = s.day * 1440 + s.start,
      hi = s.day * 1440 + s.end;
    out = subtractInterval(out,lo,hi);
  }
  return out;
}
// Subtracting available time from the duty counts overlapping training blocks once.
export function shiftTrainingCover(work,sessions,person) {
  const available=trainingRelease(work,sessions,person);
  const blocked=intervalMinutes(available)===intervalMinutes(work) ? [] :
    available.reduce((parts,[lo,hi])=>subtractInterval(parts,lo,hi),work);
  const sick=sessions.filter(s=>s.status==="Unavailable");
  const training=trainingRelease(blocked,sick,person);
  return {available,blocked:training,unavailable:addedWork(blocked,training)};
}
// Use the resolved roster intervals for display, keeping each civil date explicit.
export function plannerTimeRows(rosterDay, groups) {
  const rows=[];
  for (const {label,spans,description} of groups) {
    for (const [start,end] of spans) {
      for (let lo=start;lo<end;) {
        const day=dayOfMinute(lo), hi=Math.min(end,(day+1)*1440);
        rows.push({lo,hi,day,label,description});
        lo=hi;
      }
    }
  }
  rows.sort((a,b)=>a.lo-b.lo);
  const merged=[];
  for (const row of rows) {
    const prev=merged.at(-1);
    if (prev && row.day===prev.day && row.lo<=prev.hi && row.label===prev.label && row.description===prev.description) {
      prev.hi=Math.max(prev.hi,row.hi);
    } else merged.push(row);
  }
  const dated=merged.some(r=>r.day!==rosterDay);
  return merged.map(({lo,hi,day,label,description},i)=>({
    label,time:clock(lo)+"–"+clock(hi),minutes:hi-lo,...(description ? {description} : {}),
    ...(dated && (!i || merged[i-1].day!==day) ? {date:dateLabel(day,{weekday:"short",day:"numeric",month:"short"})} : {}),
  }));
}

// A block can reserve cover even when no training start or finish was recorded.
export function plannerTrainingGroups(blocked,activities,person,manager=false) {
  if (!blocked.length) return [];
  const slots=activities.filter(s=>s.start!=null && s.status!=="Unavailable" && s.people.includes(person))
    .map(s=>({session:s,span:[s.day*1440+s.start,s.day*1440+s.end]}));
  const groups=[];
  for (const block of blocked) {
    const matches=slots.filter(slot=>overlaps(slot.span,block));
    const cuts=new Set(block);
    for (const {span} of matches) {
      cuts.add(Math.max(span[0],block[0]));
      cuts.add(Math.min(span[1],block[1]));
    }
    const boundaries=[...cuts].sort((a,b)=>a-b);
    for (let i=1;i<boundaries.length;i++) {
      const span=boundaries.slice(i-1,i+1);
      const sessions=matches.filter(slot=>overlaps(slot.span,span)).map(slot=>slot.session);
      let label="Cover held for untimed training";
      if (sessions.length) {
        label="Training";
        if (manager && sessions.every(s=>s.status==="Booked")) label="Training booked";
        if (manager && sessions.every(s=>s.status==="Attended" && s.credit===s.end-s.start)) label="Training attended";
      }
      const description=manager ? [...new Set(sessions.map(s=>s.title).filter(Boolean))].join(", ") : "";
      groups.push({label,description,spans:[span]});
    }
  }
  return groups;
}

export function dayAssignments(d, day) {
  const lo = day * 1440,
    hi = lo + 1440,
    records = new Map(d.ledger.actuals.map((r) => [r.id, r]));
  const training = floorTraining(d);
  return d.shifts.flatMap((a) => {
    const r=records.get(a.id);
    const onDate=interval=>overlaps(interval,[lo,hi]);
    const plan=ranges(a).filter(onDate);
    const work=a.status==="Confirmed" ? clipIntervals(coverRanges(a,r), [lo,hi]) : [];
    const absence=clipIntervals(absentRanges(a,r),[lo,hi]);
    if (!plan.length && !work.length && !absence.length) return [];
    const carryIn=confirmedDuties(d,a,r).some(([s,e])=>s<lo && lo<e);
    const exclusion=floorCoverExclusion(d,a,r);
    const recordedWork = !!r?.intervals?.length && !r.pending && !r.assumed && !r.review;
    const {available,unavailable}=shiftTrainingCover(work,training,a.person);
    return [{shift:a,plan,work:addedWork(work,unavailable),recordedWork,
      absence:absence.concat(unavailable),carryIn,exclusion,available:exclusion ? [] : available}];
  });
}
export function payrollPeriods(l) {
  const versions = l.periods || [];
  const last = l.closed;
  if (!last || versions.some(p=>p.weeks === last.weeks && (p.start ?? 0) === (last.start ?? 0) &&
      p.version === last.version)) return versions;
  return [...versions,last];
}
export function payrollOverlap(ledger,start,end,resigning=false) {
  const overlapsWeeks = period => (period.start ?? 0) < end && start < period.weeks;
  return ledger.reservedLocks?.find(overlapsWeeks) || payrollPeriods(ledger).findLast(p => overlapsWeeks(p) &&
    !(resigning && (p.start ?? 0) === start && p.weeks === end && reopenedPeriod(ledger,end)));
}
export function payrollOverlapError(start,end) {
  const message="This payroll period overlaps a signed handover (" +
    dateLabel(start*7) + " – " + dateLabel(end*7-1) + "). Choose dates outside that period.";
  return Object.assign(Error(message),{
    conflictScope:{scope:{protectedPayrollPeriod:{first:start*7,last:end*7-1}}},
    conflictExplanation:"Overlaps a signed handover",
  });
}
function checkPayrollOverlap(ledger,start,end,resigning=false) {
  const p = payrollOverlap(ledger,start,end,resigning);
  if (p) throw payrollOverlapError(p.start ?? 0,p.weeks);
}
export function nextPayrollStart(ledger,start,length) {
  // A period ending on this Monday does not occupy the coming week.
  for (const p of [...payrollPeriods(ledger), ...(ledger.reservedLocks ?? [])].sort((a,b)=>(a.start ?? 0)-(b.start ?? 0))) {
    if ((p.start ?? 0) < start+length && start < p.weeks) start = p.weeks;
  }
  return start;
}
export function reopenedPeriod(ledger, end) {
  const latest = payrollPeriods(ledger).findLast(p => p.weeks === end);
  return latest && ledger.unlocks?.findLast(u => u.weeks === end && (u.start ?? 0) === (latest.start ?? 0) && u.version === latest.version);
}
export function periodReport(d, start, end, detailPerson) {
  return hoursReport(d,end-start,workedEntries(d),start,false,detailPerson);
}
export function payrollIssues(data) {
  const refs = new Set(),
    errors = [];
  for (const person of data.people) {
    const profile = data.ledger.profiles?.[person.id],
      ref = profile?.payRef;
    if (!ref || refs.has(ref.toUpperCase()))
      errors.push(person.name + " (" + person.id + ")");
    if (ref) refs.add(ref.toUpperCase());
  }
  return errors;
}
export function allocationRole(data,shift,prior) {
  if (prior?.person===shift.person && prior.day===shift.day) return assignedRole(data,prior);
  return roleOn(data,data.people.find(p=>p.id===shift.person),shift.day);
}
function planTimingChanged(a,prior) {
  return prior && (prior.kind!==a.kind || prior.credit!==a.credit ||
    JSON.stringify(prior.parts)!==JSON.stringify(a.parts));
}
function optionalPlannerText(value, label) {
  if (typeof value !== "string" || value.length > 1000)
    throw Error(label + " must be text of up to 1,000 characters.");
  return value.trim();
}
export function absenceReasonFields(input, previous) {
  const value = input.absenceReason === undefined ? previous?.absenceReason :
    optionalPlannerText(input.absenceReason, "Absence reason");
  return value ? {absenceReason:value} : {};
}
function setShiftNote(ledger, id, value) {
  const note = optionalPlannerText(value, "Note");
  if (note) (ledger.shiftNotes ??= {})[id] = note;
  else if (ledger.shiftNotes) delete ledger.shiftNotes[id];
}
// Retained attendance can contain earlier records nested under a booking or departure.
function publicationRecords(records) {
  return JSON.parse(JSON.stringify(records, (key, value) => key === "absenceReason" ? undefined : value));
}
export function saveMetadata(d, a, prior, input, actor) {
  if (input.shiftNote !== undefined) setShiftNote(d.ledger, a.id, input.shiftNote);
  if (prior && d.ledger.agreementOverrides && (prior.person !== a.person || prior.day !== a.day || planTimingChanged(a, prior))) {
    d.ledger.agreementOverrides = d.ledger.agreementOverrides.map(o =>
      o.shift === a.id && o.status === "Approved" ? {...o,status:"Superseded"} : o);
  }
  if (input.agreementOverride) {
    const conflicts = agreementConflicts(d, a, undefined, undefined, undefined, true).filter(c => c.firm);
    (d.ledger.agreementOverrides ??= []).push({id:input.operation ?? crypto.randomUUID(), shift:a.id, person:a.person,
      day:a.day, status:"Approved", actor, stamp:new Date().toISOString(), reason:input.agreementOverride.reason.trim(),
      summary:conflicts.map(c => c.text).join(". "), keys:conflicts.flatMap(c => c.keys)});
  }
  (d.ledger.shiftRoles ??= {})[a.id]=allocationRole(d,a,prior);
  if (planTimingChanged(a,prior)) {
    const actual = d.ledger.actuals.find((x) => x.id === a.id);
    if (actual) actual.review = true;
  }
  if (input.operation)
    (d.ledger.operations ??= {})[input.operation] = {
      actor,
      id: a.id,
      rev: a.rev,
      signature: operationSignature(input),
    };
}
export function unknownLearning(data, event, id) {
  return (
    event.start == null &&
    effectiveTrainingContext(event) === "auto" &&
    data.shifts.some(
      (a) => a.person === id && a.status === "Confirmed" &&
        coverRanges(a,data.ledger.actuals?.find(record=>record.id===a.id)).some(r=>overlaps(r,[event.day*1440,(event.day+1)*1440])),
    )
  );
}
// Operational views and publication share the same per-person activity.
function sameCourseTiming(a,b) {
  return a.day===b.day && a.start===b.start && a.end===b.end && a.credit===b.credit && a.context===b.context;
}
function sameOccurrence(session,record,person) {
  const event=attendanceEvent(session,record);
  if (!sameCourseTiming(session,event) || (session.occurrence ?? 0)!==(event.occurrence ?? 0)) return false;
  // Legacy snapshots have no occurrence number. A detached attendee's history
  // can still distinguish a later course that returned to the old time slot.
  return session.occurrence!=null || session.people.includes(person) ||
    !record?.history?.some(h=>h.session && !sameCourseTiming(h.session,event));
}
export function attendanceTitle(session,record,person) {
  const event=attendanceEvent(session,record);
  return sameOccurrence(session,record,person) && (record?.day ?? event.day)===session.day ?
    session.title : event.title ?? session.title;
}
export function learningActivities(data) {
  const activities=[];
  for (const session of data.sessions) {
    for (const person of data.people) {
      const entry=data.ledger.attendance[session.id+"-"+person.id];
      const add=(event,interval,credit,status,unpaid=false)=>{
        activities.push({id:session.id, day:event.day, title:event.title, context:effectiveTrainingContext(event),
          start:interval?.[0] ?? event.start, end:interval?.[1] ?? event.end,
          credit, people:[person.id], status,...(unpaid ? {unpaid:true} : {})});
      };
      if (pendingTraining(session, person.id, entry)) add(session,null,session.credit,"Booked");
      if (entry?.sickInterval || entry?.unpaidIntervals?.length) {
        const {event}=attendanceFacts(session,entry);
        const occurrence={...event,title:attendanceTitle(session,entry,person.id)};
        for (const interval of entry.unpaidIntervals ?? []) add(occurrence,interval,0,"Unavailable",true);
        if (entry.sickInterval) add(occurrence,entry.sickInterval,0,"Unavailable");
      }
      if (!hasAttended(entry)) continue;
      const {event,interval,minutes}=attendanceFacts(session,entry);
      add({...event,title:attendanceTitle(session,entry,person.id)},interval,minutes,"Attended");
    }
  }
  return activities;
}
export function floorTraining(data,activities=learningActivities(data)) {
  return activities.flatMap(activity=>{
    if (activity.start != null) {
      // Frozen cover blocks must distinguish a timed midnight-to-midnight course
      // from the full-day reservation made for an untimed course below.
      return [activity.start===0 && activity.end===1440 ? {...activity,timed:true} : activity];
    }
    if (unknownLearning(data,activity,activity.people[0])) return [{...activity,start:0,end:1440}];
    return [];
  });
}
function learningInterval(activity) {
  return activity.start == null ? null : [activity.day*1440+activity.start,activity.day*1440+activity.end];
}
function learningConflict(activities,person,interval,except,separateOnly=false) {
  return activities.some(activity=>{
    const slot=learningInterval(activity);
    return slot && activity.people.includes(person) && activity.id !== except &&
      (!separateOnly || (activity.status!=="Unavailable" && effectiveTrainingContext(activity)==="separate")) && overlaps(slot,interval);
  });
}
export function conflictingAttendance(data,{start=-Infinity,end=Infinity,session,personId,day}={}) {
  const conflicts=[];
  const inPeriod=day=>day>=start*7 && day<end*7;
  const actuals=new Map(data.ledger.actuals.map(r=>[r.id,r]));
  const allActivities=learningActivities(data);
  const activities=allActivities.filter(a=>a.status==="Attended");
  const sickActivities=allActivities.filter(a=>a.status==="Unavailable");
  for (const a of activities) {
    const slot=learningInterval(a), person=a.people[0];
    if ((session && a.id!==session) || (personId && person!==personId) || (day!=null && a.day!==day)) continue;
    const entry={session:a.id,day:a.day,title:a.title,personId:person,person:data.people.find(p=>p.id===person).name};
    const dayRange=[a.day*1440,(a.day+1)*1440];
    const reservations=[];
    function reserve(category,interval,reference,originDay) {
      if (overlaps(interval,slot ?? dayRange))
        reservations.push({category,interval,reference,originDay,inScope:inPeriod(a.day) || inPeriod(originDay)});
    }
    const weekly=weeklyTimeOff(data,person,a.day);
    if (weekly) reserve(weekly.category,dayRange,weekly.id,a.day);
    for (const record of standaloneTimeOff(data,person))
      reserve(record.absence?.category ?? record.category,timeOffRange(record),record.booking ?? record.id,record.day);
    const separateCare=[], careDays=new Set();
    let careOverlap=false;
    for (const shift of data.shifts) {
      if (shift.person!==person || shift.status!=="Confirmed") continue;
      const record=actuals.get(shift.id);
      const work=coverRanges(shift,record);
      if (slot && (inPeriod(a.day) || inPeriod(shift.day)) && work.some(r=>overlaps(r,slot))) careOverlap=true;
      if (!slot && a.context==="separate") {
        for (const interval of work.filter(r=>overlaps(r,dayRange))) {
          separateCare.push(interval);
          careDays.add(shift.day);
          if (inPeriod(shift.day)) careOverlap=true;
        }
      }
      for (const reserved of reservedLeaveRanges(shift,record))
        reserve(record.absence?.category ?? record.category,reserved,shift.id,shift.day);
    }
    for (const other of sickActivities) {
      if (other.people[0]===person) reserve(other.unpaid ? "unpaid absence" : "Sick leave",learningInterval(other),other.id,other.day);
    }
    const scoped=reservations.filter(r=>r.inScope);
    const label=r=>r.category==="Sick leave" ? "sickness" : r.category;
    if (slot) {
      const messages=new Set(scoped.map(r=>label(r)+" "+clock(Math.max(r.interval[0],slot[0]))+"–"+clock(Math.min(r.interval[1],slot[1]))));
      for (const message of messages) conflicts.push({...entry,reason:"Attended training overlaps "+message+
        ". Review the absence or training attendance before signing payroll."});
    } else if (inPeriod(a.day) || scoped.length || careOverlap) {
      // Untimed courses share the minutes left after reservations and factual timed attendance.
      let free=[dayRange], attended=0, separateAttended=0;
      for (const {interval} of reservations) free=subtractInterval(free,...interval);
      for (const other of activities) {
        if (other.day!==a.day || other.people[0]!==person) continue;
        const interval=learningInterval(other);
        if (interval) free=subtractInterval(free,...interval);
        else {
          attended+=other.credit;
          if (other.context==="separate") separateAttended+=other.credit;
        }
      }
      const available=intervalMinutes(free);
      if (separateCare.length) {
        for (const interval of separateCare) free=subtractInterval(free,...interval);
        const outsideCare=intervalMinutes(free);
        if (separateAttended>outsideCare) {
          conflicts.push({...entry,availableOutsideCare:outsideCare,shortfallMinutes:separateAttended-outsideCare,dutyDays:[...new Set([...careDays,...reservations.map(r=>r.originDay)])],reason:"Separate training: "+separateAttended+" minutes attended, "+
            outsideCare+" minutes available outside confirmed care and other reservations. Enter the actual attended times or correct the attendance before signing payroll."});
          continue;
        }
      }
      if (attended>available) {
        const leave=[...new Set(reservations.map(r=>label(r)+" ("+r.reference+")"))].join(" and ");
        conflicts.push({...entry,shortfallMinutes:attended-available,dutyDays:[...new Set(reservations.map(r=>r.originDay))],reason:"Direct-hours training: "+attended+" minutes attended, "+available+" minutes available"+
          (leave ? " on the reserved date after "+leave : " on this date")+". Reconcile attendance before signing payroll."});
      }
    }
    if (slot && (inPeriod(a.day) || careOverlap) && (learningConflict(activities,person,slot,a.id) || (a.context==="separate" && careOverlap)))
      conflicts.push({...entry,reason:"Reconcile overlapping attendance before signing payroll."});
  }
  return conflicts;
}
export function decisionReceipt(data,input) {
  const receipt={rev:data.ledger.rev,type:input.type};
  if (input.type==="withdrawAgreementOverride") receipt.shiftRemoved=typeof input.reviewedWithdrawal==="string";
  if (input.type==="close") {
    const {start,weeks,version}=data.ledger.closed;
    Object.assign(receipt,{start,weeks,version});
  }
  if (input.type==="publish") receipt.version=data.ledger.publications.at(-1).version;
  if (input.type==="session") receipt.session=input.id ?? data.ledger.sessions.at(-1).id;
  return receipt;
}
function operationSignature(x) {
  return JSON.stringify([
    x.person,
    x.day,
    x.kind,
    x.parts,
    x.credit,
    x.status,
    "Floor", // Retain replay compatibility with existing request signatures.
    x.reason,
    false,
    ...(x.coverTeam ? [x.coverTeam] : []),
    ...(x.secondDayOffset != null ? [{secondDayOffset:x.secondDayOffset}] : []),
    ...(x.id ? [x.id,x.rev,!!x.pickup] : []),
    ...(x.agreementOverride ? ["agreementOverride",x.agreementOverride.rev,x.agreementOverride.reason] : []),
    ...(x.shiftNote !== undefined ? [{shiftNote:x.shiftNote}] : []),
  ]);
}
export function existingOperation(ledger, input, actor) {
  if (!input.operation) return null;
  if (!/^[a-zA-Z0-9-]{12,80}$/.test(input.operation))
    throw Error("Invalid booking request identifier.");
  const saved = ledger.operations?.[input.operation];
  if (!saved) return null;
  if (
    saved.actor !== actor ||
    (saved.signature && saved.signature !== operationSignature(input))
  )
    throw Error(
      "A different booking has already used this request. Reload the rota to review it.",
    );
  return { id: saved.id, ...(saved.rev != null ? {rev:saved.rev} : {}) };
}
