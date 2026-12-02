import test from "node:test";
import assert from "node:assert/strict";
import {demoRota} from "../seed.mjs";
import {applyDecision,checkStaffingReview,projectedShift,trainingToReconcile,trainingLockedPeriods} from "../public/core.js";
import {rejectedTrainingScope} from "../public/audit-model.js";

const person="MH001";
const change=(d,type,fields)=>applyDecision(d,{type,...fields,rev:d.ledger.rev},"fixture.manager","2026-11-20T20:00:00Z");
function add(d,id,pid,day,start,end,kind="Custom") {
  const s={id,person:pid,day,kind,parts:[[start,end]],credit:(end-start+1440)%1440,status:"Confirmed",rev:1};
  d.shifts.push(s);return s;
}
function course(d,day,start,end,context="on") {
  change(d,"session",{people:[person],day,title:"Example workshop",mode:"timed",context,start,end});
  return d.sessions.at(-1);
}
const mark=(d,s,mode)=>change(d,"attendance",{person,session:s.id,attendanceMode:mode});
test("MHR-091 cover acknowledgements follow the affected shortfall across assignments",t=>{
  t.mock.method(Date, "now", () => Date.parse("2026-11-30T12:00:00Z"));
  const d=demoRota();change(d,"target",{day:0,band:"Early",counts:{"Registered nurse":1}});
  const a=add(d,"A",person,0,450,870,"Early"),b=add(d,"B","MH002",0,450,870,"Early");
  const edit={...a,parts:[[450,720]],credit:270};
  const preview=projectedShift(d,a,edit);
  assert.deepEqual(preview.deficits,[]);
  add(d,"C","MH030",5,720,810);
  checkStaffingReview(d,a,edit,preview.review);
  b.parts=[[450,720]];b.credit=270;
  assert.throws(()=>checkStaffingReview(d,a,edit,preview.review),{code:"STALE"});
  assert.throws(()=>checkStaffingReview(d,a,edit,undefined),{code:"STALE"});
  const fresh=projectedShift(d,a,edit);
  assert.deepEqual(fresh.deficits.map(g=>[g.start,g.end,g.have,g.need]),[[720,870,0,1]]);
  checkStaffingReview(d,a,edit,fresh.review);
});
for (const category of ["Compassionate leave","Maternity leave"]) {
  test("MHR-092 reconcile "+category+" with factual training in either entry order",()=>{
    for (const trainingFirst of [false,true]) {
      const d=demoRota(),s=add(d,"A",person,0,480,720),session=course(d,0,540,600);
      if (trainingFirst) mark(d,session,"full");
      change(d,"booking",{person,category,rows:[{shift:s.id,day:0,start:480,end:720}]});
      if (!trainingFirst) mark(d,session,"full");
      const conflict=trainingToReconcile(d,0,4)[0];
      assert.equal(conflict.person,d.people[0].name);assert.ok(conflict.reason.includes(category+" 09:00–10:00"));
      assert.throws(()=>change(d,"close",{start:0,weeks:4}),/09:00–10:00/);
      mark(d,session,"absent");change(d,"close",{start:0,weeks:4});
      assert.equal(d.ledger.closed.report.find(p=>p.id===person).rows[0][category],240);
    }
  });
}
test("MHR-093 a signed shift reserves its corrected hours for training locks and dated audit",()=>{
  const d=demoRota(),s=add(d,"A",person,27,1230,0,"Night");
  change(d,"actual",{id:s.id,actualDay:28,start:480,end:720,minutes:240,category:"Care worked",reason:"Confirmed"});
  const session=course(d,28,540,600),later=course(d,28,720,780,"auto");
  change(d,"actual",{id:s.id,category:"Sick leave",minutes:210,reason:"Whole shift"});
  mark(d,session,"absent");change(d,"close",{start:0,weeks:4});
  const original=structuredClone(d);
  assert.equal(trainingLockedPeriods(d,session,person)[0].weeks,4);
  assert.throws(()=>mark(d,session,"full"),/Unlock this signed period/);assert.deepEqual(d,original);
  assert.deepEqual(rejectedTrainingScope(d,{type:"attendance",person,session:session.id}).spans,[[27,28]]);
  mark(d,later,"full");
  change(d,"session",{title:"Duration-only session",people:[person],day:28,mode:"direct",credit:60,context:"separate"});
  const attempt={type:"attendance",person,session:d.sessions.at(-1).id,attendanceMode:"partial",attendStart:600,attendEnd:630};
  assert.throws(()=>change(d,"attendance",attempt),/Unlock this signed period/);
  assert.deepEqual(rejectedTrainingScope(d,attempt).spans,[[27,28]]);
  change(d,"attendance",{...attempt,attendStart:810,attendEnd:840});
  change(d,"unlock",{weeks:4,version:1,reason:"Review"});
  mark(d,session,"full");
  assert.throws(()=>change(d,"close",{start:0,weeks:4,resignVersion:1}),/09:00–10:00/);
  mark(d,session,"absent");change(d,"close",{start:0,weeks:4,resignVersion:1});change(d,"close",{start:4,weeks:8});
  assert.deepEqual(d.ledger.periods[0],original.ledger.closed);
});

test("MHR-092 paid training absence and annual leave alongside work retain independent credit",()=>{
  const d=demoRota(),s=add(d,"A",person,0,480,720),session=course(d,0,540,600);
  change(d,"booking",{person,category:"Annual leave",rows:[{day:0,creditShift:s.id,leave:240}]});
  mark(d,session,"full");
  assert.deepEqual(trainingToReconcile(d,0,4),[]);
  const second=add(d,"B",person,1,480,720),two=course(d,1,540,600);
  change(d,"booking",{person,category:"Maternity leave",rows:[{day:1,shift:second.id,start:480,end:720}]});
  const paid={person,session:two.id,attendanceMode:"absent",paid:60};
  assert.throws(()=>change(d,"attendance",paid),/reason/);
  change(d,"attendance",{...paid,reason:"Authorised absence payment"});
  change(d,"close",{start:0,weeks:4});
  const row=d.ledger.closed.report.find(p=>p.id===person).rows[0];
  assert.deepEqual([row["Care worked"],row["Training attended"],row["Training paid"],row["Annual leave"],row["Maternity leave"]],[180,60,120,240,240]);
});
