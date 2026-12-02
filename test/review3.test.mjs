import test from "node:test";
import assert from "node:assert/strict";
import {emptyRota} from "../seed.mjs";
import {applyDecision,actualGridDay,coverRanges,validate,saveMetadata,periodReport,dayAssignments,assignedRole,staffing} from "../public/core.js";
import {publishedWeek} from "../published.mjs";
import {auditChanges,auditSnapshot} from "../public/audit-model.js";

const person="MH-2",rn="Registered nurse",sw="Support worker";
function decide(d,type,fields={}) {
  applyDecision(d,{...fields,type,rev:d.ledger.rev},"test.manager","2026-11-19T09:00:00Z");
}
function fixture() {
  const d=emptyRota();
  decide(d,"profile",{name:"Wren Example",sex:"Not recorded",role:rn,payRef:"WREN",contract:420});
  assert.equal(d.people[0].id,person);
  return d;
}
function shift(d,day=0,parts=[[450,870]],kind="Early") {
  const s={id:crypto.randomUUID(),person,day,parts,kind,credit:(parts[0][1]-parts[0][0]+1440)%1440,status:"Confirmed",reason:"",rev:1};
  validate(d,s);saveMetadata(d,s,null,{},"test.manager");d.shifts.push(s);return s;
}
const entry=(d,s)=>d.ledger.actuals.find(a=>a.id===s.id);
function absence(d,s,category,start,end,extra={},id) {
  decide(d,"booking",{id,person,category,rows:[{day:s.day,shift:s.id,start,end,...extra}]});
}
const actual=(d,s,extra)=>decide(d,"actual",{id:s.id,category:"Care worked",reason:"Test correction",...extra});
const session=(d,start,end,extra={})=>decide(d,"session",{day:0,people:[person],title:"Fictional workshop",context:"separate",mode:"timed",start,end,...extra});
const att=(d,id,mode,extra={})=>decide(d,"attendance",{session:id,person,attendanceMode:mode,...extra});
const archive=(d,id,flag)=>decide(d,"role",{id,name:id,archived:flag});
const publish=(d,week)=>decide(d,"publish",{week,reason:"Test issue"});
const report=d=>periodReport(d,0,4)[0].total;

test("MHR-021 departures end extended attendance; bounded sickness and undo preserve actuals",()=>{
  for(const route of ["planner","payroll","bounded"]) {
    const d=fixture(),s=shift(d);
    actual(d,s,{start:630,end:930,minutes:300,extraPaid:60,extraReason:"Independent credit"});
    const before=structuredClone(entry(d,s));
    if(route==="payroll") decide(d,"departure",{id:s.id,finish:750,worked:120,leave:120,category:"Sick leave",reason:"Sick"});
    else absence(d,s,"Sick leave",750,870,{departure:route==="planner"});
    assert.deepEqual(coverRanges(s,entry(d,s)),route==="bounded"?[[630,750],[870,930]]:[[630,750]]);
    assert.equal(report(d)["Care worked"],route==="bounded"?180:120);
    assert.equal(report(d)["Sick leave"],120);assert.equal(report(d)["Exceptional paid credit"],60);
    decide(d,route==="payroll"?"clearSickness":"booking",route==="payroll"?{id:s.id,reason:"Undo"}:{id:d.ledger.bookings[0].id,rows:[]});
    assert.deepEqual(entry(d,s),before);
  }
});

test("MHR-022 rejecting conflicting restoration preserves outcomes; resolving the conflict allows save",()=>{
  const d=fixture(),s=shift(d);
  actual(d,s,{category:"Annual leave",minutes:420});const pickup=shift(d);
  const departure={id:s.id,finish:660,worked:210,leave:210,category:"Sick leave",reason:"Test"};
  let before=structuredClone(d);
  assert.throws(()=>decide(d,"departure",departure),e=>[s.id,pickup.id].every(id=>e.message.includes(id)));
  assert.deepEqual(d,before);assert.equal(report(d)["Care worked"],420);
  decide(d,"withdraw",{id:pickup.id,reason:"Resolve overlap"});decide(d,"departure",departure);
  const b=fixture(),early=shift(b);absence(b,early,"Annual leave",600,660);const id=b.ledger.bookings[0].id;
  session(b,600,660);const training=b.sessions[0].id;att(b,training,"full");
  before=structuredClone(b);
  for (const rows of [[],[{day:0,shift:early.id,start:615,end:660}]]) {
    assert.throws(()=>decide(b,"booking",{id,rows}),/Fictional workshop/);assert.deepEqual(b,before);
  }
  assert.equal(report(b)["Care worked"],360);att(b,training,"absent");
  decide(b,"booking",{id,rows:[]});assert.equal(report(b)["Care worked"],420);
});

test("MHR-023 composite civil dates survive edits and cancellation, earlier issue remains as issued",()=>{
  const d=fixture(),s=shift(d,6,[[1230,480]],"Night");
  actual(d,s,{actualDay:7,start:480,end:540,minutes:60});
  for(const category of ["Annual leave","Sick leave"]) {
    absence(d,s,category,1320,1380);
    const booking=d.ledger.bookings[0].id;
    for (const start of [1320,1335]) {
      absence(d,s,category,start,1380,{},booking);assert.equal(actualGridDay(s,entry(d,s)),7);
      assert.deepEqual(dayAssignments(d,7)[0].available,[[10560,10620]]);
      publish(d,0);publish(d,1);
      const cell=week=>publishedWeek(d,week).groups[0].staff[0].days[week?0:6];
      assert.match(cell(0)[0].time,/Mon 7 Dec 08:00–09:00/);
      assert.ok(cell(0)[0].time.includes("Unavailable "+(start===1320?"22:00":"22:15")+"–23:00"));
      assert.deepEqual(cell(1),[]);
      const old=structuredClone(d);
      for(const issue of old.ledger.publications) {
        issue.intervalsVersion=5;
        for(const record of issue.absences)delete record.actualDay;
      }
      const issued=structuredClone(old.ledger.publications);
      assert.equal(publishedWeek(old,0).groups[0].staff[0].days[6][0].time,"08:00–09:00");
      assert.deepEqual(publishedWeek(old,1).groups[0].staff[0].days[0],[]);
      assert.deepEqual(old.ledger.publications,issued);
      assert.equal(periodReport(d,0,1)[0].total["Care worked"],60);assert.equal(periodReport(d,1,2)[0].total["Care worked"],0);
    }
    decide(d,"booking",{id:booking,rows:[]});assert.equal(actualGridDay(s,entry(d,s)),7);
  }
});

test("MHR-024 allocate, move and copy use destination role; historical role retained",()=>{
  const d=fixture(),original=shift(d);
  decide(d,"profile",{person,name:"Wren Example",sex:"Not recorded",role:sw,roleDay:7});
  decide(d,"target",{band:"Early",day:1,counts:{[rn]:1}});
  archive(d,rn,true);assert.throws(()=>shift(d,1),/archived/);
  assert.ok(staffing(d,0).some(g=>g.day===1&&g.role===rn&&g.have===0));
  archive(d,rn,false);archive(d,sw,true);const valid=shift(d,1);
  assert.equal(assignedRole(d,valid),rn);assert.ok(!staffing(d,0).some(g=>g.day===1&&g.role===rn));
  const moved={...valid,day:8};assert.throws(()=>validate(d,moved),/archived/);
  assert.throws(()=>decide(d,"copyWeek",{week:0,to:1}),/archived/);
  archive(d,sw,false);validate(d,moved);saveMetadata(d,moved,valid,{},"test.manager");
  d.shifts=d.shifts.filter(s=>s.id!==valid.id).concat(moved);
  decide(d,"copyWeek",{week:0,to:2});
  assert.equal(assignedRole(d,original),rn);assert.equal(assignedRole(d,moved),sw);assert.equal(assignedRole(d,d.shifts.at(-1)),sw);
});

test("MHR-025 edits inherit explicit and legacy contexts, real changes appear in audit",()=>{
  for (const context of ["separate","on",undefined]) {
    const d=fixture();if(context==="on")shift(d);
    session(d,540,600,{context});const s=d.sessions[0];
    if(context===undefined)delete s.context;
    const before=auditSnapshot(d);
    decide(d,"session",{...s,title:"New title"});
    assert.equal(d.sessions[0].context,context);
    assert.equal(auditChanges(before,auditSnapshot(d),"session","fixture")[0].changes.context,undefined);
    if(context==="separate")assert.throws(()=>shift(d),/training/);
    const prior=auditSnapshot(d);
    decide(d,"session",{...d.sessions[0],context:"auto"});
    const event=auditChanges(prior,auditSnapshot(d),"session","fixture")[0];
    assert.deepEqual(event.changes.context,{before:context??null,after:"auto"});
    assert.deepEqual(event.people,[person]);
  }
});

test("MHR-026 training reservations use pending, absent and partial effective intervals",()=>{
  for (const mode of ["absent","partial"]) {
    const d=fixture();shift(d);const train=(s,e)=>session(d,s,e,{context:"on"});
    train(540,600);const id=d.sessions[0].id;assert.throws(()=>train(540,600),/training/);
    att(d,id,mode,mode==="partial"?{attendStart:555,attendEnd:585}:{});
    if(mode==="partial") {
      train(540,555);train(585,600);assert.throws(()=>train(570,580),/training/);
    } else train(540,600);
    d.sessions.filter(s=>s.id!==id).forEach(s=>att(d,s.id,"full"));
    assert.equal(report(d)["Training paid"],60);assert.equal(report(d)["Care worked"],360);
    assert.deepEqual(dayAssignments(d,0)[0].available,[[450,540],[600,870]]);
  }
});

test("MHR-029 first rename or archive changes exactly one effective role, then a new role is created",()=>{
  for(const archived of [true,false]) {
    const d=fixture();let previous=auditSnapshot(d);
    decide(d,"role",{id:rn,name:archived?rn:"Registered Practitioner",archived});
    let events=auditChanges(previous,auditSnapshot(d),"role","fixture");
    assert.equal(events.length,1);assert.equal(events[0].verb,"changed");
    assert.deepEqual(events[0].changes[archived?"archived":"name"],archived?{before:false,after:true}:{before:"Registered Nurse",after:"Registered Practitioner"});
    previous=auditSnapshot(d);decide(d,"role",{name:"Example Tutor"});
    events=auditChanges(previous,auditSnapshot(d),"role","second");
    assert.equal(events.length,1);assert.equal(events[0].verb,"created");
  }
});

test("MHR-021 legacy confirmed departure repairs once; an ambiguous older planner record requires a manager",async()=>{
  const {alignLeaveAttendance}=await import("../public/core.js");
  for (const planner of [false,true]) {
    const d=fixture(),s=shift(d);actual(d,s,{start:630,end:930,minutes:300,extraPaid:60,extraReason:"Independent credit"});
    if (planner) {
      absence(d,s,"Sick leave",750,870,{departure:false});delete d.ledger.bookings[0].rows[0].departure;
    } else {
      decide(d,"departure",{id:s.id,finish:750,worked:120,leave:120,category:"Sick leave",reason:"Test"});
      Object.assign(entry(d,s),{minutes:180,intervals:[[630,750],[870,930]]});
    }
    assert.equal(alignLeaveAttendance(d.ledger,d.shifts),1);assert.equal(alignLeaveAttendance(d.ledger,d.shifts),0);
    if(planner) {
      assert.throws(()=>decide(d,"close",{start:0,weeks:4}),/Resolve attendance/);
      absence(d,s,"Sick leave",750,870,{departure:true},d.ledger.bookings[0].id);
    }
    assert.equal(report(d)["Care worked"],120);assert.equal(report(d)["Exceptional paid credit"],60);
  }
});

test("MHR-027 and MHR-029 PostgreSQL receipts survive retry and restart; first rename produces one change",async()=>{
  const {database}=await import("../db.mjs"), {auditQuery}=await import("../audit.mjs");
  const {mkdtemp,rm}=await import("node:fs/promises"),{tmpdir}=await import("node:os"),{join}=await import("node:path");
  const dir=await mkdtemp(join(tmpdir(),"mh-decisions-")),keys=["DATABASE_URL","ROTA_DATA","ROTA_PG_PORT"];
  const env=keys.map(k=>process.env[k]);
  delete process.env.DATABASE_URL;process.env.ROTA_DATA=dir;process.env.ROTA_PG_PORT="55491";
  let db;
  try {
    db=await database();
    const actor="test.manager", revision=async()=>(await db.read()).ledger.rev;
    await db.decision({type:"role",id:rn,name:"Example Nurse",rev:await revision()},actor);
    const roles=(await db.tx(c=>auditQuery(c,{action:"role",export:true},null))).rows;
    assert.equal(roles.length,1);assert.deepEqual(roles[0].changes.name,{before:"Registered Nurse",after:"Example Nurse"});
    const {auditCsv}=await import("../public/audit-csv.js");assert.match(auditCsv(roles),/Example Nurse/);
    const input={type:"publish",week:0,reason:"Fictional acceptance",rev:await revision(),operation:crypto.randomUUID()};
    const [a,b]=await Promise.all([db.decision(input,actor),db.decision(input,actor)]);
    assert.deepEqual(a,b);assert.equal(a.version,1);
    await assert.rejects(()=>db.decision({...input,week:1},actor),/different change/);
    await assert.rejects(()=>db.decision(input,"second.manager"),/Another manager/);
    await db.close();db=await database();assert.deepEqual(await db.decision(input,actor),a);
    const events=await db.tx(c=>auditQuery(c,{action:"publish",operation:input.operation,export:true},null));
    assert.equal(events.rows.filter(e=>e.type==="publication").length,1);
    const other={...input,week:1,operation:crypto.randomUUID(),rev:await revision()};
    await db.pool.query("CREATE FUNCTION reject_mh_receipt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Fixture failure'; END $$; CREATE TRIGGER reject_receipt BEFORE INSERT ON mh_decision_receipt FOR EACH ROW EXECUTE FUNCTION reject_mh_receipt()");
    await assert.rejects(()=>db.decision(other,actor),/Fixture failure/);
    assert.equal((await db.read()).ledger.publications.length,1);
    assert.equal((await db.tx(c=>auditQuery(c,{action:"publish",operation:other.operation,export:true},null))).rows.length,0);
    await db.pool.query("DROP TRIGGER reject_receipt ON mh_decision_receipt");assert.equal((await db.decision(other,actor)).version,2);
  } finally {
    if(db)await db.close();
    keys.forEach((k,i)=>{if(env[i]===undefined)delete process.env[k];else process.env[k]=env[i];});
    await rm(dir,{recursive:true,force:true});
  }
});
