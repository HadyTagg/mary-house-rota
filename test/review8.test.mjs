import test from "node:test";
import assert from "node:assert/strict";
import {demoRota} from "../seed.mjs";
import {publishedWeek} from "../published.mjs";
import {applyDecision,coverRanges,issueConflicts,saveMetadata,shiftCredit,shiftStaffingImpact,validate} from "../public/core.js";

const person="MH001";
const overnight=[[1230,1410],[60,480]];
function shift(d,day,parts,kind="Split",who=person,status="Confirmed") {
  const s={id:crypto.randomUUID(),day,person:who,kind,parts,status,credit:shiftCredit(parts),rev:1};
  validate(d,s);d.shifts.push(s);
  return s;
}
function change(d,type,fields) {
  applyDecision(d,{type,...fields,rev:d.ledger.rev},"fictional.manager","2026-11-19T12:00:00Z");
}
function actual(d,s,parts,day=s.day) {
  const [start,end]=parts[0];
  change(d,"actual",{id:s.id,category:"Care worked",actualDay:day,
    ...(s.kind==="Split" ? {parts} : {start,end}),minutes:shiftCredit(parts),reason:"Confirmed actual times"});
}
function publish(d,week) {
  change(d,"publish",{week,reason:"Fictional issue"});
  const name=d.people.find(p=>p.id===person).name;
  return publishedWeek(d,week).groups.flatMap(g=>g.staff).find(p=>p.name===name).days;
}

test("MHR-060 explicitly dated sickness uses the matching plan or attendance, rejects unrelated dates and preserves a neighbouring lock",()=>{
  const d=demoRota(),s=shift(d,5,overnight);
  actual(d,s,overnight,6);
  const book=absenceDay=>change(d,"booking",{person,category:"Sick leave",rows:[{shift:s.id,day:5,start:180,end:240,absenceDay}]});
  const baseline=structuredClone(d);
  assert.throws(()=>book(8),/selected date/);
  assert.deepEqual(d,baseline);
  book(7);
  assert.deepEqual(d.ledger.actuals[0].absence.duties,[[10260,10320]]);
  assert.equal(d.ledger.actuals[0].minutes,540);
  const id=d.ledger.bookings[0].id;
  change(d,"booking",{id,rows:[]});book(6);
  assert.equal(d.ledger.actuals[0].minutes,600);
  change(d,"booking",{id:d.ledger.bookings[0].id,rows:[]});
  change(d,"close",{start:1,weeks:5});
  assert.throws(()=>book(7),/locked/);
});

test("MHR-061 applying shift-save metadata predicts the full review gap and leaves the confirmed original available",()=>{
  const d=demoRota(),s=shift(d,0,[[450,870]],"Early");
  actual(d,s,s.parts);change(d,"target",{day:0,band:"Early",counts:{"Registered nurse":1}});
  const next=structuredClone(d),revised={...s,parts:[[450,855]],credit:405};
  saveMetadata(next,revised,s,{},"preview");next.shifts=[revised];
  const {deficits}=shiftStaffingImpact(d,next,s,revised);
  assert.deepEqual(deficits.map(g=>[g.day,g.start,g.end,g.have,g.need]),[[0,450,870,0,1]]);
  assert.equal(next.ledger.actuals[0].review,true);
  assert.deepEqual(coverRanges(s,d.ledger.actuals[0]),[[450,870]]);
});

test("MHR-062 no change in existing deficits is reported when another nurse covers the removed extension",()=>{
  for (const covered of [true,false]) {
    const d=demoRota(),s=shift(d,0,[[600,720]],"Custom");actual(d,s,[[600,840]]);
    change(d,"target",{day:0,band:"Early",counts:{"Registered nurse":1}});
    shift(d,0,[[450,720]],"Early","MH002");
    if (covered) shift(d,0,[[720,840]],"Custom","MH003");
    const next=structuredClone(d);
    change(next,"departure",{id:s.id,category:"Sick leave",finish:690,worked:90,leave:30,reason:"Fictional departure"});
    assert.deepEqual(shiftStaffingImpact(d,next,s,s).deficits.map(g=>[g.start,g.end]),covered ? [] : [[720,840]]);
  }
});

test("MHR-063 issuing uses corrected overnight hours and time windows while keeping the factual attendance",()=>{
  const d=demoRota(),s=shift(d,6,[[480,600],[720,840]]);
  change(d,"agreement",{person,from:6,to:7,days:[6],kinds:["Split"],firm:true,start:480,end:900,
    notes:"",limit:null,maxShifts:null});
  assert.deepEqual(issueConflicts(d,0),[]);
  actual(d,s,overnight);
  for (const w of [0,1]) {
    assert.match(issueConflicts(d,w)[0].text,/20:30–23:30 \/ 01:00–08:00.*Night.*working window/);
    assert.throws(()=>publish(d,w),/Firm restriction/);
  }
  assert.equal(d.ledger.actuals[0].minutes,600);
});

test("MHR-064 new issues place whole sickness on both corrected duty dates and lock both before cancellation",()=>{
  for (const route of ["booking","actual"]) {
    const d=demoRota(),s=shift(d,5,overnight);
    actual(d,s,overnight,6);
    if (route==="booking") change(d,route,{person,category:"Sick leave",rows:[{day:5,shift:s.id,start:null,end:null}]});
    else change(d,route,{id:s.id,category:"Sick leave",minutes:600,reason:"All duties sick"});
    assert.deepEqual(publish(d,0)[6],[{kind:"Unavailable",time:"20:30–23:30"}]);
    assert.deepEqual(publish(d,1)[0],[{kind:"Unavailable",time:"01:00–08:00"}]);
    change(d,"close",{start:1,weeks:5});
    assert.throws(()=>route==="booking" ? change(d,"booking",{id:d.ledger.bookings[0].id,rows:[]}) :
      change(d,"clearSickness",{id:s.id,reason:"Restore both duties"}),/locked/);
  }
});

test("MHR-065 newly issued dated duties keep their Requested label and staffing stays unconfirmed",()=>{
  const d=demoRota(),s=shift(d,6,overnight,"Split",person,"Requested");
  assert.deepEqual(publish(d,0)[6],[{kind:"Split",time:"20:30–23:30 · Requested"}]);
  assert.deepEqual(publish(d,1)[0],[{kind:"Split",time:"01:00–08:00 · Requested"}]);
  const next=structuredClone(d);next.shifts[0].status="Confirmed";
  change(next,"target",{day:6,band:"Night",counts:{"Registered nurse":1}});
  change(d,"target",{day:6,band:"Night",counts:{"Registered nurse":1}});
  const lost=shiftStaffingImpact(next,d,next.shifts[0],s).deficits;
  assert.ok(lost.some(g=>g.day===7 && g.start===60 && g.have===0));
});
