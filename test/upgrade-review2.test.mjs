// Replay the reviewed source against throwaway PostgreSQL clusters, including its old search index.
import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtemp,rm,mkdir,symlink,access,realpath} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import {pathToFileURL,fileURLToPath} from "node:url";
import {database} from "../db.mjs";
import {periodReport,handoverRow} from "../public/core.js";
import {auditQuery} from "../audit.mjs";
const root=fileURLToPath(new URL("../",import.meta.url));

test("MHR-017 and MHR-019 historical PostgreSQL upgrades, restart, immutable scopes and unlock",async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),"mh-historical-"));
  const keys=["DATABASE_URL","ROTA_DATA","ROTA_PG_PORT"],saved=keys.map(k=>process.env[k]);
  delete process.env.DATABASE_URL;process.env.ROTA_PG_PORT="55489";
  let db;
  try {
    let repository=root;
    try {await access(path.join(root,".git"));}
    catch {
      repository=path.join(dir,"history.git");
      execFileSync("git",["clone","-q","--bare",path.resolve(root,"../Mary_House_Rota_TEST.bundle"),repository]);
    }
    for (const [name,commit] of [["old","0ff76cdbbdfe36c869bb86cc6c63c54c9c6b280d"],["reviewed","9672a723356c708c33c6501af15d85b58f102b60"]]) {
      const dest=path.join(dir,name);await mkdir(dest);
      const source=execFileSync("git",["-C",repository,"archive",commit],{maxBuffer:5e6});
      execFileSync("tar",["-xf","-","-C",dest],{input:source});
      await symlink(await realpath(path.join(root,"node_modules")),path.join(dest,"node_modules"),"dir");
    }
    const old=await import(pathToFileURL(path.join(dir,"old/db.mjs")));
    const reviewed=await import(pathToFileURL(path.join(dir,"reviewed/db.mjs")));
    const decide=async(type,fields)=>db.decision({type,...fields,rev:(await db.read()).ledger.rev},"quinn.manager");
    for (const intermediate of [false,true]) {
      process.env.ROTA_DATA=path.join(dir,intermediate?"via-reviewed":"direct");
      db=await old.database();
      for (const day of [0,28]) {
        const s=await db.save({day,person:"MH001",kind:"Early",parts:[[450,870]]},"quinn.manager");
        await decide("actual",{id:s.id,category:"Care worked",minutes:240,start:630,end:870,extraPaid:60,extraReason:"Fictional authorised credit",reason:"Late start"});
        await decide("booking",{category:"Annual leave",person:s.person,rows:[{day,shift:s.id,start:750,end:870}]});
      }
      await decide("close",{start:4,weeks:8});
      const frozen=(await db.read()).ledger.closed;
      assert.equal(frozen.report[0].total["Exceptional paid credit"],0);
      await db.close();
      if(intermediate) {
        db=await reviewed.database();
        assert.equal((await db.read()).ledger.actuals.find(a=>a.day===0).extraPaid,undefined);
        await db.close();
      }
      db=await database();
      async function check(week) {
        const d=await db.read(),p=periodReport(d,week,week+4).find(p=>p.id==="MH001");
        const t=p.total;
        assert.deepEqual([t["Care worked"],t["Annual leave"],t["Exceptional paid credit"],handoverRow(t)["Total hours"]],[120,120,60,300]);
        assert.equal(d.ledger.actuals.find(a=>a.day===week*7).extraReason,"Fictional authorised credit");
      }
      await check(0);await db.close();db=await database();await check(0);
      assert.deepEqual((await db.read()).ledger.closed,frozen);
      await decide("unlock",{weeks:8,version:1,reason:"Fictional late adjustment"});await check(4);
      await decide("close",{start:4,weeks:8,resignVersion:1});
      assert.deepEqual((await db.read()).ledger.periods[0],frozen);
      assert.equal((await db.read()).ledger.closed.report[0].total["Exceptional paid credit"],60);
      await db.close();db=null;
    }
    process.env.ROTA_DATA=path.join(dir,"civil-dates");
    db=await reviewed.database();
    const night=await db.save({day:6,person:"MH001",kind:"Night",parts:[[1230,480]]},"quinn.manager");
    await decide("booking",{person:night.person,category:"Sick leave",rows:[{day:6,shift:night.id,start:240,end:480}]});
    const raw=async()=> (await db.pool.query("SELECT id,event,stamp FROM mh_history WHERE event->>'action'='booking' ORDER BY id")).rows;
    const events=await raw();
    const oldIndex=await db.pool.query("SELECT id FROM mh_history_scope WHERE days @> 7");
    assert.ok(events.filter(e=>["leave","outcome"].includes(e.event.type)).every(e=>!oldIndex.rows.some(x=>x.id===e.id)));
    await db.close();db=await database();
    const search=(date,filters={})=>db.tx(c=>auditQuery(c,{person:"MH001",action:"booking",first:date,last:date,...filters},null));
    const monday=await search("2026-12-07"),ex=await search("2026-12-07",{export:true});
    assert.deepEqual(monday.rows.map(e=>e.type).sort(),["leave","outcome"]);
    assert.deepEqual(monday.rows.map(e=>e.id),ex.rows.map(e=>e.id));
    assert.deepEqual((await search("2026-12-08")).rows,[]);
    assert.deepEqual(await raw(),events);
    await db.close();db=await database();
    assert.deepEqual((await search("2026-12-07")).rows.map(e=>e.id),ex.rows.map(e=>e.id));
  } finally {
    if(db) await db.close();
    keys.forEach((k,i)=>{if(saved[i]===undefined) delete process.env[k];else process.env[k]=saved[i];});
    await rm(dir,{recursive:true,force:true});
  }
});
