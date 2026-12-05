import {resolvedRoleIcon, roleIconLabels} from "./role-icons.js";
import {contactPhone} from "./agency-directory.js";
import {latestEffective, londonDay, dayOfMinute, lastDutyDay, dutyDates, weekOfDay, dayOfWeek, minuteOfDay} from "./rota-time.js";
import {
  roles, shiftBands, namedShiftKinds,
  templates, shiftKinds, shiftName,
  ranges, departureRanges, absenceDuties, absentRanges, addedWork,
  overlaps, clipIntervals, learningActivities, trainingRelease, checkRestoredWork, checkWeeklyTimeOff, confirmedDuties, coverRanges, timingUnresolved,
  clock, dateLabel, dutyTime, attendanceFacts,
  hours, quarter, intervalMinutes, clockMinutes, absenceReasonFields,
  weekendCredit, checkReservedCapacity,
  leaveTypes, roleOn, validDay, validWeek, requireOpenDates, requireOpenPeriod, requireOpenEffective, attendanceLock,
} from "./core.js";

export function isArchived(d, id) {
  return !!d.ledger.archivedStaff?.[id];
}
export function visibleInWeek(d, person, week, activities) {
  const archive = d.ledger.archivedStaff?.[person.id];
  if (!archive || week * 7 <= archive.day) return true;
  const inWeek = (day) => weekOfDay(day) === week;
  return d.shifts.some((s) => s.person === person.id && (inWeek(s.day) ||
    ranges(s).some(([start,end]) => start < (week+1)*10080 && end > week*10080))) ||
    d.sessions.some((s) => s.people.includes(person.id) && inWeek(s.day)) ||
    (activities ?? learningActivities(d)).some(s=>inWeek(s.day) && s.people.includes(person.id)) ||
    d.ledger.actuals.some((a) => a.person === person.id && (inWeek(a.day) ||
      [...(a.intervals || []),...(absenceDuties(null,a) || [])].some(interval=>overlaps(interval,[week*10080,(week+1)*10080])))) ||
    (d.ledger.bookings || []).some((b) => b.person === person.id && b.rows.some((r) => inWeek(r.day)));
}
export function roleTitle(name, id) {
  if (id === "Senior support" && name.toLowerCase() === "senior support") return "Senior Support Worker";
  // Preserve abbreviations such as RN and NHS, including within hyphenated names.
  return name.replace(/(^|[^\p{L}\p{N}’'])\p{Ll}/gu, word => word.toLocaleUpperCase("en-GB"));
}
export function roleList(d) {
  return (
    d.ledger.roleList || roles.map((id) => ({ id, name: id, archived: false }))
  ).map(r=>({...r,name:roleTitle(r.name, r.id),icon:resolvedRoleIcon(r.id,r.icon)})).sort((a,b) => a.name.localeCompare(b.name,"en-GB",{sensitivity:"base"}));
}
// Callers supply the alphabetical list so new roles follow the saved groups.
export function orderedPlannerRoles(labels, order) {
  if (!order?.length) return labels;
  const rank = new Map(order.map((id, index) => [id, index]));
  return [...labels].sort((a, b) => (rank.get(a.id) ?? order.length) - (rank.get(b.id) ?? order.length));
}
export function savedOverviewRoles(ledger) {
  if (ledger.overviewRolesByBand) return ledger.overviewRolesByBand;
  // The original shared selection applied only to the three timed shifts.
  return ledger.overviewRoles ? Object.fromEntries(shiftBands.map(band => [band, ledger.overviewRoles])) : {};
}
export function roleName(d, id) {
  return roleList(d).find((r) => r.id === id)?.name || id;
}
export function contractTerms(d, id, week) {
  const changes = d.ledger.contractChanges ?? [];
  const override = changes.findLast(c => c.person === id && c.once && c.week === week);
  const pattern = latestEffective(changes, week, "week", c => c.person === id && !c.once);
  const values=pattern?.pattern ?? [d.ledger.contracts[id] ?? 0];
  const offset = pattern ? (week - pattern.week) % values.length : 0;
  const usualMinutes = quarter(values[offset]);
  return {values, offset, override, usualMinutes, minutes:quarter(override?.pattern?.[0] ?? values[offset])};
}
export function contractAt(d, id, week) {
  return contractTerms(d, id, week).minutes;
}
export function contractPatternAt(d, id, week) {
  const {values,offset}=contractTerms(d,id,week);
  return values.slice(offset).concat(values.slice(0,offset)).map(quarter);
}
// Project a contract edit without mutating the ledger. Preview and save use the same rules.
export function updatedContractChanges(data, input, actor, stamp) {
  const {person, week, once = false, pattern, removeOverride = false} = input;
  if (!data.people.some(p => p.id === person) || !validWeek(week))
    throw Error("Choose a staff member and a valid contract week.");
  if (typeof once !== "boolean" || typeof removeOverride !== "boolean" || (removeOverride && !once))
    throw Error("Choose a valid contract change.");
  if (!removeOverride) {
    if (!Array.isArray(pattern) || !pattern.length || (once && pattern.length !== 1))
      throw Error(once ? "Enter a single number of hours for this week." : "Enter the hours for each week in the pattern.");
    if (pattern.some(n => !inRange(n, 10080))) throw Error("Weekly hours must be between 0 and 168.");
  }
  const ledger = data.ledger;
  const changes = ledger.contractChanges ?? [];
  if (once) requireOpenDates(ledger, week * 7, week * 7 + 6);
  else requireOpenEffective(ledger, week * 7, changes.filter(c => c.person === person && !c.once).map(c => c.week * 7));

  const retained = changes.filter(c => c.person !== person || c.week !== week || !!c.once !== once);
  if (removeOverride) {
    if (retained.length === changes.length) throw Error("This week already follows the usual contract.");
    return retained;
  }
  return retained.concat({person, week, once, pattern:pattern.map(quarter), actor, stamp});
}
function inRange(n, max) {
  return Number.isInteger(n) && n >= 0 && n <= max;
}
function openDay(d, day) {
  if (!validDay(day)) throw Error("Choose a valid rota date.");
  requireOpenDates(d.ledger,day);
}
// One assignment can contain several worked intervals but earns one rounded
// working duration and counts once, in the week of its first working start.
export function addWorkingAssignment(total,duties, daily) {
  if (!duties.length) return;
  const minutes = quarter(intervalMinutes(duties));
  total.minutes += minutes;
  if (daily) { daily.minutes += minutes; daily.shifts++; }
  total.shifts++;
  total.days.add(dayOfMinute(duties[0][0]));
}
function agreementAbsenceBlocks(data) {
  if (!Object.values(data.ledger.attendance ?? {}).some(entry=>entry.sickInterval || entry.unpaidIntervals?.length)) return [];
  return learningActivities(data).filter(activity=>activity.status==="Unavailable");
}
// Keep each duty with its confirmed starting week for both allocation and publication.
export function agreementWorkloads(data, records, proposal) {
  const weeks = new Map();
  const assignments = new Map();
  const calendars = new Map();
  function include(shift, duties) {
    if (!duties.length) return;
    const day = dayOfMinute(duties[0][0]);
    const week = weekOfDay(day);
    if (!calendars.has(shift.person)) calendars.set(shift.person, new Map());
    const calendar = calendars.get(shift.person);
    const key = shift.person + "/" + week;
    const total = weeks.get(key) ?? {minutes:0, shifts:0, days:new Set(), calendar};
    if (shift.status !== "Requested") {
      if (!calendar.has(day)) calendar.set(day, {minutes:0, shifts:0, assignments:[]});
      const daily = calendar.get(day);
      addWorkingAssignment(total, duties, daily);
      daily.assignments.push({shift, duties});
    }
    weeks.set(key, total);
    assignments.set(shift.id, {duties, total});
  }
  const absences=agreementAbsenceBlocks(data);
  for (const shift of data.shifts) {
    if (shift.status !== "Confirmed") continue;
    if (proposal && (shift.person !== proposal.shift.person || shift.id === proposal.shift.id)) continue;
    include(shift, trainingRelease(coverRanges(shift,records.get(shift.id)),absences,shift.person));
  }
  if (proposal) include(proposal.shift, proposal.duties);
  // An uninterrupted run can cross any number of payroll or calendar weeks.
  for (const calendar of calendars.values()) {
    for (const start of calendar.keys()) {
      if (calendar.has(start - 1)) continue;
      const run = {start, end:start};
      let count = 0;
      for (let day = start; calendar.has(day); day++) {
        const work = calendar.get(day);
        count += work.shifts;
        work.consecutive = count;
        work.run = run;
        run.end = day;
      }
    }
  }
  return assignments;
}
function timeRestriction(agreement, from, to, dutyDay) {
  const {start, end} = agreement;
  const midnight = dutyDay * 1440;
  const begins = from - midnight;
  const finishes = to - midnight;
  if (start != null && end != null) {
    // An overnight window can begin either this evening or the preceding evening.
    const last = end + (end <= start ? 1440 : 0);
    if (![0, -1440].some(offset => begins >= start + offset && finishes <= last + offset))
      return "agreed working window is " + clock(start) + "–" + clock(end);
  } else if (start != null && begins < start) {
    return "earliest start is " + clock(start);
  } else if (end != null && (end === 0 ? finishes > 1440 : finishes % 1440 > end)) {
    return "latest finish is " + clock(end);
  }
}

// Keep a return from absence under its duty's agreement. Weekly hours above
// still sum only the minutes worked. Unmatched historical work keeps its own dates.
function agreementDutyRanges(data,shift,record,work) {
  const duties=confirmedDuties(data,shift,record);
  const groups=new Map();
  for (const [start,end] of work) {
    const owner=duties.find(([lo,hi])=>lo<=start && end<=hi)?.[0] ?? start;
    const existing=groups.get(owner);
    if (existing) existing[1]=Math.max(existing[1],end);
    else groups.set(owner,[start,end,dayOfMinute(owner)]);
  }
  return [...groups.values()];
}
function agreementAppliesOn(a, day) {
  return day >= a.from && day <= a.to && (!a.selectedDaysOnly || a.days.includes(dayOfWeek(day)));
}

function weeklyAgreementTotal(a, total, day) {
  if (!a.selectedDaysOnly)
    return [...total.days].some(d => agreementAppliesOn(a, d)) ? total : null;
  if (!agreementAppliesOn(a, day)) return null;
  let minutes = 0, shifts = 0;
  for (const d of total.days) {
    if (!agreementAppliesOn(a, d)) continue;
    const work = total.calendar.get(d);
    minutes += work.minutes;
    shifts += work.shifts;
  }
  return {minutes, shifts};
}

function consecutiveConflict(a, calendar, day) {
  if (a.maxConsecutive == null) return;
  const work = calendar.get(day);
  if (!work) return;
  // Adding an earlier assignment can push a later governed shift over its limit.
  // Only the latest applicable date needs checking: counts grow throughout the run.
  const end = Math.min(work.run.end, a.to);
  for (let d = end; d >= Math.max(day, a.from, end - 6); d--) {
    if (!agreementAppliesOn(a, d)) continue;
    const count = calendar.get(d).consecutive;
    if (count > a.maxConsecutive)
      return {day:d, text:count + " consecutive shifts by " + dateLabel(d, {weekday:"short", day:"numeric", month:"short"}) +
        " (maximum " + a.maxConsecutive + ")"};
    return;
  }
}
// Stable across reloads and independent of insertion order. A copied shift has its own ID.
function agreementDutyKey(shift, duties) {
  return JSON.stringify([shift.id, shift.day, shift.kind, shift.parts, duties]);
}
function agreementRosterKey(totals, first, last, applies) {
  const members = [];
  for (let day = first; day <= last; day++) {
    const work = totals.calendar.get(day);
    if (!work || (applies && !applies(day))) continue;
    for (const {shift, duties} of work.assignments) members.push(agreementDutyKey(shift, duties));
  }
  return members.sort();
}
export function agreementAllowsAllKinds(a) {
  return a.allKinds ?? Object.keys(templates).every(id => a.kinds.includes(id));
}
export function agreementConflicts(d, shift, duties, workingWeek, record, includeKeys = false) {
  const agreements=(d.ledger.agreements || []).filter(a=>a.person===shift.person);
  if (!agreements.length) return [];
  if (!duties) {
    const saved=d.shifts.find(s=>s.id===shift.id);
    const sameDuty=saved && saved.person===shift.person && saved.day===shift.day &&
      saved.status===shift.status && saved.kind===shift.kind && JSON.stringify(saved.parts)===JSON.stringify(shift.parts);
    if (sameDuty) record=d.ledger.actuals.find(a=>a.id===shift.id);
    duties=trainingRelease(coverRanges(shift,record),agreementAbsenceBlocks(d),shift.person);
  }
  if (!duties.length) return [];
  const day = dayOfMinute(duties[0][0]);
  const totals = workingWeek ?? agreementWorkloads(d, new Map(d.ledger.actuals.map(r => [r.id,r])), {shift,duties}).get(shift.id).total;
  const brokenDuty=record?.absence || intervalMinutes(duties)<intervalMinutes(coverRanges(shift,record));
  const checks = brokenDuty ? agreementDutyRanges(d,shift,record,duties) : duties;
  const firstDutyDay=checks[0][2] ?? day;
  const overnight = duties.at(-1)[1] >= (firstDutyDay + 1) * 1440;
  const result = [];
  for (const a of agreements) {
    const reasons = [], approved = [], keys = [];
    const approvals = a.firm ? (d.ledger.agreementOverrides ?? []).filter(o => o.person === shift.person && o.status === "Approved") : [];
    function add(messages, scope, context) {
      if (!messages.length) return;
      if (a.firm && (includeKeys || approvals.length)) {
        const key = JSON.stringify([a.id, a.version ?? 0, scope, context()]);
        if (approvals.some(o => o.keys.includes(key))) {
          approved.push(...messages);
          return;
        }
        if (includeKeys) keys.push(key);
      }
      reasons.push(...messages);
    }
    const dutyReasons = [], dutyMessages = [];
    for (const [from, to, startsOn] of checks) {
      const dutyDay = startsOn ?? dayOfMinute(from);
      if (!agreementAppliesOn(a, dutyDay)) continue;
      const restrictions = [];
      if (!a.selectedDaysOnly && !a.days.includes(dayOfWeek(dutyDay)))
        restrictions.push(dateLabel(dutyDay,{weekday:"long"}) + " is outside the agreed days");
      const checkedKind = overnight && !a.kinds.includes("Night") ? "Night" : shift.kind;
      const restrictedKind = !agreementAllowsAllKinds(a) && !a.kinds.includes(checkedKind);
      const kindMessage = kind => kind+" shifts are outside the agreement";
      if (restrictedKind) restrictions.push(kindMessage(checkedKind));
      const timing = timeRestriction(a,from,to,dutyDay);
      if (timing) restrictions.push(timing);
      if (restrictions.length) {
        const label = dateLabel(dayOfMinute(from),{weekday:"short",day:"numeric",month:"short"});
        const prefix = label + " " + dutyTime([from,to]) + " · ";
        // Stored approvals use the original shift identifier in their restriction text.
        dutyReasons.push(prefix + restrictions.join(". "));
        dutyMessages.push(prefix + restrictions.map(text => restrictedKind && text === kindMessage(checkedKind)
          ? kindMessage(shiftName(d.ledger,checkedKind,shift.day)) : text).join(". "));
      }
    }
    // Weekly limits belong to the first working duty's week, once per assignment.
    // A cap applies to the week when it governs a working assignment in that week,
    // even if the proposed addition starts before its effective date.
    add(dutyMessages, "duty", () => [agreementDutyKey(shift, duties), checks, dutyReasons]);
    const weekReasons = [];
    const weekTotal = weeklyAgreementTotal(a, totals, day);
    if (weekTotal) {
      if (a.limit != null && weekTotal.minutes > a.limit)
        weekReasons.push("weekly limit is " + hours(a.limit) + " hours");
      if (a.maxShifts != null && weekTotal.shifts > a.maxShifts)
        weekReasons.push("weekly limit is " + a.maxShifts + " shifts");
    }
    add(weekReasons, "week", () => {
      const first = weekOfDay(day) * 7;
      return agreementRosterKey(totals, first, first + 6, a.selectedDaysOnly ? d => agreementAppliesOn(a, d) : null);
    });
    if (shift.status !== "Requested") {
      const consecutive = consecutiveConflict(a, totals.calendar, day);
      if (consecutive) add([consecutive.text], "run", () => {
        const run = totals.calendar.get(day).run;
        return agreementRosterKey(totals, run.start, consecutive.day);
      });
    }
    if (reasons.length)
      result.push({firm:a.firm,text:(a.firm ? "Firm restriction" : "Preference") + " · " + reasons.join(". "),
        ...(includeKeys && a.firm ? {keys} : {})});
    if (approved.length) result.push({firm:false, overridden:true, text:"Manager override · " + approved.join(". ")});
  }
  return result;
}
export function spanFor(shift, start, end, duty) {
  const rs=duty ?? ranges(shift);
  const lo = rs[0][0],
    hi = rs.at(-1)[1];
  if (start === null && end === null) return [lo, hi];
  if (!inRange(start, 1439) || !inRange(end, 1439) || start === end)
    throw Error("Enter different start and finish times.");
  let s = dayOfMinute(lo) * 1440 + start;
  if (s < lo) s += 1440;
  const e = s + clockMinutes(start,end);
  if (s < lo || e > hi || !rs.some((r) => overlaps(r, [s, e])))
    throw Error("The absence must fall within the "+(duty ? "selected duty." : "planned shift."));
  return [s, e];
}
// New individual-date bookings use the confirmed duty. The start date offers
// the entire assignment; a later date offers the duty that reaches that date.
function leaveBasis(shift,original) {
  if (original?.intervals?.length && !original.absence && !timingUnresolved(shift,original)) return original.intervals;
  if (original?.absence || original?.wholeShiftAbsent) {
    const occupied=[...(original.intervals ?? coverRanges(shift,original)),...absentRanges(shift,original)];
    if (occupied.length) return occupied.sort((a,b)=>a[0]-b[0]);
  }
  return ranges(shift);
}
export function leaveDutyOn(shift,original,day) {
  const basis=leaveBasis(shift,original);
  if (day===dayOfMinute(basis[0][0])) return basis;
  const lo=day*1440, hi=lo+1440;
  return basis.filter(r=>overlaps(r,[lo,hi])).map(([s,e])=>[Math.max(lo,s),e]);
}
export function individualLeaveTiming(shift,original,day,start,end,useDutyTimes=true) {
  // Older bookings specified planned times and could keep care outside them.
  const legacyPlan=!useDutyTimes && day===shift.day;
  if (!legacyPlan || (original?.intervals?.length && start!=null)) {
    const duty=leaveDutyOn(shift,original,day);
    if (duty.length) {
      const lo=duty[0][0], hi=duty.at(-1)[1];
      const fullDay=hi-lo===1440 && start===end && start===minuteOfDay(lo);
      try {
        const span=fullDay ? [lo,hi] : spanFor(shift,start,end,duty);
        return {span,basis:leaveBasis(shift,original)};
      } catch (error) {
        if (!legacyPlan) throw error;
      }
    } else if (!legacyPlan) throw Error("No confirmed duty on this leave date. Reopen the booking.");
  }
  return {span:spanFor(shift,start,end)};
}
// Both departure forms start inside the last duty on the selected date.
export function departureSuggestion(shift,original,preferredDay) {
  const plan=ranges(shift);
  const work=original?.intervals?.length && !timingUnresolved(shift,original) ? original.intervals : plan;
  const dates=[...dutyDates([...plan,...work])].sort((a,b)=>a-b);
  const changed=work!==plan && JSON.stringify(work)!==JSON.stringify(plan);
  const day=dates.includes(preferredDay) ? preferredDay : changed ? lastDutyDay(work.at(-1)[1]) : null;
  let interval=work.at(-1);
  if (day!=null) {
    const window=[day*1440,(day+1)*1440];
    interval=clipIntervals(work,window).at(-1) ?? clipIntervals(plan,window).at(-1);
  }
  return {dates,day,minute:minuteOfDay(Math.floor((interval[0]+interval[1])/2))};
}
// An explicitly dated sickness can belong to the planned duty or to a corrected one.
export function sicknessTiming(shift,original,start,end,civilDay,departure=false) {
  const plan=ranges(shift);
  const worked=original && !original.absence ? coverRanges(shift,original) : [];
  if (start===null && end===null) return {span:spanFor(shift,start,end),basis:worked.length ? worked : plan};
  if (civilDay==null) {
    const span=departure ? [departureRanges(shift,start).cutoff,plan.at(-1)[1]] : spanFor(shift,start,end);
    return {span,basis:plan};
  }
  if (!validDay(civilDay) || !inRange(start,1439) || !inRange(end,1439))
    throw Error("Choose a valid sickness date and times.");
  const lo=civilDay*1440+start;
  const timing=datedSicknessSpan(worked,plan,lo,departure ? null : lo+clockMinutes(start,end));
  if (timing) return timing;
  throw Error("The absence must fall within planned or recorded duty on the selected date.");
}
function datedSicknessSpan(worked,plan,lo,finish) {
  for (const basis of [worked,plan]) {
    if (!basis.length) continue;
    const hi=finish ?? basis.at(-1)[1];
    if (lo>=basis[0][0] && lo<hi && hi<=basis.at(-1)[1] && basis.some(r=>overlaps(r,[lo,hi])))
      return {span:[lo,hi],basis};
  }
}
export function segments(shift, span, duties=ranges(shift)) {
  const rows = [];
  for (const [s, e] of duties) {
    const [a, b] = span;
    if (s < a) rows.push({ absent: false, s, e: Math.min(e, a) });
    if (Math.max(s, a) < Math.min(e, b))
      rows.push({ absent: true, s: Math.max(s, a), e: Math.min(e, b) });
    if (e > b) rows.push({ absent: false, s: Math.max(s, b), e });
  }
  return rows;
}
export function absenceCredit(shift, span, basis) {
  const credit=basis ? quarter(intervalMinutes(basis)) : shift.credit;
  const pieces = segments(shift, span,basis),
    elapsed = pieces
      .filter((x) => !x.absent)
      .reduce((n, x) => n + x.e - x.s, 0);
  const worked = Math.min(quarter(credit), quarter(elapsed));
  return { worked, leave: quarter(credit) - worked };
}
// A reconciled absence retains exact work even when an older planned credit needs repair.
export function reconciledAbsenceCredit(shift,record,booking,row) {
  if (!record.reconciledLeave || record.review || !record.intervals || !record.absence?.span) return;
  const worked=quarter(intervalMinutes(record.intervals));
  if (booking?.week!=null) return {worked:0,leave:0};
  if (booking?.category==="Sick leave" && row?.start===null && row.end===null)
    return {worked:0,leave:quarter(shift.credit)};
  const span=record.absence.span, original=row?.original ?? record.beforeDeparture;
  let basis;
  if (row?.useDutyTimes) basis=leaveBasis(shift,original);
  else if ((row?.absenceDay ?? record.absence.absenceDay)!=null) {
    basis=datedSicknessSpan(original ? coverRanges(shift,original) : [],ranges(shift),...span)?.basis;
    if (!basis) return {worked,leave:record.absence.minutes};
  }
  return {worked,leave:absenceCredit(shift,span,basis).leave};
}
export function wholeLeaveWeeks(day,count) {
  const first = weekOfDay(day)*7;
  const last = first + count*7 - 1;
  if (!validDay(day) || !Number.isInteger(count) || count < 1 || count > 52 || !validDay(first) || !validDay(last))
    return null;
  return [first,last];
}
// Booking rows keep the duty or credit date used by the booking editor.
// Show time taken off under its first absent interval, as for Payroll entries.
export function datedLeaveRows(booking,records) {
  if (booking.week!=null) return booking.rows;
  return booking.rows.map(row=>{
    if (!row.shift) return row;
    const record=records.get(row.key ?? row.shift);
    const annual=record?.pairedLeave?.annual;
    const absence=annual?.booking===booking.id ? {...annual.absence,minutes:record.annualMinutes} :
      record?.booking===booking.id ? record.absence : null;
    const start=absence?.duties?.[0]?.[0] ?? row.span?.[0] ?? absence?.span?.[0];
    return {...row, day:start==null ? row.day : dayOfMinute(start),
      leave:absence?.minutes ?? row.leave};
  });
}
export function bookingFor(d, shiftId, category) {
  if (!shiftId) return;
  const bookings=d.ledger.bookings || [];
  const linked=bookings.find(b=>(!category || b.category===category) && b.rows.some(r=>r.shift===shiftId || r.key===shiftId));
  if (linked) return linked;
  const owner=d.ledger.actuals.find(a=>a.id===shiftId)?.booking;
  return owner ? bookings.find(b=>b.id===owner && (!category || b.category===category)) : undefined;
}

// Each booking retains the outcome it would have on its own, so either can be
// amended or cancelled first, including sickness recorded directly in Payroll.
export function leaveBookingContext(shift,record,category,bookings,editing) {
  const otherType=category==="Annual leave" ? "Sick leave" : category==="Sick leave" ? "Annual leave" : null;
  const other=record?.pairedLeave ? (category==="Annual leave" ? record.pairedLeave.sick : record.pairedLeave.annual) : record;
  const row=editing?.rows.find(r=>r.shift===shift.id);
  const owner=other?.booking && bookings.find(b=>b.id===other.booking);
  if (otherType && other?.absence?.category===otherType && owner?.week==null) {
    const original=owner?.rows.find(r=>r.shift===shift.id)?.original ?? other.beforeDeparture ?? null;
    return {original,other};
  }
  return {original:row ? row.original : record};
}

export function annualTimeOffWithSickness(shift,sick,annualDuties) {
  if (timingUnresolved(shift,sick)) throw Error("Confirm the sickness times before booking annual leave.");
  const sickness=absentRanges(shift,sick);
  if (annualDuties.some(a=>sickness.some(s=>overlaps(a,s))))
    throw Error("Annual leave overlaps sick leave ("+sickness.map(dutyTime).join(" / ")+"). Choose different times.");
  const work=coverRanges(shift,sick);
  if (!annualDuties.length || addedWork(annualDuties,work).length)
    throw Error("Choose annual leave within the remaining duty hours.");
  const intervals=addedWork(work,annualDuties);
  const worked=quarter(intervalMinutes(intervals));
  return {intervals,worked,leave:quarter(intervalMinutes(work))-worked,duties:annualDuties};
}
export function pairedAttendance(data,shift,sick,annual,pay=annualTimeOffWithSickness(shift,sick,absentRanges(shift,annual))) {
  const combined={...sick,pairedLeave:{sick,annual},annualMinutes:pay.leave,minutes:pay.worked,
    intervals:pay.intervals,reconciledLeave:true,roundedWorkInterval:!!pay.intervals.length && !pay.worked};
  return Object.assign(combined,weekendCredit(data,shift,combined));
}
// Select the entire assignment by its first duty, including when midnight falls in a Split break.
export function weekLeaveDuties(data,person,week,booking) {
  const duties=[];
  for (const shift of data.shifts) {
    if (shift.person!==person || shift.status!=="Confirmed") continue;
    const row=booking?.rows.find(r=>r.shift===shift.id);
    // An hours-only amendment retains later annual-leave pickups.
    if (booking?.week===week && !booking.keepShifts && !row) continue;
    const attendance=row ? row.original : data.ledger.actuals.find(a=>a.id===shift.id);
    const day=dayOfMinute(confirmedDuties(data,shift,attendance)[0][0]);
    if (weekOfDay(day)===week) duties.push({day,shift});
  }
  return duties;
}
export function weekBookingRows(d, person, week, keepShifts, old) {
  const monday = week * 7;
  const markers = Array.from({length:7}, (_,i) => ({day:monday+i, weekMarker:true}));
  if (keepShifts) return markers;
  return markers.concat(weekLeaveDuties(d,person,week,old).map(({day,shift}) =>
    ({day,shift:shift.id,start:null,end:null})));
}
export function recordedWorkAfterLeave(shift,original,span,departure=false) {
  if (!shift || !original || original.pending || original.category !== "Care worked" || original.absence) return null;
  if (timingUnresolved(shift,original))
    throw Error("Confirm the recorded working times before booking time off this shift.");
  return coverRanges(shift,original).flatMap(([s,e]) => {
    const remaining = [];
    if (s < span[0]) remaining.push([s,Math.min(e,span[0])]);
    if (!departure && e > span[1]) remaining.push([Math.max(s,span[1]),e]);
    return remaining;
  });
}
export function absenceOutcome(shift,span,original,departure=false,wholeAssignment=false,basis) {
  if (wholeAssignment) return {worked:0,leave:quarter(shift.credit),intervals:[],duties:basis ?? ranges(shift)};
  const pay=absenceCredit(shift,span,basis);
  let intervals=recordedWorkAfterLeave(shift,original,span,departure);
  if (!intervals && !pay.worked)
    intervals=segments(shift,span,basis).filter(p=>!p.absent).map(p=>[p.s,p.e]);
  if (intervals) pay.worked=quarter(intervalMinutes(intervals));
  const duties=segments(shift,span,basis).filter(piece=>piece.absent).map(piece=>[piece.s,piece.e]);
  return {...pay,intervals,duties};
}
export function attendanceBeforeSickness(shift,sick) {
  const prior=sick.beforeDeparture;
  if ((prior?.extraPaid ?? 0)===(sick.extraPaid ?? 0) && (prior?.extraReason || "")===(sick.extraReason || ""))
    return prior;
  if (!prior && !shift) return prior;
  // With no stored attendance the normal outcome is rostered work. Materialise it only to carry pay.
  const restored=prior ?? {id:shift.id,person:shift.person,day:shift.day,category:"Care worked",
    minutes:shift.credit,roleReview:true,
    ...(shift.credit===0 ? {intervals:ranges(shift),roundedWorkInterval:true} : {})};
  return {...restored,extraPaid:sick.extraPaid || 0,extraReason:sick.extraReason || ""};
}
// A credit-only reference identifies the booking history even after its duty moves.
export function bookingRowShift(data, person, row) {
  const shift=data.shifts.find(s=>s.id===(row.shift || row.creditShift));
  if (!shift || shift.person!==person) return undefined;
  if (row.shift) return shift;
  const actual=data.ledger.actuals.find(a=>a.id===shift.id);
  return shift.status==="Confirmed" && leaveDutyOn(shift,actual,row.day).length ? shift : undefined;
}
export function bookingLockedPeriod(data,person,rows) {
  for (const row of rows) {
    const shift=(row.shift || row.creditShift) && bookingRowShift(data,person,row);
    const period=attendanceLock(data,row.day,shift,{restored:row.original});
    if (period) return period;
  }
}
// One editable record per payroll week keeps later weeks independent of sign-off.
export function sicknessWeeks(from,to) {
  if (!validDay(from) || !validDay(to) || to<from || to-from>=366) return [];
  const weeks=[];
  for (let day=from;day<=to;) {
    const week=weekOfDay(day), last=Math.min(to,week*7+6);
    weeks.push({week,from:day,to:last});
    day=last+1;
  }
  return weeks;
}
export function sickPeriodOn(data,person,from,to=from) {
  return data.ledger.bookings?.find(b=>b.sickMinutes!=null && b.person===person &&
    b.rows[0].day<=to && b.rows.at(-1).day>=from);
}
function setSicknessPeriod(d,input,person,old,actor,stamp) {
  const l=d.ledger, others=(l.bookings ?? []).filter(b=>b!==old);
  if (old) requireOpenPeriod(bookingLockedPeriod(d,person,old.rows));
  if (!input.sicknessPeriod && old && Array.isArray(input.rows) && !input.rows.length) {
    l.bookings=others;
    return;
  }
  const {from,to,credits}=input.sicknessPeriod ?? {};
  const weeks=sicknessWeeks(from,to);
  if (!weeks.length) throw Error("Choose sickness dates in order, up to 366 days at a time.");
  if (!Array.isArray(credits) || credits.length!==weeks.length || input.week!=null || input.rows!=null ||
      weeks.some(({week,from,to},i)=>credits[i]?.week!==week ||
        !inRange(credits[i].minutes,(to-from+1)*1440) || credits[i].minutes%15))
    throw Error("Enter sick hours for each week in quarter hours. Enter 0 for an absence with no sick hours.");
  if (!old && isArchived(d,person)) throw Error("Restore the staff member before recording new sickness.");
  requireOpenDates(l,from,to);
  const inPeriod=day=>day>=from && day<=to;
  const span=[from*1440,(to+1)*1440];
  for (const shift of d.shifts) {
    if (shift.person!==person || shift.status!=="Confirmed") continue;
    const actual=l.actuals.find(a=>a.id===shift.id);
    const duty=confirmedDuties(d,shift,actual).concat(coverRanges(shift,actual),absentRanges(shift,actual));
    const clash=duty.find(r=>overlaps(r,span));
    if (clash) throw Error("A confirmed shift covers "+dateLabel(Math.max(from,dayOfMinute(clash[0])))+". Record sickness on that shift and select the unrostered dates separately.");
  }
  for (const session of d.sessions) {
    const record=l.attendance[session.id+"-"+person];
    const booked=session.people.includes(person) && inPeriod(session.day);
    const attended=record && attendanceFacts(session,record);
    if (booked || (attended && inPeriod(attended.day) && (attended.minutes || attended.sickInterval)))
      throw Error("Training on "+dateLabel(booked ? session.day : attended.day)+" overlaps these dates. Review the session in Training.");
  }
  const conflict=others.filter(b=>b.person===person).flatMap(b=>b.rows).find(r=>inPeriod(r.day));
  if (conflict) throw Error("Leave is already recorded on "+dateLabel(conflict.day)+". Amend that booking or choose different dates.");
  const recorded=l.actuals.find(a=>a.person===person && inPeriod(a.day) && !d.shifts.some(s=>s.id===a.id) &&
    (a.minutes>0 || a.absence || leaveTypes.includes(a.category)));
  if (recorded) throw Error("Recorded hours already exist on "+dateLabel(recorded.day)+". Review them before recording sickness.");
  const reason=absenceReasonFields(input,old);
  const bookings=weeks.map(({from,to},i)=>({
    id:i===0 && old ? old.id : "B"+(l.rev+1)+"-s"+i,person,category:"Sick leave",sickMinutes:credits[i].minutes,
    rows:Array.from({length:to-from+1},(_,offset)=>({day:from+offset})),...reason,actor,stamp
  }));
  l.bookings=others.concat(bookings);
}
function setBooking(d, input, actor, stamp) {
  const l = d.ledger,
    bookings = l.bookings || [],
    old = bookings.find((b) => b.id === input.id);
  if (input.id && !old) throw Error("Booking no longer exists.");
  const weekly = input.week != null;
  const person = old?.person ?? input.person,
    category = old?.category ?? input.category;
  if (
    !d.people.some((p) => p.id === person) ||
    !leaveTypes.includes(category)
  )
    throw Error("Select a person and absence category.");
  if (input.sicknessPeriod || old?.sickMinutes!=null) {
    if (category!=="Sick leave" || (old && old.sickMinutes==null))
      throw Error("Open the original booking to change this absence.");
    return setSicknessPeriod(d,input,person,old,actor,stamp);
  }
  if (!weekly && !old && !input.rows?.length) throw Error("Choose at least one date.");
  let requested = input.rows;
  if (weekly) {
    if (category === "Sick leave" || !validWeek(input.week) || !inRange(input.weekMinutes,10080) ||
        input.weekMinutes % 15 || (old && old.week == null))
      throw Error("Choose a valid week and enter weekly leave hours in quarter hours.");
    if (input.keepShifts && category !== "Annual leave") throw Error("Only annual leave can be booked alongside work.");
    requested = weekBookingRows(d, person, input.week, input.keepShifts === true, old);
  } else if (old?.week != null && requested?.length) {
    throw Error("Amend the hours through the whole-week booking.");
  }
  if (!Array.isArray(requested) || requested.length > 1098)
    throw Error("Check the dates.");
  if (category === "Sick leave" && requested.length > 1)
    throw Error("Record sickness against one shift at a time.");
  if (!old && category !== "Sick leave" && isArchived(d,person))
    throw Error("Restore the staff member before booking new leave.");
  const id = old?.id ?? "B" + (l.rev + 1),
    others = bookings.filter((b) => b !== old),
    keys = new Set();
  const affectedRows=[...(old?.rows ?? []),...requested];
  if (affectedRows.some(row=>!validDay(row.day))) throw Error("Choose a valid rota date.");
  requireOpenPeriod(bookingLockedPeriod(d,person,affectedRows));
  let actuals = l.actuals.slice();
  for (const r of old?.rows || []) {
    if (r.weekMarker) continue;
    const current=actuals.find(a=>a.id===r.key);
    const restored=current?.pairedLeave ? (old.category==="Annual leave" ? current.pairedLeave.sick : current.pairedLeave.annual) : r.original;
    actuals = actuals.filter((a) => a.id !== r.key);
    if (restored) actuals.push(current?.pairedLeave ? {...restored} : restored);
  }
  const rows = [];
  const assignments = new Set();
  if (weekly && old?.week !== input.week && (others.some(b => b.person === person &&
      (b.week!=null ? b.week===input.week : b.rows.some(r=>weekOfDay(r.day)===input.week))) ||
      actuals.some(a=>{
        if (a.person!==person || a.booking || !(a.absence || leaveTypes.includes(a.category))) return false;
        const shift=d.shifts.find(s=>s.id===a.id);
        const day=shift ? dayOfMinute(confirmedDuties(d,shift,a)[0][0]) : a.day;
        return weekOfDay(day)===input.week;
      })))
    throw Error("This week already contains recorded leave or sickness. Review it before booking the whole week.");
  for (const row of requested) {
    const day = row.day;
    if (weekly && row.weekMarker) {
      rows.push({day, weekMarker:true, leave:0});
      continue;
    }
    if (sickPeriodOn(d,person,day)) throw Error("Sickness without a shift already covers "+dateLabel(day)+". Amend it in Leave.");
    if (!weekly && category !== "Sick leave" && others.some(b => b.person === person && b.week === weekOfDay(day)))
      throw Error("A whole-week leave booking covers this date. Amend the original booking.");
    const onLeaveDate=s=>s.person===person && s.status==="Confirmed" &&
      leaveDutyOn(s,actuals.find(a=>a.id===s.id),day).length>0;
    const shift = row.shift ? d.shifts.find(s=>s.id===row.shift && s.person===person && s.status==="Confirmed" &&
      (s.day===day || (category!=="Sick leave" && onLeaveDate(s)))) : null;
    if (row.shift && !shift)
      throw Error("The planned shift changed. Reopen this booking.");
    const assignment = shift?.id ?? row.creditShift;
    if (!assignment && !(category==="Annual leave" && old?.rows.some(r=>r.day===day && !r.shift && !r.creditShift)) &&
        d.shifts.some(onLeaveDate))
      throw Error("A shift is already booked. Select the planned shift and choose how the leave applies.");
    if (assignment && assignments.has(assignment)) throw Error("Choose one leave outcome per shift.");
    if (assignment) assignments.add(assignment);
    if (category==="Annual leave" && assignment && others.some(b=>b.person===person && b.category===category &&
        b.rows.some(r=>(r.shift===assignment || r.creditShift===assignment || (r.day===day && !r.shift && !r.creditShift)))))
      throw Error("Annual leave already exists for this shift or date. Amend the original booking.");
    const key = shift?.id ?? "leave-" + person + "-" + day + (row.creditShift ? "-"+row.creditShift : "");
    const prior = actuals.find((a) => a.id === key) || null;
    const context=shift && !weekly ? leaveBookingContext(shift,prior,category,others) : {original:prior};
    const partner=context.other;
    if (
      keys.has(key) ||
      others.some(
        (b) =>
          b.person === person && b.id!==partner?.booking &&
          b.rows.some(
            (r) =>
              (shift ? r.shift === shift.id : r.day === day && !r.shift && (!r.creditShift || !row.creditShift || r.creditShift === row.creditShift)),
          ),
      )
    )
      throw Error(
        "An absence already covers this date or shift. Amend its booking.",
      );
    keys.add(key);
    const base=context.original;
    const original=category==="Sick leave" && (base?.absence?.category ?? base?.category)===category && Object.hasOwn(base,"beforeDeparture")
      ? attendanceBeforeSickness(shift,base) : base;
    if (
      original &&
      (original.absence || original.category !== "Care worked") &&
      (original.absence?.category ?? original.category) !== category
    )
      throw Error(
        "Correct the existing attendance outcome before booking another absence.",
      );
    if (!shift && category === "Sick leave") throw Error("Choose the shift for this sickness.");
    if (row.creditShift && category !== "Annual leave") throw Error("Working alongside leave is available for annual leave only.");
    if (row.creditShift && !d.shifts.some(s=>s.id===row.creditShift && onLeaveDate(s)) &&
        !old?.rows.some(r=>r.creditShift===row.creditShift && r.day===day))
      throw Error("The associated shift has changed. Reopen the leave booking.");
    const departure=row.departure===true;
    let timing=null;
    if (category==="Sick leave") timing=sicknessTiming(shift,original,row.start,row.end,row.absenceDay,departure);
    else if (shift && !weekly) timing=individualLeaveTiming(shift,original,day,row.start,row.end,row.useDutyTimes===true);
    const weeklyDuties=weekly && shift ? leaveBasis(shift,original) : undefined;
    const span=timing?.span ?? (shift ? spanFor(shift,row.start,row.end,weeklyDuties) : null);
    if (timing) requireOpenDates(l,dayOfMinute(span[0]),lastDutyDay(span[1]));
    if (departure && (category!=="Sick leave" || !shift || row.start==null ||
        (row.absenceDay==null && row.end!==shift.parts.at(-1)[1])))
      throw Error("A sickness departure must end at the scheduled finish.");
    const defaults = shift
      ? absenceOutcome(shift,span,original,departure,weekly || (category==="Sick leave" && row.start===null && row.end===null),timing?.basis ?? weeklyDuties)
      : { worked: 0, leave: 0 };
    let paired=partner && category==="Annual leave" ? annualTimeOffWithSickness(shift,partner,defaults.duties) : null;
    const expectedLeave=paired?.leave ?? defaults.leave;
    const leave = weekly ? 0 : quarter(row.leave ?? expectedLeave),
      worked = quarter(row.worked ?? defaults.worked);
    if (
      !inRange(leave, 1440) ||
      !inRange(worked, 1440) ||
      (!shift && (!leave || worked))
    )
      throw Error("Enter valid hours on every included date.");
    if (shift && (worked !== defaults.worked || (!weekly && leave !== expectedLeave)))
      throw Error("Worked and leave hours must match the selected times.");
    const intervals=defaults.intervals;
    const earned=worked;
    const absence = {
      category,
      minutes: paired ? defaults.leave : leave,
      span,
      ...(shift ? {duties:defaults.duties} : {}),
    };
    const record = {
      id: key,
      person,
      day:shift?.day ?? day,
      category: "Care worked",
      minutes: earned,
      ...(intervals ? {intervals,reconciledLeave:true,actualDay:original?.actualDay} : {}),
      roundedWorkInterval: !!intervals?.length && !earned,
      ...(original?.extraPaid ? {extraPaid:original.extraPaid,extraReason:original.extraReason} : {}),
      weekendShift: false,
      weekend: 0,
      absence,
      booking: id,
      pending: false,
      actor,
      stamp,
    };
    let effective=record;
    if (partner) {
      const sick=category==="Sick leave" ? record : partner;
      const annual=category==="Annual leave" ? record : partner;
      effective=pairedAttendance(d,shift,sick,annual,paired ?? undefined);
    }
    actuals = actuals.filter((a) => a.id !== key).concat(effective);
    rows.push({
      day,
      shift: shift?.id ?? null,
      ...(row.creditShift ? {creditShift:row.creditShift} : {}),
      key,
      start: row.start ?? null,
      ...(timing?.basis && category!=="Sick leave" ? {useDutyTimes:true,span} : {}),
      end: departure && timing ? ((span[1]%1440)+1440)%1440 : row.end ?? null,
      ...(timing && row.absenceDay!=null ? {absenceDay:row.absenceDay} : {}),
      ...(row.start!=null && category==="Sick leave" ? {departure} : {}),
      worked:earned,
      leave:paired && category==="Annual leave" ? defaults.leave : leave,
      original,
    });
  }
  const priorOutcome = !old && category === "Sick leave" && rows.length ?
    l.actuals.find(a => a.id === rows[0].shift && (a.absence?.category ?? a.category) === category) : null;
  const nextBookings = rows.length
    ? others.concat({
        id,
        person,
        category,
        ...absenceReasonFields(input,old ?? priorOutcome),
        ...(weekly ? {week:input.week, weekMinutes:input.weekMinutes, keepShifts:input.keepShifts === true} : {}),
        rows,
        actor,
        stamp,
      })
    : others;
  const proposed={...d,ledger:{...l,actuals,bookings:nextBookings}};
  const linkedIds=new Set([...(old?.rows ?? []),...rows].map(row=>row.shift).filter(Boolean));
  for (const shiftId of linkedIds) {
    const shift=d.shifts.find(s=>s.id===shiftId);
    if (!shift) continue;
    const record=actuals.find(a=>a.id===shiftId);
    if (record && (record.booking===id || l.actuals.find(a=>a.id===shiftId)?.pairedLeave)) {
      Object.assign(record, weekendCredit(proposed,shift,record));
    }
    checkRestoredWork(proposed,shift,record,l.actuals.find(a=>a.id===shiftId));
  }
  // An hours-only amendment cannot certify previously unlinked work during weekly time off.
  if (weekly && old?.week===input.week && category!=="Annual leave") {
    for (const {shift,day} of weekLeaveDuties(proposed,person,input.week)) {
      const record=actuals.find(a=>a.id===shift.id);
      if (coverRanges(shift,record).length) checkWeeklyTimeOff(proposed,shift,day);
    }
  }
  checkReservedCapacity(d,proposed,person);
  l.actuals=actuals;
  l.bookings=nextBookings;
}
export function workforceDecision(d, x, actor, stamp) {
  const l = d.ledger;
  const person = d.people.find((p) => p.id === x.person);
  if (x.type === "archiveStaff") {
    if (!person || typeof x.archived !== "boolean") throw Error("Choose a staff member.");
    l.archivedStaff ??= {};
    if (x.archived) {
      const day = londonDay(stamp);
      l.archivedStaff[person.id] ??= {day,actor,stamp};
    } else delete l.archivedStaff[person.id];
  } else if (x.type === "clearSickness") {
    const a = l.actuals.find((a) => a.id === x.id);
    if (
      !a ||
      a.booking ||
      (a.absence?.category ?? a.category) !== "Sick leave" ||
      !String(x.reason || "").trim()
    )
      throw Error(
        "Select an existing sickness outcome and give a correction reason.",
      );
    const shift=d.shifts.find(s=>s.id===a.id);
    requireOpenPeriod(attendanceLock(d,a.day,shift,{current:a}));
    const restored=a.pairedLeave ? {...a.pairedLeave.annual,...weekendCredit(d,shift,a.pairedLeave.annual)} :
      attendanceBeforeSickness(shift,a);
    if (shift) checkRestoredWork(d,shift,restored,a);
    l.actuals = l.actuals.filter((r) => r !== a);
    if (restored) l.actuals.push(restored);
    (l.corrections ??= []).push({
      prior: structuredClone(a),
      actor,
      stamp,
      reason: String(x.reason).trim().slice(0, 500),
    });
  } else if (x.type === "overviewRoles") {
    const known = new Set(roleList(d).map(role => role.id));
    const changes = Array.isArray(x.roles)
      ? Object.fromEntries(shiftBands.map(band => [band, x.roles]))
      : x.rolesByBand;
    if (!changes || typeof changes !== "object" || Array.isArray(changes))
      throw Error("Choose roles for a shift overview section.");
    const saved = {...savedOverviewRoles(l)};
    for (const [band, ids] of Object.entries(changes)) {
      if ((band !== "Daily" && !namedShiftKinds(l).includes(band)) || !Array.isArray(ids) || ids.some(id => !known.has(id)))
        throw Error("Choose a valid overview section and roles from the staff role list.");
      saved[band] = [...new Set(ids)];
    }
    if (Array.isArray(x.roles)) l.overviewRoles = saved.Early;
    l.overviewRolesByBand = saved;
  } else if (x.type === "movePlannerRole") {
    const ids = orderedPlannerRoles(roleList(d), l.plannerRoleOrder).map(role => role.id);
    if (!ids.includes(x.role) || !ids.includes(x.target) || x.role === x.target ||
        !["before", "after"].includes(x.position)) throw Error("Choose two different planner roles.");
    ids.splice(ids.indexOf(x.role), 1);
    ids.splice(ids.indexOf(x.target) + Number(x.position === "after"), 0, x.role);
    l.plannerRoleOrder = ids;
  } else if (x.type === "role") {
    const list = roleList(d),
      old = list.find((r) => r.id === x.id),
      name = roleTitle(String(x.name ?? "").trim(), x.id);
    if (
      (x.id && !old) ||
      !name ||
      name.length > 70 ||
      list.some(
        (r) => r.id !== x.id && r.name.toLowerCase() === name.toLowerCase(),
      )
    )
      throw Error("Enter a unique role name of up to 70 characters.");
    if (x.icon !== undefined && (typeof x.icon !== "string" || !Object.hasOwn(roleIconLabels, x.icon)))
      throw Error("Choose an icon from the role icon list.");
    l.roleList = list
      .filter((r) => r !== old)
      .concat({
        icon: x.icon ?? old?.icon ?? "people",
        id: old?.id ?? "role-" + (l.rev + 1),
        name,
        archived: !!x.archived,
      });
  } else if (x.type === "profile") {
    const name = String(x.name ?? "").trim(),
      email = String(x.email ?? "").trim(),
      sex = x.sex;
    if (
      (x.person && !person) ||
      !name ||
      name.length > 100 ||
      email.length > 254 ||
      (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    )
      throw Error(
        "Enter a name and a valid email address, or leave email blank.",
      );
    if (!["Not recorded", "Female", "Male", "Other"].includes(sex))
      throw Error("Choose a sex or Not recorded.");
    const day = x.roleDay ?? 0;
    if (!validDay(day)) throw Error("Choose a role effective date.");
    const priorRole = person && roleOn(d,person,day);
    if (
      !roleList(d).some(
        (r) => r.id === x.role && (!r.archived || priorRole === r.id),
      )
    )
      throw Error("Choose an active role.");
    if (!person && !inRange(x.contract, 10080))
      throw Error("Enter the usual weekly contracted hours.");
    const id = person?.id ?? "MH-" + (l.rev + 1);
    const previous = l.profiles?.[id] || {};
    const phone = contactPhone(x.phone === undefined ? previous.phone : x.phone);
    const payRef = String(x.payRef ?? previous.payRef ?? "")
      .trim()
      .toUpperCase();
    if (
      payRef &&
      (!/^[A-Z0-9][A-Z0-9._/-]{0,39}$/.test(payRef) ||
        Object.entries(l.profiles || {}).some(
          ([key, v]) => key !== id && v.payRef?.toUpperCase() === payRef,
        ))
    )
      throw Error("Enter a unique payroll reference.");
    if (person && priorRole !== x.role) {
      requireOpenEffective(l,day,(l.roleDates?.[id] || []).map(r=>r.day));
      l.shiftRoles ??= {};
      for (const a of d.shifts.filter((a) => a.person === id))
        l.shiftRoles[a.id] ??= roleOn(d, person, a.day);
      const histories = (l.roleDates ??= {});
      histories[id] = [
        ...(histories[id] || [{ day: -100000000, role: person.role }]).filter(
          (r) => r.day !== day,
        ),
        { day, role: x.role },
      ];
    }
    if (person) {
      person.name = name;
      if (priorRole !== x.role) person.role = roleOn(d,person,Infinity);
    }
    else {
      d.people.push({ id, name, role: x.role, eligible: true });
      l.contracts[id] = quarter(x.contract);
    }
    (l.profiles ??= {})[id] = {
      ...previous,
      sex,
      email,
      phone,
      payRef,
    };
  } else if (x.type === "contract") {
    l.contractChanges = updatedContractChanges(d, x, actor, stamp);
  } else if (x.type === "deleteAgreement") {
    const agreement = l.agreements?.find(a => a.id === x.id && a.person === x.person);
    if (!agreement) throw Error("This agreement is no longer on the staff member’s record.");
    requireOpenDates(l, agreement.from, agreement.to);
    l.agreements = l.agreements.filter(a => a !== agreement);
  } else if (x.type === "agreement") {
    const old = (l.agreements || []).find(
      (a) => a.id === x.id && a.person === x.person,
    );
    if (x.id && !old) throw Error("Unknown agreement.");
    const selectedDaysOnly = Object.hasOwn(x, "selectedDaysOnly") ? x.selectedDaysOnly : old?.selectedDaysOnly ?? false;
    const firm = x.firm === undefined ? old?.firm ?? false : x.firm;
    if (typeof firm !== "boolean") throw Error("Choose a firm restriction or preference.");
    const maxConsecutive = Object.hasOwn(x, "maxConsecutive") ? x.maxConsecutive : old?.maxConsecutive ?? null;
    if (typeof selectedDaysOnly !== "boolean" || (selectedDaysOnly && !x.days?.length))
      throw Error("Select at least one weekday for this rule.");
    if (maxConsecutive !== null && (!Number.isSafeInteger(maxConsecutive) || maxConsecutive < 1))
      throw Error("Enter a positive whole number for maximum consecutive shifts.");
    if (
      !person ||
      !validDay(x.from) ||
      !validDay(x.to) ||
      x.to < x.from ||
      !Array.isArray(x.days) ||
      x.days.some((n) => !inRange(n, 6)) ||
      !Array.isArray(x.kinds) ||
      x.kinds.some((k) => !shiftKinds(l).includes(k)) ||
      [x.start, x.end].some((n) => n !== null && !inRange(n, 1439)) ||
      (x.limit !== null && !inRange(x.limit, 10080)) ||
      (x.maxShifts !== null && !inRange(x.maxShifts, 50)) ||
      typeof x.notes !== "string" ||
      x.notes.length > 1000
    )
      throw Error("Check the dates, working times and limits.");
    requireOpenDates(l,x.from,x.to);
    if (old) requireOpenDates(l,old.from,old.to);
    l.agreements = (l.agreements || [])
      .filter((a) => a !== old)
      .concat({
        id: old?.id ?? "A" + (l.rev + 1),
        version: l.rev + 1,
        person: x.person,
        from: x.from,
        to: x.to,
        selectedDaysOnly, maxConsecutive,
        days: [...new Set(x.days)],
        kinds: [...new Set(x.kinds)],
        allKinds: shiftKinds(l).every(id => x.kinds.includes(id)),
        start: x.start,
        end: x.end,
        limit: x.limit,
        maxShifts: x.maxShifts,
        firm,
        notes: x.notes,
      });
  } else if (x.type === "booking") setBooking(d, x, actor, stamp);
  else return false;
  return true;
}
