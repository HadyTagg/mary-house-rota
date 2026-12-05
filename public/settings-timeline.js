import {femaleTargetFor, targetFor, shiftName} from "./core.js";
import {roleList} from "./workforce.js";
import {validDay} from "./rota-time.js";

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

export function shiftNameTimeline(ledger, kind, today) {
  return effectiveTimeline(ledger.shiftNameChanges?.[kind] ?? [], ledger.shiftTypes?.[kind]?.retiredFrom,
    today, -Infinity, (day,current) => {
      const before = shiftName(ledger,kind,day-1), after = shiftName(ledger,kind,day);
      if (before !== after) return [{before,value:after}];
      return current ? [{value:after}] : [];
    });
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
