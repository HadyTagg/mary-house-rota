import test from "node:test";
import assert from "node:assert/strict";
import {demoRota} from "../seed.mjs";
import {applyDecision,coverRanges,periodReport,shiftCredit} from "../public/core.js";
import {weekLeaveDuties} from "../public/workforce.js";
import {bookingRejection} from "../public/audit-model.js";

const person="MH001", compassionate="Compassionate leave";
const decide=(d,type,input)=>applyDecision(d,{type,rev:d.ledger.rev,...input},"fixture.manager","2026-11-20T11:00:00Z");
function plan(d,day,parts,kind="Custom") {
  const shift={id:"S1",day,person,parts,kind,status:"Confirmed",credit:shiftCredit(parts),rev:1};
  d.shifts.push(shift);
  return shift;
}
const attendance=(d,s)=>d.ledger.actuals.find(a=>a.id===s.id);
const correct=(d,s,day)=>decide(d,"actual",{id:s.id,category:"Care worked",actualDay:day,start:660,end:900,minutes:240,reason:"Confirmed"});
test("MHR-080 weekly selection uses the first confirmed duty and preserves carry-ins, split duties and annual pickups",()=>{
  for (const kind of ["corrected","Monday","Night","Split","annual"]) {
    const data=demoRota(), day=kind==="Monday" ? 7 : 6;
    const s=plan(data,day,kind==="Split" ? [[1230,1410],[60,480]] : day===7 ? [[660,900]] : [[1230,480]],kind==="Split"?"Split":day===6?"Night":"Custom");
    if (["corrected","annual"].includes(kind)) correct(data,s,7);
    const original=structuredClone(attendance(data,s)),start=["Night","Split"].includes(kind)?6:7;
    assert.deepEqual(weekLeaveDuties(data,person,Math.floor(start/7)),[{shift:s,day:start}]);
    assert.deepEqual(weekLeaveDuties(data,person,1-Math.floor(start/7)),[]);
    decide(data,"booking",{person,week:Math.floor(start/7),category:kind==="annual"?"Annual leave":compassionate,
      weekMinutes:2100,keepShifts:kind==="annual"});
    const booking=data.ledger.bookings[0];
    assert.deepEqual(booking.rows.filter(r=>r.shift).map(r=>r.day),kind==="annual"?[]:[start]);
    assert.equal(coverRanges(s,attendance(data,s)).length,kind==="annual"?1:0);
    assert.equal(periodReport(data,0,4).find(p=>p.id===person).total[booking.category],2100);
    decide(data,"booking",{id:booking.id,rows:[]});
    assert.deepEqual(attendance(data,s),original);
  }
});
test("MHR-081 standalone leave blocks care on either side of a pay boundary, with an end exactly at midnight permitted",()=>{
  const data=demoRota(),s=plan(data,6,[[1230,0]],"Night");
  decide(data,"booking",{person,category:compassionate,rows:[{day:7,leave:240}]});
  const clean=structuredClone(data);
  assert.throws(()=>correct(data,s,7),e=>e.conflictScope.record===s.id && e.conflictScope.first===7 && e.message.includes(compassionate));
  assert.deepEqual(data,clean);
  decide(data,"actual",{id:s.id,category:"Care worked",actualDay:6,start:1230,end:0,minutes:210,reason:"Observed"});
  // Existing editable contradiction. Each period must require reconciliation before freezing its side.
  Object.assign(attendance(data,s),{actualDay:7,intervals:[[7*1440+660,7*1440+900]],minutes:240});
  for (const start of [-3,1]) {
    const prior=structuredClone(data);
    assert.throws(()=>decide(data,"close",{start,weeks:start+4}),/Compassionate leave/);
    assert.deepEqual(data,prior);
  }
  decide(data,"booking",{id:data.ledger.bookings[0].id,rows:[]});
  decide(data,"close",{start:-3,weeks:1});
  assert.equal(data.ledger.closed.report.find(p=>p.id===person).total["Care worked"],240);
});
test("MHR-082 rejected week zero, negative week, nonadjacent moves and cancellation have precise scope",()=>{
  const data=demoRota();
  decide(data,"booking",{person,category:compassionate,week:0,weekMinutes:2100});
  const id=data.ledger.bookings[0].id;
  for (const [input,spans] of [[{person,week:-1},[[-7,-1]]],[{week:0,person},[[0,6]]],
    [{id,week:5},[[0,6],[35,41]]],[{id,rows:[]},[[0,6]]]]) {
    const result=bookingRejection(data,input);
    assert.deepEqual(result.spans,spans);assert.deepEqual(result.people,[person]);
  }
});
test("MHR-080 existing Payroll sickness reserves the corrected week when another week is booked off",()=>{
  const data=demoRota(),s=plan(data,6,[[1230,480]],"Night");
  correct(data,s,7);
  decide(data,"actual",{id:s.id,category:"Sick leave",minutes:690,reason:"Missed duty"});
  const sick=structuredClone(attendance(data,s));
  const book=week=>decide(data,"booking",{person,category:compassionate,week,weekMinutes:2100});
  assert.throws(()=>book(1),/already contains recorded leave or sickness/);
  book(0);
  assert.deepEqual(attendance(data,s),sick);
  assert.ok(data.ledger.bookings[0].rows.every(row=>row.weekMarker));
});
