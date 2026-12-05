import {femaleTargetFor, targetFor, shiftName, shiftTemplates} from "./core.js";
import {roleList} from "./workforce.js";
import {validDay, shiftTimeRange} from "./rota-time.js";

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
