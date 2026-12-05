import test from "node:test";
import assert from "node:assert/strict";
import {demoRota} from "../seed.mjs";
import {applyDecision,attendanceFacts,dayAssignments,handoverRow,periodReport,plannerWeekHours,
  projectTrainingAttendance,recordedTrainingSickness,workedEntries,shiftCredit,trainingSickImpact,trainingLockedPeriods,workingPublication} from "../public/core.js";
import {publishedWeek} from "../published.mjs";
import {groupTrainingAttendance,hasUnpublishedChanges} from "../public/published-planner.js";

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

test("small intervals retain the shift's rounded total and an ordinary absence earns zero training pay",()=>{
  const d=demoRota(), shift=duty(d,0,[[450,880]]), s=course(d,0,600,605);
  attend(d,s,"sick");
  check(d,420,15,shift.credit);
  attend(d,s,"absent");
  assert.equal(week(d)["Training hours"],0);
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

test("late arrival followed by sickness divides a standalone session into unpaid, training and sick time",()=>{
  const d=demoRota(), s=course(d,0,540,1020);
  const mixed={attendStart:600,attendEnd:780,absenceReason:"Private detail"};
  attend(d,s,"leftSick",mixed);
  const record=d.ledger.attendance[s.id+"-"+person];
  assert.deepEqual([record.unpaidIntervals,record.attendedInterval,record.sickInterval],[[[540,600]],[600,780],[780,1020]]);
  assert.equal(record.absenceReason,mixed.absenceReason);
  const row=week(d);
  assert.deepEqual([row["Training hours"],row["Sick leave"],row["Total hours"]],[180,240,420]);
  assert.equal(plannerWeekHours(d,0).get(person).total,420);
  const published=issue(d);
  assert.deepEqual(personDays(d,published)[0].map(e=>[e.kind,e.time]).sort(),[
    ["Training","10:00–13:00"],["Unavailable","09:00–10:00"],["Unavailable","13:00–17:00"]]);
  assert.doesNotMatch(JSON.stringify(published),/private detail|unpaid|sick/i);
  attend(d,s,"missed",mixed);
  assert.equal(week(d)["Sick leave"],0);
  assert.equal(week(d)["Total hours"],180);
  assert.equal(d.ledger.attendance[s.id+"-"+person].absenceReason,undefined);
  assert.deepEqual(publishedWeek(d,0),published);
});

test("overlapping care, sick leave, ordinary lateness and returning to the floor reconcile independently",()=>{
  const d=demoRota(), shift=duty(d,0,[[480,1080]]), s=course(d,0,540,1020);
  const times={attendStart:600,attendEnd:780};
  function totals(care,training,sick,total) {
    const w=week(d);
    assert.deepEqual([w["Care hours"],w["Training hours"],w["Sick leave"],w["Total hours"]],[care,training,sick,total]);
    assert.equal(plannerWeekHours(d,0).get(person).total,total);
  }
  attend(d,s,"leftSick",times);
  totals(120,180,240,540);
  assert.deepEqual(dayAssignments(d,0)[0].available,[[480,540],[1020,1080]]);
  const preview=projectTrainingAttendance(s,null,{attendanceMode:"leftSick",...times});
  assert.deepEqual(trainingSickImpact(d,s,person,preview),{sick:240,care:240});
  change(d,"booking",{person,category:"Sick leave",rows:[{day:0,shift:shift.id,start:900,end:1080}]});
  totals(60,180,300,540);
  change(d,"booking",{id:d.ledger.bookings[0].id,rows:[]});
  attend(d,s,"missed",times);
  totals(120,180,0,300);
  attend(d,s,"partial",times);
  totals(420,180,0,600);
  attend(d,s,"sick");
  totals(120,0,480,600);
});

test("direct sessions, midnight, sub-quarter durations and previously agreed pay",()=>{
  const d=demoRota(),s=course(d,0,null,null,16);
  const fields={scheduledStart:1424,attendStart:1424,attendEnd:1432};
  for(const bad of [{scheduledStart:undefined},{attendStart:1423},{attendEnd:0},{attendEnd:1423},{paid:120}])
    assert.throws(()=>attend(d,s,"leftSick",{...fields,...bad}));
  attend(d,s,"leftSick",fields);
  const w=week(d);
  assert.deepEqual([w["Training hours"],w["Sick leave"],w["Total hours"]],[15,0,15]);
  assert.deepEqual(d.ledger.attendance[s.id+"-"+person].sickInterval,[1432,1440]);
  attend(d,s,"missed",{...fields,attendEnd:0,attendStart:1430});
  assert.equal(week(d)["Total hours"],15);
  const entry=d.ledger.attendance[s.id+"-"+person];
  entry.paid=45; // Existing allowance from before attendance-based pay.
  assert.equal(week(d)["Training hours"],45);
  attend(d,s,"full");
  assert.equal(week(d)["Training hours"],15);
});

test("old and new attendance, unpaid and sick intervals protect an adjacent signed duty",()=>{
  const d=demoRota(); duty(d,27,[[1200,480]]);
  const s=course(d,28,420,600);
  attend(d,s,"partial",{attendStart:480,attendEnd:510});
  change(d,"close",{start:0,weeks:4});
  const frozen=structuredClone(d.ledger.closed);
  for (const mode of ["missed","leftSick"]) {
    const input={attendanceMode:mode,attendStart:480,attendEnd:510};
    assert.equal(trainingLockedPeriods(d,s,person,input)[0].start,0);
    assert.throws(()=>attend(d,s,mode,input),/locked/i);
  }
  assert.deepEqual(d.ledger.closed,frozen);
});

test("changing a booking keeps mixed attendance on the original date until the manager moves it",()=>{
  const d=demoRota(), s=course(d,0,540,720);
  const fields={attendStart:555,attendEnd:645};
  attend(d,s,"leftSick",fields);
  const first=issue(d);
  change(d,"session",{id:s.id,title:s.title,people:[person],day:7,mode:"timed",start:540,end:720});
  for(const [index,training,sick] of [[0,90,75],[1,0,0]]) {
    const w=week(d,index);
    assert.deepEqual([w["Training hours"],w["Sick leave"]],[training,sick]);
  }
  attend(d,s,"leftSick",{...fields,keepDate:false});
  assert.equal(week(d)["Total hours"],0);
  assert.equal(week(d,1)["Total hours"],165);
  assert.deepEqual(publishedWeek(d,0),first);
});

test("a mixed outcome checks collisions in every segment and a rejected edit retains the last saved record",()=>{
  const d=demoRota(), s=course(d,0,null,null,180);
  attend(d,s,"absent");
  const prior=structuredClone(d.ledger.attendance);
  for(const start of [545,580,640]) {
    const other=course(d,0,start,start+5);
    assert.throws(()=>attend(d,s,"leftSick",{scheduledStart:540,attendStart:570,attendEnd:630}),/overlaps/);
    assert.deepEqual(d.ledger.attendance,prior);
    change(d,"deleteTraining",{id:other.id});
  }
});

test("whole training sickness cannot take the last available time from a course tied to signed care",()=>{
  const d=demoRota(); duty(d,27,[[1200,480]]);
  change(d,"session",{day:28,title:"Direct hours",people:[person],mode:"direct",context:"separate",credit:960});
  attend(d,d.sessions.at(-1),"full");
  const s=course(d,28,600,660);
  attend(d,s,"absent");
  change(d,"close",{start:0,weeks:4});
  assert.throws(()=>attend(d,s,"sick"),/locked/i);
  assert.equal(d.ledger.attendance[s.id+"-"+person].sickInterval,undefined);
});

test("mixed attendance is one compact card, including previously issued weeks",()=>{
  const d=demoRota(), s=course(d,0,540,1020);
  attend(d,s,"leftSick",{attendStart:600,attendEnd:780,absenceReason:"Private detail"});
  issue(d);
  const compact=()=>personDays(d,publishedWeek(d,0,undefined,undefined,true))[0];
  const expected=[{kind:"Training",title:s.title,status:"Attended",time:"10:00–13:00",duration:"3 h",minutes:180,segments:[
    {label:"Unavailable",time:"09:00–10:00",minutes:60},
    {label:"Attended",time:"10:00–13:00",minutes:180},
    {label:"Unavailable",time:"13:00–17:00",minutes:240},
  ]}];
  assert.deepEqual(compact(),expected);
  const snapshot=d.ledger.publications[0];
  for (const part of snapshot.sessions) if (part.status==="Unavailable") delete part.id;
  assert.deepEqual(compact(),expected);
  assert.equal(hasUnpublishedChanges(d,0),false);
  attend(d,s,"full");
  assert.equal(hasUnpublishedChanges(d,0),true);
  assert.deepEqual(compact(),expected);
  // An ambiguous historical absence remains its own anonymous entry.
  const block=snapshot.trainingBlocks.find(part=>part.status==="Unavailable");
  snapshot.trainingBlocks.push({...block,id:"other-course"});
  assert.equal(compact().length,2);
  assert.ok(compact().some(e=>e.kind==="Unavailable"));
  assert.doesNotMatch(JSON.stringify(compact()),/unpaid|sick|private detail|other-course/i);
});

test("training cards keep different people, courses, dates and provisional bookings separate",()=>{
  const base={id:"A",day:0,people:[person],title:"Briefing",status:"Attended",start:600,end:720};
  const late={...base,status:"Unavailable",unpaid:true,start:540,end:600};
  const sick={...base,status:"Unavailable",start:720,end:780};
  const other=[{...base,id:"B"},{...base,people:["MH002"]},{...base,day:1},{...base,status:"Booked"}];
  const source=[late,...other,sick,base];
  const original=structuredClone(source);
  const cards=groupTrainingAttendance(source,true);
  assert.deepEqual(cards.slice(0,-1),other);
  assert.deepEqual(cards.at(-1).segments.map(s=>s.label),["Unpaid","Attended","Sick leave"]);
  assert.deepEqual(source,original);
});

test("overnight card hours distinguish timed training from a full-day cover reservation",()=>{
  for (const timed of [true,false]) {
    const d=demoRota();
    course(d,7,timed ? 0 : null,timed ? 1440 : null,120);
    duty(d,6,[[1200,480]]);
    d.ledger.publications.push(workingPublication(d,0));
    const [shift]=personDays(d,publishedWeek(d,0,undefined,undefined,true))[6];
    assert.ok(shift.coverDetails.training);
    assert.equal(shift.coverDetails.trainingMinutes,timed ? 480 : undefined);
  }
});

test("Leave attributes rounded training sickness once across sessions on the same duty",()=>{
  const d=demoRota(),shift=duty(d,0,[[480,960]]);
  const sessions=[course(d,0,540,548),course(d,0,600,608),course(d,1,600,660)];
  for (const s of sessions) attend(d,s,"sick");
  const breakdown=()=>{
    const result=[];
    recordedTrainingSickness(d,person,workedEntries(d),(session,day,minutes)=>result.push([session.id,day,minutes]));
    return result;
  };
  assert.deepEqual(breakdown(),[[sessions[0].id,0,15],[sessions[1].id,0,0],[sessions[2].id,1,60]]);
  assert.equal(week(d)["Sick leave"],75);
  change(d,"booking",{person,category:"Sick leave",rows:[{shift:shift.id,day:0,start:540,end:608}]});
  assert.deepEqual(breakdown().map(row=>row[2]),[0,0,60]);
  assert.equal(week(d)["Sick leave"],135);
});
