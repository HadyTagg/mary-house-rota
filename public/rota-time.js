// Rota dates are civil dates. Day zero is a Monday, and weeks can precede it.
export const epoch = "2026-11-30";
const epochMs = Date.parse(epoch + "T00:00:00Z");
const dayMs = 86400000;
const londonDate = new Intl.DateTimeFormat("en-CA", {
  timeZone:"Europe/London", year:"numeric", month:"2-digit", day:"2-digit",
});

export const dateAt = day => new Date(epochMs + day * dayMs);
export const dayFromDateInput = utcMilliseconds => (utcMilliseconds - epochMs) / dayMs;
export function isoDay(day) {
  const civil=dateAt(day).toISOString().split("T")[0];
  return civil.startsWith("+") ? civil.slice(1).replace(/^0+/, "") : civil;
}
export function rotaDateInput(value) {
  if (!/^\d{4,6}-\d{2}-\d{2}$/.test(value)) return NaN;
  const [year,month,day]=value.split("-").map(Number);
  const date=new Date(0);
  date.setUTCFullYear(year,month-1,day);
  return year>0 && date.getUTCFullYear()===year && date.getUTCMonth()===month-1 && date.getUTCDate()===day
    ? dayFromDateInput(date.getTime()) : NaN;
}
export const dateLabel = (day, options) => dateAt(day).toLocaleDateString("en-GB", {timeZone:"UTC", ...options});
export const weekOfDay = day => Math.floor(day / 7);
export const dayOfWeek = day => ((day % 7) + 7) % 7;
export const dayOfMinute = minute => Math.floor(minute / 1440);
// Duty intervals include their start and exclude their finish, including at midnight.
export const lastDutyDay = end => Math.ceil(end / 1440) - 1;
export function dutyDates(intervals) {
  const dates = new Set();
  for (const [start,end] of intervals)
    for (let day = dayOfMinute(start); day <= lastDutyDay(end); day++) dates.add(day);
  return dates;
}
export const validDay = day => Number.isInteger(day) && Number.isFinite(dateAt(day).getTime());
export const validWeek = week => Number.isInteger(week) && validDay(week * 7) && validDay(week * 7 + 6);

export function londonDay(stamp = Date.now()) {
  const date = new Date(stamp);
  const parts = londonDate.formatToParts(Number.isFinite(date.getTime()) ? date : new Date());
  const civil = Object.fromEntries(parts.map(({type,value}) => [type,value]));
  return rotaDateInput(civil.year.padStart(4,"0") + "-" + civil.month + "-" + civil.day);
}
export const currentWeek = () => weekOfDay(londonDay());
function queryWeekNumber(value) {
  return /^-?\d+$/.test(value) ? Number(value) : NaN;
}
export function weekFromQuery(value) {
  const week=queryWeekNumber(value);
  return validWeek(week) ? week : currentWeek();
}
export function requiredPlannerWeek(value) {
  const week=queryWeekNumber(value);
  if (Number.isNaN(week)) throw Object.assign(Error("Unknown week."),{status:400});
  if (!validWeek(week)) throw Error("Choose a valid rota week.");
  return week;
}

export const minuteOfDay = minute => ((minute % 1440) + 1440) % 1440;
export function clock(minute) {
  const time = minuteOfDay(minute);
  return String(Math.floor(time / 60)).padStart(2,"0") + ":" + String(time % 60).padStart(2,"0");
}
export function shiftTimeRange([start,end]) {
  return clock(start)+"–"+clock(end)+(end < start ? " · Next day" : "");
}
export const wholeMinutesFromHours = hours => Math.round(hours * 60);

// Entries are appended in save order. At the same effective date, the latest applicable save wins.
export function latestEffective(records, asOf, field = "day", applies) {
  let latest;
  for (const record of records ?? []) {
    const from = record[field];
    if (from <= asOf && (!latest || from >= latest[field]) && (!applies || applies(record))) latest = record;
  }
  return latest;
}
