export function auditCsv(rows){
  const quote=x=>{let s=String(x??"");if(/^\s*[=+@-]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';};
  const cols=["id","stamp","actor","action","outcome","type","record","people","names","first","last","spans","operation","changes","scope","related","lastUnlock","source","target","count","explanation","attemptedUsername"];
  return [cols,...rows.map(r=>cols.map(k=>typeof r[k]==="object"?JSON.stringify(r[k]):r[k]))].map(row=>row.map(quote).join(",")).join("\r\n");
}
