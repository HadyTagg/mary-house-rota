// Opt-in PostgreSQL volume rehearsal. Always uses a new disposable local database.
import assert from "node:assert/strict";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import {database} from "../db.mjs";
import {auditQuery} from "../audit.mjs";
import {sendAuditDownload} from "../audit-download.mjs";
import {createServer,get} from "node:http";
import {createInterface} from "node:readline";
import {once} from "node:events";

const volume=Number(process.argv[2] ?? 2000000);
assert.ok(Number.isSafeInteger(volume) && volume>=1000);
delete process.env.DATABASE_URL;
process.env.ROTA_DATA=await mkdtemp(path.join(tmpdir(),"mh-audit-volume-"));
process.env.ROTA_PG_PORT ||= "55496";
let db,server;
async function measure(label,run) {
  const start=performance.now(),result=await run();
  console.log(label,Math.round(performance.now()-start)+" ms");
  return result;
}
try {
  db=await database();
  await measure("Populate "+volume+" indexed events",async()=>{
    for (let start=1; start<=volume; start+=10000) {
      await db.pool.query(`WITH added AS (
        INSERT INTO mh_history(stamp,event)
        SELECT timestamptz '2026-01-01 00:00Z'+i*interval '1 second',
          jsonb_build_object('action',CASE WHEN i%100=0 THEN 'Edit shift' ELSE 'View day' END,
            'outcome',CASE WHEN i%997=0 THEN 'blocked' WHEN i%2003=0 THEN 'failed' ELSE 'completed' END,
            'record','entry-'||(i%10000),'operation',md5(i::text)::uuid::text,
            'actor',jsonb_build_object('id','account-'||(i%17),'name','Manager '||(i%17)),
            'first',i%365,'people',jsonb_build_array('MH'||(i%50)),'names',jsonb_build_array('Staff '||(i%50))) ||
            CASE WHEN i%100=0 THEN '{"changes":{"status":{"before":"Requested","after":"Confirmed"}}}'::jsonb ELSE '{}'::jsonb END
        FROM generate_series($1::int,$2::int) i RETURNING id,event
      ), scopes AS (
        INSERT INTO mh_history_scope_v3(id,days,spans) SELECT id,int4multirange(int4range((event->>'first')::int,(event->>'first')::int,'[]')),
          jsonb_build_array(jsonb_build_array(event->'first',event->'first')) FROM added
      ) INSERT INTO mh_history_words SELECT id,regexp_split_to_array(lower(event::text),'[^[:alnum:]]+') FROM added`,
        [start,Math.min(start+9999,volume)]);
    }
    await db.pool.query("ANALYZE mh_history; ANALYZE mh_history_words; ANALYZE mh_history_scope_v3");
  });
  await db.close();
  db=await measure("Reopen after ingestion",()=>database());
  const actor={account_id:"volume-manager",username:"volume.manager",label:"Volume manager",access:"Manager"};
  const query=fields=>db.tx(c=>auditQuery(c,{summary:true,...fields},actor));
  const feed=await measure("First page and outcome overview",()=>query({overview:true}));
  assert.equal(feed.rows.length,25);
  assert.ok(feed.overview.every(e=>e.id || volume<2003));
  const deep=await measure("Page near start of history",()=>query({anchor:feed.anchor,before:"1000"}));
  assert.equal(deep.rows[0].id,"999");
  const filtered=await measure("Actor, staff and action filter",()=>query({person:"Staff 0",actor:"Manager 1",action:"Edit shift"}));
  assert.ok(filtered.rows.length>0);
  const term=await measure("Whole-word search",()=>query({q:"entry 990",anchor:feed.anchor}));
  assert.ok(term.rows.length>0);
  assert.ok(term.rows.every(e=>e.record==="entry-990"));
  const expected=Number((await db.pool.query("SELECT count(*) FROM mh_history WHERE id<=$1",[feed.anchor])).rows[0].count);
  let exported=0,bytes=0,peak=0,prior=BigInt(feed.anchor)+1n;
  server=createServer((req,res)=>sendAuditDownload(db,res,()=>actor,{},feed.searchId).catch(error=>res.destroy(error)));
  server.listen(0,"127.0.0.1");await once(server,"listening");
  await measure("Stream full CSV over HTTP",async()=>{
    const [response]=await once(get("http://127.0.0.1:"+server.address().port),"response");
    assert.equal(response.headers["content-type"],"text/csv; charset=utf-8");
    let header=true;
    for await (const line of createInterface({input:response,crlfDelay:Infinity})) {
      if (header) { assert.ok(line.startsWith('\uFEFF"id","stamp"'));header=false;continue; }
      const id=BigInt(line.slice(1,line.indexOf('"',1)));
      assert.ok(id<prior);
      prior=id;bytes+=Buffer.byteLength(line)+2;exported++;
      if (exported%4096===0) peak=Math.max(peak,process.memoryUsage.rss());
    }
    assert.ok(response.complete);
  });
  assert.equal(exported,expected);
  console.log(exported+" rows, "+Math.round(bytes/1048576)+" MiB CSV, peak Node RSS (sender and receiver) "+Math.round(peak/1048576)+" MiB");
} finally {
  if (server) await new Promise(resolve=>server.close(resolve));
  await db?.close();
  await rm(process.env.ROTA_DATA,{recursive:true,force:true});
}
