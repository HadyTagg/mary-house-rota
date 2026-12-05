import {once} from "node:events";
import {appendAudit,auditExportBatches,beginAuditExport} from "./audit.mjs";
import {auditCsvHeader,auditCsvRow} from "./public/audit-csv.js";

export async function sendAuditDownload(db,res,guard,input,searchId) {
 const csv=searchId!==undefined;
 let actor;
 const job=await db.tx(async c=>{
   actor=await guard(c);
   return beginAuditExport(c,input,actor,searchId);
 });
 const closed=new AbortController();
 const abort=()=>closed.abort();
 res.once("close",abort);
 let count=0;
 async function write(text) {
   if (res.destroyed) throw Error("Download interrupted.");
   if (!res.write(text)) await once(res,"drain",{signal:closed.signal});
 }
 try {
   await db.tx(async c=>{
     let started=false;
     async function start() {
       res.setHeader("Content-Type",csv ? "text/csv; charset=utf-8" : "application/json");
       if (csv) res.setHeader("Content-Disposition",'attachment; filename="Mary-House-audit.csv"');
       await write(csv ? "\uFEFF"+auditCsvHeader : '{"rows":[');
       started=true;
     }
     for await (const batch of auditExportBatches(c,job)) {
       if (!started) await start();
       await write(csv ? "\r\n"+batch.map(auditCsvRow).join("\r\n") : (count ? "," : "")+batch.map(row=>JSON.stringify(row)).join(","));
       count+=batch.length;
     }
     if (!started) await start();
     await appendAudit(c,actor,{action:"Export audit CSV",operation:job.operation,scope:job.filters,count});
   });
   res.end(csv ? "" : '],"more":false,"anchor":'+JSON.stringify(job.anchor)+',"coverage":'+JSON.stringify(job.coverage)+'}');
 } catch (error) {
   await db.tx(c=>appendAudit(c,actor,{action:"Export audit CSV",operation:job.operation,scope:job.filters,
     outcome:"failed",explanation:"Download interrupted",count}));
   if (res.headersSent || res.destroyed) res.destroy();
   else throw error;
 } finally {
   res.removeListener("close",abort);
 }
}
