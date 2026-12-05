import {femaleTargetFor, fridayLongMinutes, hours, quarter, roleOn, targetFor, shiftName, shiftTemplates} from "./core.js";
import {contractPatternAt, contractTerms, roleList, roleName} from "./workforce.js";
import {validDay, validWeek, weekOfDay, shiftTimeRange} from "./rota-time.js";

export const recentSettingDays = 30;

// Same-day saves describe one effective change. Today also gets a snapshot, even
// when the last change predates the history shown in the drawer.
function effectiveTimeline(records, retirement, today, oldest, describe) {
  const days = new Set([today]);
  for (const {day} of records)
    if (validDay(day) && day >= oldest && day < (retirement ?? Infinity)) days.add(day);
  if (validDay(retirement) && retirement >= oldest) days.add(retirement);
  const events = [];
  for (const day of [...days].sort((a,b)=>a-b)) {
    const lines = day >= (retirement ?? Infinity)
      ? [{value:day > today ? "Shift retires" : "Shift retired"}]
      : describe(day,day === today);
    if (lines.length) events.push({day,lines});
  }
  return events;
}

function settingValueTimeline(records, retirement, today, valueOn) {
  return effectiveTimeline(records,retirement,today,-Infinity,(day,current)=>{
    const before=valueOn(day-1), value=valueOn(day);
    if (before !== value) return [{before,value}];
    return current ? [{value}] : [];
  });
}

export function shiftNameTimeline(ledger, kind, today) {
  return settingValueTimeline(ledger.shiftNameChanges?.[kind] ?? [], ledger.shiftTypes?.[kind]?.retiredFrom,
    today, day=>shiftName(ledger,kind,day));
}

export function staffRoleTimeline(data, person, today) {
  return settingValueTimeline(data.ledger.roleDates?.[person.id] ?? [],null,today,
    day=>roleName(data,roleOn(data,person,day)));
}

export function weekendHoursTimeline(data, today) {
  return settingValueTimeline(data.ledger.fridayLong ?? [],null,today,
    day=>hours(fridayLongMinutes(data,day))+" h");
}

function contractPatternLabel(values) {
  const labels = values.map(value=>hours(quarter(value))+" h");
  return labels.length===1 ? labels[0]+" each week" : labels.join(" / ")+" · Repeating pattern";
}

export function contractHoursTimeline(data, person, today) {
  const changes = (data.ledger.contractChanges ?? []).filter(c=>c.person===person && validWeek(c.week));
  const patternWeeks = new Set(changes.filter(c=>!c.once).map(c=>c.week));
  const dates = changes.flatMap(c=>c.once ? [{day:c.week*7},{day:(c.week+1)*7}] : [{day:c.week*7}]);
  return effectiveTimeline(dates,null,today,-Infinity,(day,current)=>{
    const week = weekOfDay(day), monday = day===week*7;
    const terms = contractTerms(data,person,week);
    const lines = [];
    if (terms.override)
      lines.push({value:hours(terms.minutes)+" h this week only (usual "+hours(terms.usualMinutes)+" h)"});

    let patternChanged = false;
    if (monday && patternWeeks.has(week)) {
      // Compare the patterns from the same week in their cycles, including a restarted pattern.
      const previous = contractPatternAt(data,person,week-1);
      const before = contractPatternLabel([...previous.slice(1),previous[0]]);
      const value = contractPatternLabel(contractPatternAt(data,person,week));
      patternChanged = before !== value;
      if (patternChanged) {
        const line = {before,value};
        if (terms.values.length>2) line.compactValue=hours(terms.usualMinutes)+" h · "+terms.values.length+"-week pattern";
        lines.push(line);
      }
    }
    if (!lines.length && monday && contractTerms(data,person,week-1).override)
      lines.push({value:hours(terms.minutes)+" h · Usual hours resume"});
    if (current && !lines.length)
      lines.push({value:terms.values.length===1 ? contractPatternLabel(terms.values) :
        hours(terms.minutes)+" h this week · Week "+(terms.offset+1)+" of "+terms.values.length});
    if (current && terms.values.length>1 && !patternChanged) lines.push({value:contractPatternLabel(terms.values)});
    return lines;
  });
}

export function shiftTimeTimelines(data, kinds, today) {
  const {ledger} = data;
  const byDay = new Map();
  function timeOn(kind,day) {
    if (!byDay.has(day)) byDay.set(day,shiftTemplates(data,day));
    return shiftTimeRange(byDay.get(day)[kind]);
  }
  return new Map(kinds.map(kind=>[kind,settingValueTimeline(ledger.shiftTimes ?? [],
    ledger.shiftTypes?.[kind]?.retiredFrom,today,day=>timeOn(kind,day))]));
}

export function shiftTargetTimeline(data, band, today) {
  const roles = roleList(data);
  const names = new Map(roles.map(r=>[r.id,r.name]));
  const rows = (data.ledger.targets ?? []).filter(row=>row.band===band);
  function femaleValue(day) {
    const {minimum,roles:counting} = femaleTargetFor(data,day,band);
    if (!minimum) return "Off";
    const labels = counting.map(id=>names.get(id) ?? id).sort((a,b)=>a.localeCompare(b,"en-GB"));
    return minimum+" ("+labels.join(", ")+")";
  }
  return effectiveTimeline(rows,data.ledger.shiftTypes?.[band]?.retiredFrom,today,today-recentSettingDays,(day,current)=>{
    const lines = [];
    function add(label, before, value) {
      if (before !== value) lines.push({label,before,value});
      else if (current && value !== "Off") lines.push({label,value});
    }
    for (const role of roles) {
      const before = targetFor(data,day-1,band,role.id), after = targetFor(data,day,band,role.id);
      add(role.name,String(before || "Off"),String(after || "Off"));
    }
    if (band !== "Daily") add("Minimum female staff",femaleValue(day-1),femaleValue(day));
    if (current && !lines.length) lines.push({value:"No active targets"});
    return lines;
  });
}
