// Rota dates are civil dates. Day zero is a Monday, and weeks can precede it.
export const epoch = "2026-11-30";
const epochMs = Date.parse(epoch + "T00:00:00Z");
const dayMs = 86400000;
const londonDate = new Intl.DateTimeFormat("en-CA", {
  timeZone:"Europe/London", year:"numeric", month:"2-digit", day:"2-digit",
});

export const dateAt = day => new Date(epochMs + day * dayMs);
export const dayFromDateInput = utcMilliseconds => (utcMilliseconds - epochMs) / dayMs;
export const isoDay = day => dateAt(day).toISOString().slice(0,10);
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
  return dayFromDateInput(Date.parse(civil.year + "-" + civil.month + "-" + civil.day + "T00:00:00Z"));
}
export const currentWeek = () => weekOfDay(londonDay());
export function weekFromQuery(value) {
  const week = Number(value);
  return /^-?\d+$/.test(value) && validWeek(week) ? week : currentWeek();
}

export const minuteOfDay = minute => ((minute % 1440) + 1440) % 1440;
export function clock(minute) {
  const time = minuteOfDay(minute);
  return String(Math.floor(time / 60)).padStart(2,"0") + ":" + String(time % 60).padStart(2,"0");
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
