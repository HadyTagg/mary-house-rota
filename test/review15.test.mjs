import test from "node:test";
import assert from "node:assert/strict";
import {demoRota} from "../seed.mjs";
import {applyDecision,trainingToReconcile,handoverRow,periodReport,shiftCredit,staffing} from "../public/core.js";

const person="MH001", role="Registered nurse";
const decide=(d,type,fields)=>applyDecision(d,{type,rev:d.ledger.rev,...fields},"fixture.manager","2026-11-20T19:00:00Z");
function plan(d,day,kind,parts) {
  const s={id:"fixture-shift",person,day,kind,parts,status:"Confirmed",credit:shiftCredit(parts),rev:1};
  d.shifts.push(s);return s;
}
const row=(d,week)=>handoverRow(periodReport(d,week,week+4).find(p=>p.id===person).rows[0]);

test("MHR-088 saved factual attendance conflicts on either side of the pay boundary, including a rounded-zero attendance",()=>{
  const d=demoRota(),shift=plan(d,6,"Night",[[1230,480]]);
  decide(d,"actual",{id:shift.id,category:"Sick leave",minutes:690,reason:"Whole booked duty"});
  decide(d,"session",{title:"Fictional workshop",people:[person],day:7,start:180,end:240,mode:"timed"});
  const session=d.sessions[0].id;
  decide(d,"attendance",{session,person,attendanceMode:"partial",attendStart:200,attendEnd:205});
  for (const [start,end] of [[-3,1],[1,5]]) {
    const before=structuredClone(d);
    assert.match(trainingToReconcile(d,start,end)[0].reason,/03:20–03:25/);
    assert.throws(()=>decide(d,"close",{start,weeks:end}),/sickness 03:20–03:25/);
    assert.deepEqual(d,before);
  }
  decide(d,"attendance",{session,person,attendanceMode:"absent",paid:60,reason:"Authorised paid training absence"});
  assert.deepEqual(trainingToReconcile(d,1,5),[]);
  decide(d,"close",{start:1,weeks:5});
  assert.equal(row(d,1)["Training hours"],60);assert.equal(row(d,0)["Sick leave"],690);
});

test("MHR-089 confirming attendance advances only the edited assignment revision",()=>{
  const d=demoRota(),shift=plan(d,0,"Early",[[450,870]]);
  const other={...shift,id:"other-shift",day:1};d.shifts.push(other);
  decide(d,"actual",{id:shift.id,category:"Care worked",start:450,end:870,minutes:420,reason:"Confirmed attendance"});
  assert.equal(shift.rev,2);assert.equal(other.rev,1);
});

test("MHR-090 corrected Long day and direct Monday control join the same teams through handover",()=>{
  const evaluate=corrected=>{
    const d=demoRota(),s=corrected ? plan(d,6,"Long day",[[720,0]]) : plan(d,7,"Long day",[[480,960]]);
    if (corrected) decide(d,"actual",{id:s.id,actualDay:7,start:480,end:960,minutes:480,category:"Care worked",reason:"Confirmed Monday"});
    for(const band of ["Daily","Early","Late"])decide(d,"target",{band,day:0,counts:{[role]:1}});
    const gaps=staffing(d,1).filter(g=>g.day===7).map(g=>[g.band,g.start,g.end,g.have]);
    assert.deepEqual(gaps,[["Early",450,480,0],["Late",840,870,0],["Late",960,1260,0]]);
    assert.equal(row(d,corrected?0:1)["Care hours"],480);
    return gaps;
  };
  assert.deepEqual(evaluate(true),evaluate(false));
});
