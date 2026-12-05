const auditColumns = ["id","stamp","actor","action","outcome","type","record","people","names","first","last","spans","operation","changes","scope","related","lastUnlock","source","target","count","explanation","attemptedUsername","kind","verb","priorDay","route","status"];
function csvLine(values) {
  return values.map(value=>{
    let text = typeof value==="object" && value!==null ? JSON.stringify(value) : String(value ?? "");
    if (/^\s*[=+@-]/.test(text)) text="'"+text;
    return '"'+text.replaceAll('"','""')+'"';
  }).join(",");
}
export const auditCsvHeader = csvLine(auditColumns);
export function auditCsvRow(event) {
  return csvLine(auditColumns.map(key=>event[key]));
}
export function auditCsv(rows) {
  return [auditCsvHeader,...rows.map(auditCsvRow)].join("\r\n");
}
