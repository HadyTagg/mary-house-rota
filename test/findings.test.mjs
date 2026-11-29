import test from "node:test";
import assert from "node:assert/strict";
import {emptyRota} from "../seed.mjs";
import {applyDecision,staffing,dayAssignments,payReport,saveMetadata,alignLeaveAttendance,plannerWeekHours} from "../public/core.js";
import {publishedWeek} from "../published.mjs";
import {auditChanges,auditSnapshot,auditSpans} from "../public/audit-model.js";

const manager="fictional.manager", role="Registered nurse";
function decide(d,input) {
  return applyDecision(d,{...input,rev:d.ledger.rev},manager,"2026-11-18T09:00:00Z");
}
function fixture() {
  const d=emptyRota();
  decide(d,{type:"profile",name:"Quinn Test",role,contract:420,payRef:"TEST-01",sex:"Not recorded"});
  return d;
}
function shift(d,day=0,start=450,end=870) {
  const s={id:"s"+d.shifts.length,person:d.people[0].id,kind:"Early",parts:[[start,end]],day,credit:(end-start+1440)%1440,status:"Confirmed",rev:1};
  saveMetadata(d,s,null,{},manager);
  d.shifts.push(s);
  return s;
}
function care(d,s,start,end) {
  decide(d,{type:"actual",id:s.id,category:"Care worked",minutes:end-start,start,end,reason:"Timed attendance"});
}
function session(d,day,start,end,context="auto",id) {
  decide(d,{type:"session",id,day,start,end,context,title:"Fictional workshop",mode:"timed",people:[d.people[0].id]});
  return d.sessions.at(-1).id;
}
function attend(d,id,mode="full",extra={}) {
  decide(d,{type:"attendance",session:id,person:d.people[0].id,attendanceMode:mode,...extra});
}
const issue=d=>decide(d,{type:"publish",week:0,reason:"Fictional rehearsal"});
const sign=(d,extra)=>decide(d,{type:"close",start:0,weeks:4,...extra});
const firstRow=d=>payReport(d,4)[0].rows[0];
const cell=d=>publishedWeek(d,0).groups[0].staff[0].days[0];

test("MHR-001 time off subtracts from actual care, with independent cancellation and issued history",()=>{
  const d=fixture(), s=shift(d);
  decide(d,{type:"target",band:"Early",day:0,counts:{[role]:1}});
  care(d,s,630,870);
  issue(d);
  const original=structuredClone(d.ledger.publications[0]);
  decide(d,{type:"booking",category:"Annual leave",person:s.person,rows:[{day:0,shift:s.id,start:750,end:870}]});
  const row=firstRow(d);
  assert.deepEqual([row["Care worked"],row["Annual leave"]],[120,120]);
  assert.deepEqual(dayAssignments(d,0)[0].available,[[630,750]]);
  assert.deepEqual(staffing(d,0).filter(g=>g.day===0).map(g=>[g.start,g.end]),[[450,630],[750,870]]);
  issue(d);
  assert.equal(cell(d)[0].time,"10:30–12:30");
  assert.deepEqual(d.ledger.publications[0],original);
  const legacy=structuredClone(d); const old=legacy.ledger.actuals[0];
  delete old.intervals;delete old.reconciledLeave;old.minutes=240;
  assert.equal(alignLeaveAttendance(legacy.ledger,legacy.shifts),1);
  assert.equal(alignLeaveAttendance(legacy.ledger,legacy.shifts),0);
  assert.equal(firstRow(legacy)["Care worked"],120);
  decide(d,{type:"booking",id:d.ledger.bookings[0].id,rows:[]});
  assert.deepEqual(dayAssignments(d,0)[0].available,[[630,870]]);
  assert.equal(firstRow(d)["Annual leave"],0);
});

test("MHR-002 a payroll assumption never establishes RN cover",()=>{
  const d=fixture(),s=shift(d);
  const profile={type:"profile",person:s.person,name:"Quinn Test",sex:"Not recorded",roleDay:0};
  decide(d,{type:"target",day:0,band:"Early",counts:{[role]:1}});
  decide(d,{...profile,role:"Support worker"});
  const check=()=>{
    const details=[];const g=staffing(d,0,row=>details.push(row)).find(g=>g.day===0);
    assert.deepEqual([g.have,g.need,g.start,g.end],[0,1,450,870]);
    assert.deepEqual(details.find(g=>g.day===0).counted,[]);
    assert.equal(firstRow(d)["Care worked"],420);
  };
  check();sign(d);check();
  decide(d,{type:"unlock",weeks:4,version:1,reason:"Fictional review"});check();
  sign(d,{resignVersion:1});check();
  decide(d,{type:"unlock",weeks:4,version:2,reason:"Correct role"});
  decide(d,{...profile,role});assert.ok(!staffing(d,0).some(g=>g.day===0));
});

test("MHR-003A attendance retained on the original date reserves that hour; legacy duplicate blocks sign-off",()=>{
  const d=fixture(),id=session(d,0,600,660);attend(d,id);
  session(d,1,600,660,"auto",id);attend(d,id,"full",{keepDate:true});
  assert.throws(()=>session(d,0,600,660),/interval/);
  const bad=structuredClone(d), duplicate={...bad.sessions[0],id:"legacy",day:0};
  bad.sessions.push(duplicate);
  bad.ledger.attendance["legacy-"+d.people[0].id]=structuredClone(d.ledger.attendance[id+"-"+d.people[0].id]);
  assert.throws(()=>sign(bad),/overlapping attendance/);
  sign(d);assert.equal(d.ledger.closed.report[0].total["Training attended"],60);
});

test("MHR-003B separate learning and extended care cannot claim the same time",()=>{
  const d=fixture(),s=shift(d),id=session(d,0,870,930,"separate");attend(d,id);
  assert.throws(()=>care(d,s,450,930),/separate training/);
  care(d,s,450,870);sign(d);
  const row=d.ledger.closed.report[0].rows[0];
  assert.deepEqual([row["Care worked"],row["Training paid"],row.Overtime],[420,60,60]);
  assert.equal(plannerWeekHours(d,0).get(s.person).total,480);
});

test("MHR-004 generic adjustments cannot replace either kind of independent leave credit",()=>{
  const d=fixture(),s=shift(d);
  for(const row of [{day:1,leave:420},{day:0,creditShift:s.id,leave:420}]) {
    decide(d,{type:"booking",person:s.person,category:"Annual leave",rows:[row]});
    const b=d.ledger.bookings.at(-1);
    assert.throws(()=>decide(d,{type:"actual",id:b.rows[0].key,category:"Care worked",minutes:0,reason:"Test"}),/linked absence/);
    decide(d,{type:"booking",id:b.id,rows:[{...row,leave:210}]});
  }
  assert.deepEqual([firstRow(d)["Annual leave"],firstRow(d)["Care worked"]],[420,420]);
});

test("MHR-005 issued activities use resolved attendance without disclosing the absence",()=>{
  const d=fixture();shift(d,0,540,600);const id=session(d,0,540,600);
  issue(d);const first=structuredClone(d.ledger.publications[0]);
  assert.equal(cell(d).find(e=>e.kind==="Training").status,"Booked");
  attend(d,id,"absent");issue(d);
  assert.deepEqual(cell(d),[{kind:"Early",time:"09:00–10:00"}]);
  attend(d,id,"partial",{attendStart:555,attendEnd:585});issue(d);
  assert.deepEqual(cell(d).map(e=>[e.kind,e.time]),[["Early","09:00–09:15 / 09:45–10:00"],["Training","09:15–09:45"]]);
  assert.equal(cell(d)[1].status,"Attended");assert.deepEqual(d.ledger.publications[0],first);
});

test("MHR-007 audit scopes retain disjoint dates and actual occupied civil days including week zero",()=>{
  const d=fixture(),s=shift(d,5,1230,480),old=auditSnapshot(d);s.day=15;
  const event=auditChanges(old,auditSnapshot(d),"Edit shift","fixture")[0];
  assert.deepEqual(event.spans,[[5,6],[15,16]]);
  assert.deepEqual(auditSpans({type:"shift",first:5,changes:{parts:{after:[[1230,0]]}}}),[[5,5]]);
  decide(d,{type:"close",start:-4,weeks:0});decide(d,{type:"unlock",weeks:0,version:1,reason:"Fictional review"});
  assert.deepEqual(auditSnapshot(d).get("payroll unlock/-4/1").spans,[[-28,-1]]);
});

test("MHR-007/008 PostgreSQL indexes legacy scopes without changing events; failed consequential audit rolls back both records",async()=>{
  const {database}=await import("../db.mjs");
  const {initAudit,auditQuery}=await import("../audit.mjs");
  const {mkdtemp,rm}=await import("node:fs/promises");
  const {tmpdir}=await import("node:os");
  const dir=await mkdtemp(tmpdir()+"/mh-findings-");
  const vars=["ROTA_DATA","ROTA_PG_PORT","DATABASE_URL"];
  const previous=vars.map(k=>process.env[k]);
  process.env.ROTA_DATA=dir;process.env.ROTA_PG_PORT="55486";delete process.env.DATABASE_URL;
  let db;
  try {
    db=await database();
    const person=(await db.read()).people[0].id;
    const shift=await db.save({person,day:0,kind:"Early",parts:[[450,870]]},manager);
    await db.decision({type:"actual",id:shift.id,rev:(await db.read()).ledger.rev,category:"Care worked",start:450,end:870,minutes:420,reason:"Test"},manager);
    await db.pool.query(`CREATE FUNCTION fail_review_event() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.event->>'action'='Edit shift' AND NEW.event->>'type'='outcome' THEN RAISE EXCEPTION 'test failure'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER fail_review_event BEFORE INSERT ON mh_history FOR EACH ROW EXECUTE FUNCTION fail_review_event()`);
    const confirmedShift=(await db.read()).shifts[0];
    await assert.rejects(()=>db.save({...confirmedShift,parts:[[450,810]]},manager),/test failure/);
    const after=await db.read();
    assert.deepEqual(after.shifts[0].parts,[[450,870]]);assert.equal(after.ledger.actuals[0].review,false);
    assert.equal((await db.pool.query("SELECT 1 FROM mh_history WHERE event->>'action'='Edit shift'")).rowCount,0);
    const legacy=[{type:"payroll unlock",action:"unlock",first:-28,last:null,changes:{weeks:{after:0}}},
      {type:"shift",record:"history-fixture",first:-2,last:-2,action:"Add shift",changes:{parts:{after:[[1230,480]]}}},
      {type:"shift",record:"history-fixture",priorDay:-2,first:7,last:7,action:"Edit shift",changes:{day:{before:-2,after:7}}}];
    const ids=[];
    for(const e of legacy) ids.push((await db.pool.query("INSERT INTO mh_history(event) VALUES($1) RETURNING id",[JSON.stringify({...e,outcome:"completed"})])).rows[0].id);
    await db.tx(initAudit);
    const search=input=>db.tx(c=>auditQuery(c,input,null));
    assert.deepEqual((await search({q:"fixture HISTORY",action:"Edit shift"})).rows.map(r=>r.id),[ids[2]]);
    assert.deepEqual((await search({q:"fixt",action:"Edit shift"})).rows,[]);
    const restored=(await search({id:ids[2]})).rows[0];
    assert.deepEqual(restored.spans,[[-2,-1],[7,8]]);assert.equal(restored.lastUnlock,ids[0]);
    assert.equal((await search({id:ids[0]})).rows[0].last,-1);
    assert.equal((await db.pool.query("SELECT event FROM mh_history WHERE id=$1",[ids[0]])).rows[0].event.last,null);
  } finally {
    if(db) await db.close();
    await rm(dir,{recursive:true,force:true});
    vars.forEach((k,i)=>{if(previous[i]===undefined) delete process.env[k];else process.env[k]=previous[i];});
  }
});

test("MHR-005 a pre-fix staff issue retains its original training display after republication",()=>{
  const d=fixture();shift(d,0,540,600);const id=session(d,0,540,600);
  attend(d,id,"absent");issue(d);
  const previous=d.ledger.publications[0];
  previous.intervalsVersion=3;
  previous.sessions=structuredClone(d.sessions);
  const asIssued=publishedWeek(d,0);
  assert.ok(asIssued.groups[0].staff[0].days[0].some(e=>e.kind==="Training" && !e.status));
  issue(d);assert.equal(cell(d).length,1);
  const history={...d,ledger:{...d.ledger,publications:[previous]}};
  assert.deepEqual(publishedWeek(history,0),asIssued);
});
