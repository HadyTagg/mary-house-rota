import test from "node:test";
import assert from "node:assert/strict";
import {demoRota} from "../seed.mjs";
import {applyDecision,periodReport,shiftCredit,dayAssignments} from "../public/core.js";

const person="MH001";
function assignment(data,id,day,parts,kind="Custom") {
  const s={id,person,day,parts,kind,status:"Confirmed",credit:shiftCredit(parts),rev:1};
  data.shifts.push(s);
  return s;
}
function decide(data,type,fields) {
  applyDecision(data,{type,rev:data.ledger.rev,...fields},"fictional.manager","2026-11-20T12:00:00Z");
}
function summary(d,start=0) {
  return periodReport(d,start,start+4).find(p=>p.id===person).total;
}
test("MHR-078 sign-off checks both sides of a corrected sickness across the payroll boundary",()=>{
  const d=demoRota(),night=assignment(d,"night",6,[[1230,480]],"Night");
  decide(d,"actual",{id:night.id,category:"Care worked",actualDay:7,start:660,end:900,minutes:240,reason:"Observed"});
  decide(d,"actual",{id:night.id,category:"Sick leave",minutes:690,reason:"Fictional absence"});
  const other=assignment(d,"pickup",7,[[690,720]]);
  // Re-create the contradiction that an earlier cancellation could leave in storage.
  for (const start of [-3,1]) {
    const before=structuredClone(d);
    assert.throws(()=>decide(d,"close",{start,weeks:start+4}),e=>e.message.includes("Sick leave") &&
      e.conflictScope.scope.shifts.includes(night.id) && e.conflictScope.scope.shifts.includes(other.id));
    assert.deepEqual(d,before);
  }
  other.parts=[[900,930]];
  decide(d,"close",{start:1,weeks:5});
  assert.equal(d.ledger.closed.report.find(p=>p.id===person).total["Care worked"],30);
});
test("MHR-079 a corrected Monday duty books off and pays in its originating week; stale standalone requests are refused",()=>{
  const d=demoRota(),s=assignment(d,"sun",6,[[1230,480]],"Night");
  decide(d,"actual",{id:s.id,category:"Care worked",actualDay:7,start:660,end:900,minutes:240,reason:"Observed"});
  const book=rows=>decide(d,"booking",{person,category:"Compassionate leave",rows});
  assert.throws(()=>book([{day:7,leave:240}]),/shift is already booked/);
  book([{day:7,shift:s.id,start:660,end:900}]);
  const row=d.ledger.bookings[0].rows[0];
  assert.deepEqual(row.span,[7*1440+660,7*1440+900]);
  assert.equal(row.day,7);assert.equal(d.ledger.actuals.find(a=>a.id===s.id).day,6);
  assert.deepEqual(dayAssignments(d,7)[0].available,[]);
  assert.equal(summary(d)["Compassionate leave"],240);assert.equal(summary(d,1)["Compassionate leave"],0);
  decide(d,"booking",{id:d.ledger.bookings[0].id,rows:[]});
  assert.deepEqual(dayAssignments(d,7)[0].available,[row.span]);
});
test("MHR-079 individual leave on the second civil date preserves the first duty and unpaid break",()=>{
  const d=demoRota(),s=assignment(d,"split",6,[[1230,1410],[60,480]],"Split");
  decide(d,"booking",{person,category:"Compassionate leave",rows:[{day:7,shift:s.id,start:null,end:null,useDutyTimes:true}]});
  const total=summary(d);
  assert.equal(total["Care worked"],180);assert.equal(total["Compassionate leave"],420);
  assert.deepEqual(dayAssignments(d,6)[0].available,[[6*1440+1230,6*1440+1410]]);
  assert.deepEqual(dayAssignments(d,7)[0].available,[]);
});
