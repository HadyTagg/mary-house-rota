import test from "node:test";
import assert from "node:assert/strict";
import {demoRota} from "../seed.mjs";
import {applyDecision,checkRestoredWork,periodReport,shiftCredit,staffing} from "../public/core.js";
import {bookingRejection} from "../public/audit-model.js";

const person="MH001",role="Registered nurse";
const decide=(d,type,fields)=>applyDecision(d,{type,rev:d.ledger.rev,...fields},"fixture.manager","2026-11-20T17:00:00Z");
function plan(d,day,kind,parts) {
  const s={id:"S"+(d.shifts.length+1),person,day,kind,parts,status:"Confirmed",credit:shiftCredit(parts),rev:1};
  d.shifts.push(s);return s;
}
const correct=(d,s)=>decide(d,"actual",{id:s.id,category:"Care worked",actualDay:7,start:660,end:900,minutes:240,reason:"Observed"});
const book=(d,category)=>decide(d,"booking",{person,category,week:1,weekMinutes:2100});
const total=(d,w)=>periodReport(d,w,w+4).find(p=>p.id===person).rows[0];
for (const category of ["Compassionate leave","Maternity leave"]) {
  test("MHR-084 "+category+" rejects conflicting work, restoration, amendment and either period's sign-off",()=>{
    const d=demoRota(),s=plan(d,6,"Night",[[1230,0]]);
    book(d,category);const b=d.ledger.bookings[0];
    const before=structuredClone(d);
    assert.throws(()=>correct(d,s),e=>e.message.includes(category) && e.message.includes(s.id) && e.message.includes(b.id));
    assert.deepEqual(d,before);
    decide(d,"actual",{id:s.id,category:"Care worked",minutes:0,reason:"No work"});
    assert.equal(total(d,0)["Care worked"],0);assert.equal(total(d,1)[category],2100);
    const corrected={id:s.id,person,day:6,actualDay:7,category:"Care worked",minutes:240,intervals:[[7*1440+660,7*1440+900]]};
    assert.throws(()=>checkRestoredWork(d,s,corrected,d.ledger.actuals[0]),/conflicts with/);
    d.ledger.actuals=[corrected]; // Reviewed-build contradiction with the two sides in adjacent periods.
    for (const attempt of [()=>decide(d,"booking",{id:b.id,week:1,weekMinutes:2040}),
      ()=>decide(d,"close",{start:-3,weeks:1}),()=>decide(d,"close",{start:1,weeks:5})]) {
      const prior=structuredClone(d);assert.throws(attempt,/conflicts with/);assert.deepEqual(d,prior);
    }
    decide(d,"booking",{id:b.id,rows:[]});correct(d,s);
    assert.equal(total(d,0)["Care worked"],240);assert.equal(total(d,1)[category],0);
    // Opposite entry order books the confirmed Monday duty off and remains reversible.
    book(d,category);
    assert.equal(total(d,0)["Care worked"],0);assert.equal(total(d,1)[category],2100);
    decide(d,"booking",{id:d.ledger.bookings[0].id,rows:[]});
    assert.equal(total(d,0)["Care worked"],240);
  });
}
test("MHR-084 Sunday carry-in with only Monday care restored and annual work credit remain valid",()=>{
  const d=demoRota(),s=plan(d,6,"Night",[[1230,480]]);
  book(d,"Compassionate leave");
  decide(d,"booking",{person,category:"Sick leave",rows:[{shift:s.id,day:6,absenceDay:7,start:180,end:240}]});
  const sickness=d.ledger.bookings.find(b=>b.category==="Sick leave");
  decide(d,"booking",{id:sickness.id,rows:[]});decide(d,"close",{start:1,weeks:5});
  assert.equal(total(d,0)["Care worked"],690);
  const annual=demoRota(),night=plan(annual,6,"Night",[[1230,0]]);
  correct(annual,night);decide(annual,"booking",{person,category:"Annual leave",week:1,weekMinutes:2100,keepShifts:true});
  correct(annual,night);decide(annual,"close",{start:0,weeks:4});
  assert.equal(total(annual,0)["Care worked"],240);assert.equal(total(annual,1)["Annual leave"],2100);
});
test("MHR-085 corrected start decides handover team even when the planned finish is on either side of 14:00",()=>{
  for (const end of [840,855,1080]) for (const kind of ["Custom","Split"]) {
    const d=demoRota(),parts=kind==="Split" ? [[480,540],[780,end]] : [[780,end]];
    const s=plan(d,0,kind,parts);
    const p=d.people.find(p=>p.id===person);
    decide(d,"profile",{person,name:p.name,role,roleDay:0,sex:"Female"});
    for(const band of ["Early","Late"]) decide(d,"target",{day:0,band,counts:{[role]:1},female:{minimum:1,roles:[role]}});
    const fields=kind==="Split" ? {parts:[[480,540],[840,1080]],minutes:300} : {start:840,end:1080,minutes:240};
    decide(d,"actual",{id:s.id,category:"Care worked",reason:"Observed",...fields});
    const handover=staffing(d,0).filter(g=>g.day===0 && g.start<=840 && g.end>=870);
    assert.deepEqual(handover.map(g=>[g.band,g.check || g.role]),[["Early",role],["Early","female"]]);
    assert.equal(total(d,0)["Care worked"],fields.minutes);
  }
});
test("MHR-086 a midnight return keeps the Night's Daily start, a separate Split or corrected Monday counts there",()=>{
  for (const kind of ["Night","Split","corrected","training"]) {
    const d=demoRota(),split=kind==="Split",s=plan(d,6,split?"Split":"Night",split?[[1230,0],[60,480]]:[[1230,480]]);
    for (const band of ["Daily","Night"]) decide(d,"target",{band,day:0,counts:{[role]:1}});
    if (kind==="corrected") correct(d,s);
    else if (kind==="training") decide(d,"session",{title:"Workshop",day:7,mode:"timed",start:180,end:240,people:[person],context:"on"});
    else decide(d,"booking",{person,category:"Sick leave",rows:[{day:6,shift:s.id,absenceDay:7,start:180,end:240}]});
    const count=day=>{
      let have;staffing(d,Math.floor(day/7),g=>{if (g.band==="Daily" && g.day===day) have=g.have;});return have;
    };
    assert.deepEqual([count(6),count(7)],kind==="corrected"?[0,1]:split?[1,1]:[1,0]);
    if (kind==="Night") {
      assert.deepEqual(staffing(d,1).filter(g=>g.band==="Night" && g.day===7 && g.start<480).map(g=>[g.start,g.end]),[[180,240]]);
      assert.equal(total(d,0)["Care worked"],630);assert.equal(total(d,0)["Sick leave"],60);
    }
  }
});
test("MHR-087 rejected credit-only rows retain the shift and chosen credit date, including stored bookings",()=>{
  const d=demoRota(),s=plan(d,6,"Night",[[1230,480]]);correct(d,s);
  const rows=[{day:7,creditShift:s.id,leave:240}];
  decide(d,"booking",{person,category:"Annual leave",rows});
  for (const fields of [{person,rows},{id:d.ledger.bookings[0].id,rows:[]}]) {
    const scope=bookingRejection(d,fields);assert.equal(scope.record,s.id);assert.deepEqual(scope.scope.shifts,[s.id]);
    assert.deepEqual(scope.people,[person]);assert.deepEqual(scope.spans,[[7,7]]);
  }
});
