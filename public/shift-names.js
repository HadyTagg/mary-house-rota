import {latestEffective} from "./rota-time.js";

// Older ledgers store a single name, and older publications store a flat label map.
export function shiftName(source, kind, day) {
  return latestEffective(source?.shiftNameChanges?.[kind],day)?.name ??
    source?.shiftTypes?.[kind]?.name ?? source?.shiftLabels?.[kind] ?? kind;
}

export function weekShiftNames(source, kind, week) {
  const names = new Set();
  for (let i=0; i<7; i++) names.add(shiftName(source,kind,week*7+i));
  return [...names];
}
