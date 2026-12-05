import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,rm} from "node:fs/promises";
import path from "node:path";
import {PassThrough} from "node:stream";
import {sendAuditDownload} from "../audit-download.mjs";
import {tmpdir} from "node:os";
import {database} from "../db.mjs";
import {appendAudit,auditQuery,beginAuditExport,auditExportBatches,backfillAuditBatch} from "../audit.mjs";
import {auditCsv} from "../public/audit-csv.js";
import {auditChanges,auditSnapshot,rejectedAgencyScope} from "../public/audit-model.js";
import {demoRota} from "../seed.mjs";

test("Search receipts freeze visibility across late commits, page changes and complete exports",async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),"mh-audit-history-"));
  const keys=["DATABASE_URL","ROTA_DATA","ROTA_PG_PORT"],saved=keys.map(k=>process.env[k]);
  delete process.env.DATABASE_URL;
  process.env.ROTA_DATA=dir;process.env.ROTA_PG_PORT="55497";
  const actor={account_id:crypto.randomUUID(),username:"audit.manager",label:"Audit Manager",access:"Manager"};
  const event={type:"shift",action:"Edit shift",operation:"fixture-group",people:["P-1"],names:["100%_Example"],changes:{name:{before:null,after:"=formula"}}};
  let db,writer;
  try {
    db=await database();
    const query=fields=>db.tx(c=>auditQuery(c,fields,actor));
    await db.tx(async c=>{
      for (let i=0;i<29;i++) await appendAudit(c,actor,event);
    });
    writer=await db.pool.connect();
    await writer.query("BEGIN");
    const late=await appendAudit(writer,actor,event);
    await db.tx(c=>appendAudit(c,actor,event));
    const first=await query({person:"%_",area:"Rota",summary:true,overview:true,withChanges:"yes"});
    assert.equal(first.rows.length,25);assert.equal(first.more,true);
    assert.ok(first.rows.every(e=>!e.changes));
    assert.equal(first.overview.find(e=>e.outcome==="completed").id,first.rows[0].id);
    await writer.query("COMMIT");writer.release();writer=null;
    const frozen={snapshotId:first.searchId,anchor:first.anchor};
    const second=await query({...frozen,person:"%_",area:"Rota",withChanges:"yes",before:first.rows.at(-1).id});
    assert.equal(second.rows.length,5);
    assert.equal((await query({...frozen,id:late})).rows.length,0);
    assert.equal((await query({id:late})).rows[0].id,late);
    assert.deepEqual((await query({person:"%_No match"})).rows,[]);

    const job=await db.tx(c=>beginAuditExport(c,{},actor,second.searchId));
    const rows=await db.tx(async c=>{
      const entries=[];
      for await (const batch of auditExportBatches(c,job)) entries.push(...batch);
      return entries;
    });
    assert.deepEqual(rows.map(r=>r.id),[...first.rows,...second.rows].map(r=>r.id));
    assert.equal(auditCsv([{action:"=formula",names:['A,"B"']}]).split("\r\n")[1].includes('"\'=formula"'),true);
    const stranger={...actor,account_id:crypto.randomUUID()};
    await assert.rejects(db.tx(c=>beginAuditExport(c,{},stranger,first.searchId)),/Run the search again/);
    await assert.rejects(query({id:"9223372036854775808"}),/valid event number/);

    // A client disconnects while the response is backpressured.
    const interrupted=new PassThrough({highWaterMark:1});
    interrupted.setHeader=()=>{};
    interrupted.once("readable",()=>interrupted.destroy());
    await sendAuditDownload(db,interrupted,()=>actor,{},first.searchId);
    const failure=await query({action:"Export audit CSV",outcome:"failed"});
    assert.equal(failure.rows[0].explanation,"Download interrupted");
    assert.equal(failure.rows[0].count,0);

    // Interrupt a historical index build between committed batches, then restart.
    const original=await db.pool.query(`INSERT INTO mh_history(event)
      SELECT jsonb_build_object('action','fixture upgrade','outcome','completed','first',n)
      FROM generate_series(1,515) n RETURNING id,event`);
    assert.equal(await db.tx(backfillAuditBatch),true);
    await db.close();db=await database();
    const linked=await db.pool.query(`SELECT h.id,h.event,s.spans FROM mh_history h JOIN mh_history_scope_v3 s USING(id)
      JOIN mh_history_words w USING(id) WHERE h.event->>'action'='fixture upgrade' ORDER BY h.id`);
    assert.equal(linked.rowCount,515);
    assert.deepEqual(linked.rows.map(({id,event})=>({id,event})),original.rows);
    assert.deepEqual(linked.rows.at(-1).spans,[[515,515]]);
    await assert.rejects(db.pool.query("UPDATE mh_history SET event=event WHERE id=$1",[late]),/append-only/);
  } finally {
    if (writer) {await writer.query("ROLLBACK");writer.release();}
    await db?.close();
    keys.forEach((k,i)=>{if (saved[i]===undefined) delete process.env[k];else process.env[k]=saved[i];});
    await rm(dir,{recursive:true,force:true});
  }
});

test("Agency history traces returning workers, moves and refusals without retaining draft text",()=>{
  const data=demoRota(),before=auditSnapshot(data);
  const booking={id:"agency-1",agency:"Agency A",workerId:"worker-1",name:"Casey Field",day:6,
    kind:"Night",role:"Chef",parts:[[1230,480]],status:"Confirmed"};
  data.ledger.agencyBookings=[booking];
  const event=auditChanges(before,auditSnapshot(data),"agencyBooking","group").find(e=>e.type==="agency booking");
  assert.deepEqual(event.people,["worker-1"]);
  assert.deepEqual(event.names,["Casey Field"]);
  const denial=rejectedAgencyScope(data,{...booking,name:"Unverified draft",type:"agencyBooking",day:14});
  assert.deepEqual(denial.spans,[[6,7],[14,15]]);
  assert.deepEqual(denial.names,["Casey Field"]);
  assert.equal(denial.record,"agency-1");
  assert.ok(!JSON.stringify(denial).includes("Unverified draft"));

  data.ledger.agencyDirectory={agencies:[],workers:[{id:"new-worker",name:"Directory worker"}]};
  const firstBooking=rejectedAgencyScope(data,{type:"agencyBooking",workerId:"new-worker",name:"Draft name",day:15});
  assert.deepEqual(firstBooking.people,["new-worker"]);
  assert.deepEqual(firstBooking.names,["Directory worker"]);
});
