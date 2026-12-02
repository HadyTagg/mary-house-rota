import test from "node:test";
import assert from "node:assert/strict";
import {demoRota} from "../seed.mjs";
import {publishedWeek} from "../published.mjs";
import {applyDecision,dayAssignments,handoverRow,issueConflicts,payReport,shiftCredit,validate,weekAssignments} from "../public/core.js";
import {rejectedShiftScope} from "../public/audit-model.js";

const person="MH001", parts=[[1230,1410],[60,480]];
const rota=()=>demoRota();
function decide(data,type,fields) {
  applyDecision(data,{type,...fields,rev:data.ledger.rev},"fictional.manager","2026-11-19T10:00:00Z");
}
function allocate(d,day=6,times=parts,kind="Split") {
  const shift={id:crypto.randomUUID(),rev:1,person,day,kind,parts:times,status:"Confirmed",credit:shiftCredit(times)};
  validate(d,shift);
  d.shifts.push(shift);
  return shift;
}
function issue(d,week) {decide(d,"publish",{week,reason:"Fictional issue"});}
function days(d,week) {
  const name=d.people.find(p=>p.id===person).name;
  return publishedWeek(d,week).groups.flatMap(g=>g.staff).find(s=>s.name===name)?.days;
}
function agreement(d,from,to,kinds,firm,id) {
  decide(d,"agreement",{person,from,to,kinds,firm,id,days:[0,1,2,3,4,5,6],start:null,end:null,limit:null,maxShifts:null,notes:""});
}
function pay(d,week=0) {
  return handoverRow(payReport(d,1,undefined,week).find(p=>p.id===person).total);
}

test("MHR-053 one rostered card lists each dated duty and bounded absence while earlier issues keep their old rendering",()=>{
  const d=rota(),s=allocate(d);
  decide(d,"booking",{person,category:"Sick leave",rows:[{shift:s.id,day:6,start:180,end:240}]});
  for (const w of [0,1]) issue(d,w);
  assert.deepEqual(days(d,0)[6],[{kind:"Split",time:"20:30–23:30 / Mon 7 Dec 01:00–03:00 / Mon 7 Dec 04:00–08:00 · Unavailable Mon 7 Dec 03:00–04:00 (1 h)"}]);
  assert.deepEqual(days(d,1)[0],[]);
  assert.equal(pay(d)["Care hours"],540);
  const historical=structuredClone(d);
  for (const p of historical.ledger.publications) p.intervalsVersion=7;
  assert.deepEqual(days(historical,1)[0],[]);
  assert.equal(days(historical,0)[6][0].time,"20:30–23:30 / 01:00–03:00 / 04:00–08:00");
  const boundary=rota();allocate(boundary,6,[[1230,0],[60,480]]);issue(boundary,0);issue(boundary,1);
  assert.equal(days(boundary,0)[6][0].time,"20:30–00:00 / Mon 7 Dec 01:00–08:00");
  assert.deepEqual(days(boundary,1)[0],[]);
});

test("MHR-054 both overnight patterns enforce Night agreements on allocation, movement, copying and issuing",()=>{
  for (const firstEnd of [1410,30]) {
    const d=rota(),times=[[1230,firstEnd],[60,480]],source=allocate(d,6,times);
    agreement(d,7,20,["Split"],true);
    assert.throws(()=>allocate(d,13,times),/Night shifts/);
    assert.throws(()=>validate(d,{...source,day:13}),/Night shifts/);
    assert.throws(()=>decide(d,"copyWeek",{week:0,to:1}),/Night shifts/);
    allocate(d,8,[[540,600],[720,780]]);
    agreement(d,0,20,["Split"],true,d.ledger.agreements[0].id);
    assert.throws(()=>issue(d,0),/Night shifts/);
    agreement(d,0,20,["Split"],false,d.ledger.agreements[0].id);
    issue(d,0);assert.match(d.ledger.publications.at(-1).warnings[0].text,/Preference.*Night/);
  }
});

test("MHR-055 a firm agreement on the assignment date blocks either issue and a preference is retained by each",()=>{
  const d=rota();allocate(d);issue(d,0);issue(d,1);
  const issued=structuredClone(d.ledger.publications);
  agreement(d,6,6,["Early"],true);
  for (const w of [0,1]) assert.throws(()=>issue(d,w),/Firm restriction/);
  assert.deepEqual(d.ledger.publications,issued);
  agreement(d,6,6,["Early"],false,d.ledger.agreements[0].id);
  for (const w of [0,1]) {
    issue(d,w);
    assert.equal(d.ledger.publications.at(-1).warnings.length,1);
    assert.equal(issueConflicts(d,w)[0].firm,false);
  }
});

test("MHR-056 departure retains the latest exceptional decision, including a changed reason at the same amount",()=>{
  const d=rota(),s=allocate(d,0,[[450,870]],"Early");
  const actual=fields=>decide(d,"actual",{id:s.id,minutes:240,reason:"Fictional adjustment",...fields});
  actual({category:"Care worked",start:630,end:870,extraPaid:60,extraReason:"First allowance reason"});
  actual({category:"Sick leave",minutes:420,extraPaid:60,extraReason:"First allowance reason"});
  actual({category:"Sick leave",minutes:420,extraPaid:60,extraReason:"Latest allowance reason"});
  decide(d,"departure",{id:s.id,category:"Sick leave",worked:120,leave:120,finish:750,reason:"Fictional departure"});
  assert.deepEqual(dayAssignments(d,0)[0].available,[[630,750]]);
  assert.equal(d.ledger.actuals[0].extraReason,"Latest allowance reason");
  assert.equal(pay(d)["Total hours"],300);
});

test("MHR-057 selection follows an actual second duty two dates beyond the planned start",()=>{
  const d=rota(),s=allocate(d,5);issue(d,1);
  assert.deepEqual(days(d,1)[0],[]);
  decide(d,"actual",{id:s.id,category:"Care worked",actualDay:6,parts,secondDayOffset:1,minutes:600,reason:"Moved both duties"});
  assert.deepEqual(weekAssignments(d,1).map(s=>s.id),[s.id]);
  assert.deepEqual(days(d,1)[0],[]);
  issue(d,1);assert.deepEqual(days(d,1)[0],[]);
  issue(d,0);assert.match(days(d,0)[5][0].time,/Mon 7 Dec 01:00–08:00/);
  assert.deepEqual([pay(d)["Care hours"],pay(d,1)["Care hours"]],[600,0]);
});

test("MHR-058 retained attendance independently keeps an archived person visible in its original week",()=>{
  const d=rota(),session={day:0,title:"Fictional workshop",people:[person,"MH002"],mode:"timed",context:"separate",start:540,end:600};
  decide(d,"session",session);
  const id=d.sessions[0].id;
  decide(d,"attendance",{session:id,person,attendanceMode:"full"});
  decide(d,"session",{...session,id,day:7,people:["MH002"]});
  decide(d,"archiveStaff",{person,archived:true});
  issue(d,0);issue(d,1);issue(d,2);
  assert.equal(days(d,0)[0][0].status,"Attended");
  assert.equal(days(d,1),undefined);
  assert.equal(days(d,2),undefined);
  assert.deepEqual([pay(d)["Total hours"],pay(d,1)["Total hours"]],[60,0]);
});

test("MHR-059 failed copy scopes include all identifiable assignments and their disjoint projected dates",()=>{
  const d=rota(),s=allocate(d,20,[[1230,480]],"Night");
  const early=allocate(d,14,[[450,870]],"Early");early.person="MH002";
  const scope=rejectedShiftScope(d,"decision",{type:"copyWeek",week:2,to:4});
  assert.deepEqual(scope.people,[person,"MH002"]);
  assert.deepEqual(scope.spans,[[14,14],[20,21],[28,28],[34,35]]);
  assert.deepEqual(new Set(scope.scope.shifts),new Set([s.id,early.id]));
  const withdrawal=rejectedShiftScope(d,"decision",{type:"withdraw",id:s.id});
  assert.deepEqual(withdrawal.spans,[[20,21]]);
  assert.equal(withdrawal.record,s.id);
});
