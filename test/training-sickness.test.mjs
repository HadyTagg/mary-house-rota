import test from "node:test";
import assert from "node:assert/strict";
import {demoRota} from "../seed.mjs";
import {applyDecision,attendanceFacts,dayAssignments,handoverRow,periodReport,plannerWeekHours,
  projectTrainingAttendance,shiftCredit,trainingSickImpact,trainingLockedPeriods} from "../public/core.js";
import {publishedWeek} from "../published.mjs";

const person="MH001";
function change(d,type,fields) {
  applyDecision(d,{...fields,type,rev:d.ledger.rev},"manager","2026-12-03T12:00:00Z");
}
function duty(d,day,parts) {
  const shift={id:crypto.randomUUID(),person,day,parts,kind:"Custom",credit:shiftCredit(parts),status:"Confirmed",rev:1};
  d.shifts.push(shift);
  return shift;
}
function course(d,day,start,end,credit) {
  change(d,"session",{title:"Staff workshop",people:[person],day,
    ...(start==null ? {mode:"direct",credit} : {mode:"timed",start,end})});
  return d.sessions.at(-1);
}
function attend(d,s,mode,extra={}) {
  change(d,"attendance",{person,session:s.id,attendanceMode:mode,...extra});
}
function week(d,start=0) {
  const report=periodReport(d,start,start+1).find(p=>p.id===person);
  return handoverRow(report.total);
}
function check(d,care,sick,total,start=0) {
  const w=week(d,start);
  assert.deepEqual([w["Care hours"],w["Sick leave"],w["Training hours"],w["Total hours"]],[care,sick,0,total]);
  assert.equal(plannerWeekHours(d,start).get(person).total,total);
}
function issue(d,week=0) {
  change(d,"publish",{week,reason:"Issue week"});
  return publishedWeek(d,week);
}
function personDays(d,issued) {
  return issued.groups.flatMap(group=>group.staff).find(p=>p.name===d.people.find(p=>p.id===person).name).days;
}

test("standalone sickness replaces seven training hours towards a 35-hour week and remains private",()=>{
  const d=demoRota();
  for(let day=0;day<4;day++) duty(d,day,[[540,960]]);
  const session=course(d,4,540,960);
  attend(d,session,"sick",{absenceReason:"Private health detail"});
  check(d,1680,420,2100);
  const w=week(d);
  assert.equal(w["Overtime hours"],0);
  const issued=issue(d);
  assert.deepEqual(personDays(d,issued)[4],[{kind:"Unavailable",time:"09:00–16:00"}]);
  for(const word of ["Private health detail","sickInterval","Staff workshop"]) assert.ok(!JSON.stringify(issued).includes(word));
  attend(d,session,"absent");
  check(d,1680,0,1680);
  assert.deepEqual(publishedWeek(d,0),issued);
  attend(d,session,"full");
  assert.equal(week(d)["Training hours"],420);
  assert.equal(week(d)["Sick leave"],0);
});

test("a sick session transfers care once and honours later whole or partial shift sickness",()=>{
  const d=demoRota(), shift=duty(d,0,[[480,960]]), s=course(d,0,600,720);
  const projection=projectTrainingAttendance(s,null,{attendanceMode:"sick"});
  assert.deepEqual(trainingSickImpact(d,s,person,projection),{sick:120,care:120});
  attend(d,s,"sick");
  check(d,360,120,480);
  assert.deepEqual(dayAssignments(d,0)[0].available,[[480,600],[720,960]]);
  const booking={person,category:"Sick leave",rows:[{day:0,shift:shift.id,start:660,end:780}]};
  change(d,"booking",booking);
  check(d,300,180,480);
  assert.deepEqual(trainingSickImpact(d,s,person,projection),{sick:60,care:60});
  change(d,"booking",{...booking,id:d.ledger.bookings[0].id,rows:[{day:0,shift:shift.id,start:null,end:null}]});
  check(d,0,480,480);
  assert.deepEqual(trainingSickImpact(d,s,person,projection),{sick:0,care:0});
  change(d,"booking",{id:d.ledger.bookings[0].id,rows:[]});
  check(d,360,120,480);
  change(d,"deleteTraining",{id:s.id});
  check(d,480,0,480);
});

test("a Monday session splits care-owned sick credit from standalone hours and protects signed Sunday",()=>{
  const d=demoRota(), shift=duty(d,27,[[1200,480]]), s=course(d,28,420,540);
  attend(d,s,"sick");
  check(d,660,60,720,3);
  assert.equal(week(d,3)["Weekend hours"],660);
  check(d,0,60,60,4);
  assert.deepEqual(personDays(d,issue(d,4))[0],[{kind:"Unavailable",time:"08:00–09:00"}]);
  const sunday=personDays(d,issue(d,3))[6];
  assert.ok(sunday.some(e=>e.time.includes("Unavailable")));
  assert.ok(!JSON.stringify(sunday).includes("Training affects cover"));
  change(d,"close",{start:0,weeks:4});
  assert.equal(trainingLockedPeriods(d,s,person,{attendanceMode:"absent"})[0].start,0);
  assert.throws(()=>attend(d,s,"absent"),/locked/i);
  assert.throws(()=>change(d,"deleteTraining",{id:s.id}),/unlock/i);
  assert.equal(d.ledger.closed.report.find(p=>p.id===person).total["Sick leave"],60);
});

test("direct-hours sessions ask for a start, retain it on reopen and reject simultaneous training pay",()=>{
  const d=demoRota(), s=course(d,0,null,null,90);
  const before=structuredClone(d);
  for (const extra of [{},{sickStart:1390},{sickStart:700,paid:90},{sickStart:700,attendStart:700}])
    assert.throws(()=>attend(d,s,"sick",extra));
  assert.deepEqual(d,before);
  attend(d,s,"sick",{sickStart:540});
  const entry=d.ledger.attendance[s.id+"-"+person];
  assert.deepEqual(attendanceFacts(s,entry).sickInterval,[540,630]);
  duty(d,0,[[600,660]]);
  check(d,30,90,120);
  attend(d,s,"absent");
  check(d,60,0,60);
});

test("small intervals retain the shift's rounded total and independent existing paid absence",()=>{
  const d=demoRota(), shift=duty(d,0,[[450,880]]), s=course(d,0,600,605);
  attend(d,s,"sick");
  check(d,420,15,shift.credit);
  attend(d,s,"absent",{paid:30,reason:"Approved training payment"});
  assert.equal(week(d)["Training hours"],30);
  assert.equal(week(d)["Sick leave"],0);
});

test("weekly agreement limits and publication use the care left after training sickness",()=>{
  const d=demoRota(), s=course(d,0,600,720);
  duty(d,0,[[480,960]]);
  change(d,"agreement",{person,firm:true,from:0,to:6,kinds:["Custom"],days:[0,1,2,3,4,5,6],limit:360,maxShifts:null,start:null,end:null,notes:""});
  assert.throws(()=>issue(d),/weekly limit/i);
  attend(d,s,"sick");
  assert.ok(issue(d).published);
  attend(d,s,"absent");
  assert.throws(()=>issue(d),/weekly limit/i);
});
