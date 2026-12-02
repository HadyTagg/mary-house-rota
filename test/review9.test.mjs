import test from "node:test";
import assert from "node:assert/strict";
import {demoRota} from "../seed.mjs";
import {publishedWeek} from "../published.mjs";
import {applyDecision,alignLeaveAttendance,coverRanges,issueConflicts,shiftCredit,staffing,validate} from "../public/core.js";
import {bookingRejection} from "../public/audit-model.js";

const person="MH001", overnight=[[1230,1410],[60,480]];
function change(d,type,fields) {
  applyDecision(d,{type,...fields,rev:d.ledger.rev},"fictional.manager","2026-11-19T10:00:00Z");
}
function shift(d,day,parts,kind="Split",who=person) {
  const s={id:crypto.randomUUID(),rev:1,person:who,day,parts,kind,status:"Confirmed",credit:shiftCredit(parts)};
  validate(d,s);d.shifts.push(s);return s;
}
function actual(d,s,day,parts,extraPaid=0) {
  change(d,"actual",{id:s.id,actualDay:day,category:"Care worked",minutes:shiftCredit(parts),
    ...(s.kind==="Split" ? {parts} : {start:parts[0][0],end:parts[0][1]}),
    reason:"Observed attendance",extraPaid,extraReason:extraPaid ? "Private allowance" : ""});
}
function issue(d,week) {
  change(d,"publish",{week,reason:"Test staffing check"});
  return publishedWeek(d,week).groups.flatMap(g=>g.staff).find(p=>p.name===d.people[0].name).days;
}
function agreement(d,who=person,overrides={}) {
  change(d,"agreement",{person:who,from:0,to:27,days:[0,1,2,3,4,5,6],kinds:["Custom"],start:null,end:null,
    notes:"",firm:true,limit:360,maxShifts:1,...overrides});
}
test("MHR-066 both sickness entry points retain exact attendance and independent exceptional credit",()=>{
  const d=demoRota(),s=shift(d,5,overnight);
  actual(d,s,6,overnight,60);
  change(d,"departure",{id:s.id,finish:240,absenceDay:7,category:"Sick leave",worked:360,leave:240,reason:"Left Monday"});
  const r=d.ledger.actuals[0];
  assert.deepEqual([r.minutes,r.absence.minutes,r.extraPaid,r.extraReason],[360,240,60,"Private allowance"]);
  assert.deepEqual(coverRanges(s,r),[[6*1440+1230,6*1440+1410],[7*1440+60,7*1440+240]]);
  assert.deepEqual(r.absence.duties,[[7*1440+240,7*1440+480]]);
  for(const [absenceDay,sick] of [[0,120],[null,30]]) {
    const same=demoRota(),a=shift(same,0,[[480,600],[720,960]]);
    actual(same,a,0,[[480,720],[840,960]],60);
    change(same,"booking",{person,category:"Sick leave",rows:[{shift:a.id,day:0,absenceDay,start:570,end:690}]});
    const saved=same.ledger.actuals[0];
    assert.deepEqual([saved.minutes,saved.absence.minutes,saved.extraPaid],[240,sick,60]);
    assert.deepEqual(saved.absence.duties,[[570,570+sick]]);
  }
});
test("MHR-067 firm and advisory weekly limits include the recorded hours of every working assignment",()=>{
  const d=demoRota(),a=shift(d,0,[[480,720]],"Custom"),b=shift(d,1,[[480,720]],"Custom");
  agreement(d);
  actual(d,a,0,[[480,960]]);
  assert.match(issueConflicts(d,0)[0].text,/6 hours.*1 shifts/);
  assert.throws(()=>issue(d,0),/Firm restriction/);
  change(d,"booking",{person,category:"Sick leave",rows:[{day:0,shift:a.id,start:null,end:null}]});
  assert.deepEqual(issueConflicts(d,0),[]);issue(d,0);
  actual(d,b,1,[[480,840]]);
  assert.deepEqual(issueConflicts(d,0),[]);
  actual(d,b,1,[[480,841]]);
  assert.deepEqual(issueConflicts(d,0),[]);
  actual(d,b,1,[[480,848]]);
  assert.throws(()=>issue(d,0),/6 hours/);
  agreement(d,person,{id:d.ledger.agreements[0].id,firm:false});issue(d,0);
  assert.equal(d.ledger.publications.at(-1).warnings[0].firm,false);
});
test("MHR-068 an eligible coordinator supplies a daily headcount at their permitted hours",()=>{
  const d=demoRota(),role="Activity coordinator",who=d.people.find(p=>p.role===role).id;
  agreement(d,who,{start:600,end:840});change(d,"target",{day:0,band:"Daily",counts:{[role]:1}});
  assert.throws(()=>shift(d,0,[[480,960]],"Custom",who),/working window/);
  shift(d,0,[[600,840]],"Custom",who);
  const detail=[];
  assert.ok(!staffing(d,0,g=>detail.push(g)).some(g=>g.day===0 && g.band==="Daily"));
  assert.deepEqual(detail.find(g=>g.day===0 && g.band==="Daily").counted,[who]);
});
test("MHR-069 all weekly leave types retain dated unavailable duties, including an older editable corrected Split",()=>{
  for(const category of ["Annual leave","Compassionate leave","Maternity leave"]) {
    const d=demoRota(),s=shift(d,5,overnight);actual(d,s,6,overnight);
    change(d,"booking",{person,category,week:0,weekMinutes:2100});
    const r=d.ledger.actuals.find(a=>a.id===s.id);
    delete r.absence.duties;
    alignLeaveAttendance(d.ledger,d.shifts);
    assert.deepEqual(issue(d,1)[0],[{kind:"Unavailable",time:"01:00–08:00"}]);
    assert.deepEqual(issue(d,0)[6],[{kind:"Unavailable",time:"20:30–23:30"}]);
    const saved=structuredClone(d.ledger.publications);
    change(d,"booking",{id:d.ledger.bookings[0].id,rows:[]});
    assert.deepEqual(issue(d,1)[0],[{kind:"Split",time:"01:00–08:00"}]);
    assert.deepEqual(d.ledger.publications.slice(0,2),saved);
  }
});
test("MHR-070 booking cancellation audits the locked corrected civil day and keeps private reasons out",()=>{
  const d=demoRota(),s=shift(d,61,overnight);actual(d,s,62,overnight,60);
  change(d,"booking",{person,category:"Sick leave",rows:[{day:61,shift:s.id,start:null,end:null}]});
  change(d,"close",{start:9,weeks:13});
  const request={id:d.ledger.bookings[0].id,rows:[]},before=structuredClone(d);
  assert.throws(()=>change(d,"booking",request),/locked/);assert.deepEqual(d,before);
  const scope=bookingRejection(d,request);
  assert.deepEqual(scope.spans,[[61,63]]);assert.equal(scope.record,s.id);
  assert.deepEqual(scope.people,[person]);assert.doesNotMatch(JSON.stringify(scope),/allowance|Sick leave/);
});
