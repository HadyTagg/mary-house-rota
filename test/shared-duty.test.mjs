import test from "node:test";
import assert from "node:assert/strict";
import {demoRota} from "../seed.mjs";
import {bookingRejection} from "../public/audit-model.js";
import {publishedWeek} from "../published.mjs";
import {affectedDutyRanges,dutyPlacement,dayAssignments,periodReport,applyDecision,withdrawalImpact,shiftCredit,staffing} from "../public/core.js";

const actor="fixture.manager", stamp="2026-11-29T11:00:00Z";
function shift(person) {
  return {id:person+"-early",person,day:28,parts:[[450,870]],credit:420,kind:"Early",status:"Confirmed",rev:1};
}
test("a withdrawal keeps its reviewed pay and staffing decision across unrelated edits",()=>{
  const data=demoRota(), a=shift("MH001"), b=shift("MH002");
  data.shifts.push(a,b);
  const decide=(type,fields)=>applyDecision(data,{type,...fields,rev:data.ledger.rev},actor,stamp);
  decide("target",{day:28,band:"Early",counts:{"Registered nurse":1}});
  const input={type:"withdraw",rev:data.ledger.rev,id:a.id,shiftRev:a.rev,reason:"Release fictional cover",
    reviewedWithdrawal:withdrawalImpact(data,a).review};
  const changed=structuredClone(data);
  applyDecision(changed,{type:"withdraw",rev:changed.ledger.rev,id:b.id,reason:"Second manager"}, "fixture.second", stamp);
  const prior=structuredClone(changed);
  assert.throws(()=>applyDecision(changed,input,actor,stamp),e=>e.code==="STALE");
  assert.deepEqual(changed,prior);
  const updated=withdrawalImpact(changed,a);
  assert.deepEqual(updated.deficits.filter(g=>g.day===28).map(g=>[g.start,g.end,g.have]),[[450,870,0]]);
  applyDecision(changed,{...input,rev:changed.ledger.rev,reviewedWithdrawal:updated.review},actor,stamp);
  assert.equal(staffing(changed,4).find(g=>g.day===28 && g.band==="Early").have,0);
  decide("target",{day:42,band:"Late",counts:{"Support worker":2}});
  applyDecision(data,input,actor,stamp);
  assert.deepEqual(data.shifts.map(s=>s.id),[b.id]);
});

test("a Split sums exact minutes before rounding at the seven/eight minute boundary",()=>{
  for (let minutes=1;minutes<=15;minutes++)
    assert.equal(shiftCredit([[450,450+minutes],[600,607]]),15);
  assert.equal(shiftCredit([[450,453],[600,604]]),0);
  assert.equal(shiftCredit([[450,454],[600,604]]),15);
});

test("linked annual leave uses the same worked minutes and absence date across entry histories and pay boundaries",()=>{
  for (const length of [4,5]) for (const history of ["rostered","explicit","older booking"]) {
    const d=demoRota(), mon=length*7, sun=mon-1, midnight=mon*1440;
    const a={...shift("MH001"),kind:"Night",day:sun,parts:[[1230,480]],credit:690};
    d.shifts.push(a);
    const decide=(type,fields)=>applyDecision(d,{type,...fields,rev:d.ledger.rev},actor,stamp);
    if (history==="explicit") decide("actual",{id:a.id,category:"Care worked",actualDay:sun,start:1230,end:480,minutes:690,reason:"Fictional confirmed Night"});
    decide("booking",{person:a.person,category:"Annual leave",rows:[{day:mon,shift:a.id,useDutyTimes:true,start:120,end:240}]});
    const record=d.ledger.actuals.find(r=>r.id===a.id);
    if (history==="older booking") delete record.absence.duties;
    const work=[[midnight-210,midnight+120],[midnight+240,midnight+480]];
    const away=[[midnight+120,midnight+240]];
    assert.deepEqual(dutyPlacement(a,record).work,work);
    assert.deepEqual(dutyPlacement(a,record).absences,away);
    assert.deepEqual(dayAssignments(d,mon)[0].available,[[midnight,midnight+120],work[1]]);
    assert(affectedDutyRanges(a,record).some(([s,e])=>s===away[0][0] && e===away[0][1]));
    decide("publish",{week:length,reason:"First issue"});
    const issue=publishedWeek(d,length);
    assert.deepEqual(issue.groups.flatMap(g=>g.staff).find(p=>p.name==="Orla Fenwick").days[0],[]);
    assert.deepEqual(dayAssignments(d,mon)[0].absence,away);
    decide("close",{start:0,weeks:length});
    const old=structuredClone(d.ledger.closed);
    const pay=old.report.find(p=>p.id===a.person).total;
    assert.equal(pay["Care worked"],570);
    assert.equal(pay["Annual leave"],120);
    const cancel={id:d.ledger.bookings[0].id,rows:[]};
    assert.throws(()=>decide("booking",cancel),/locked/);
    assert.deepEqual(bookingRejection(d,cancel).spans,[[sun,mon]]);
    decide("unlock",{weeks:length,version:1,reason:"Correct leave"});
    decide("booking",cancel);
    assert.equal(periodReport(d,0,length).find(p=>p.id===a.person).total["Care worked"],690);
    assert.deepEqual(publishedWeek(d,length),issue);
    assert.deepEqual(d.ledger.closed,old);
  }
});
