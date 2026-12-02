import test from "node:test";
import assert from "node:assert/strict";
import {demoRota} from "../seed.mjs";
import {applyDecision, canRecordAttendance, trainingImpactDays} from "../public/core.js";

const learner="MH001", colleague="MH002";
const originalDay=2, currentDay=30;
function decide(data,type,fields={}) {
  return applyDecision(data,{type,...fields,rev:data.ledger.rev},"fictional.manager","2026-12-01T12:00:00Z");
}
function movedCourse(retainOnList=true) {
  const data=demoRota();
  const course={title:"Fictional workshop",day:originalDay,mode:"timed",start:540,end:600,people:[learner,colleague]};
  decide(data,"session",course);
  const id=data.sessions.at(-1).id;
  const record=(person,fields={})=>decide(data,"attendance",{session:id,person,attendanceMode:"full",...fields});
  record(learner);
  decide(data,"session",{...course,id,day:currentDay,people:retainOnList ? course.people : [colleague],start:600,end:660});
  record(learner,{keepDate:true});
  record(colleague);
  return {data,session:data.sessions.at(-1),record};
}

test("MHR-153 an independently reconciled attendance stays editable when only the rescheduled group date is signed",()=>{
  for (const onList of [true,false]) {
    const {data,session,record}=movedCourse(onList);
    decide(data,"close",{start:4,weeks:8});
    const frozen=structuredClone(data.ledger.closed);
    const correction={keepDate:true,attendanceMode:"partial",attendStart:550,attendEnd:580};
    assert.deepEqual([...trainingImpactDays(data,session,learner,correction)],[originalDay]);
    assert.equal(canRecordAttendance(data,session,learner),true);
    record(learner,correction);
    assert.equal(data.ledger.attendance[session.id+"-"+learner].attended,30);
    assert.deepEqual(data.ledger.closed,frozen);
    assert.throws(()=>record(learner,{keepDate:false}),/locked/);
    assert.throws(()=>record(colleague,{attendanceMode:"absent"}),/locked/);
    decide(data,"close",{start:0,weeks:4});
    assert.equal(data.ledger.closed.report.find(p=>p.id===learner).total["Training paid"],30);
    assert.deepEqual(data.ledger.periods.find(p=>p.start===4),frozen);
  }
});

test("MHR-153 signing the retained date still protects the original decision, while the other attendee stays editable",()=>{
  const {data,session,record}=movedCourse();
  decide(data,"close",{start:0,weeks:4});
  const frozen=structuredClone(data.ledger.closed);
  assert.equal(canRecordAttendance(data,session,learner),false);
  assert.throws(()=>record(learner,{keepDate:true,attendanceMode:"absent"}),/locked/);
  assert.throws(()=>record(learner,{keepDate:false,attendanceMode:"full"}),/locked/);
  assert.equal(canRecordAttendance(data,session,colleague),true);
  record(colleague,{keepDate:true,attendanceMode:"partial",attendStart:600,attendEnd:615});
  assert.equal(data.ledger.attendance[session.id+"-"+colleague].paid,15);
  assert.deepEqual(data.ledger.closed,frozen);
});

test("MHR-159 original timed courses reserve attendance consistently with allocation and payroll signature",async()=>{
  const {validate,periodReport}=await import("../public/core.js");
  for (const context of [undefined,"separate","auto"]) {
    const data=demoRota();
    const id="historical-course";
    const course={id,title:"Historical workshop",people:[learner],day:2,start:540,end:600,credit:60};
    if (context) course.context=context;
    data.sessions.push(course);
    const shift={id:"early",person:learner,kind:"Early",day:2,parts:[[450,870]],credit:420,status:"Confirmed",rev:1};
    const record=(mode,fields={})=>decide(data,"attendance",{session:id,person:learner,attendanceMode:mode,...fields});
    const pay=()=>periodReport(data,0,4).find(row=>row.id===learner).total;
    if (context!=="auto") assert.throws(()=>validate(data,shift),/group training/);
    record("absent",{paid:30,reason:"Authorised absence payment"});
    validate(data,shift);
    data.shifts.push(shift);
    assert.equal(pay()["Care worked"],420);
    assert.equal(pay()["Training paid"],30);
    if (context==="auto") {
      record("full");
      decide(data,"close",{start:0,weeks:4});
      assert.equal(pay()["Care worked"],360);
      assert.equal(pay()["Training paid"],60);
      continue;
    }

    assert.throws(()=>record("full"),/overlaps/);
    assert.equal(pay()["Training paid"],30);
    // Retain a factual record accepted by earlier releases and test the sign-off guard.
    data.ledger.attendance[id+"-"+learner]={event:{...course},day:2,attended:60,paid:60,fullAttendance:true};
    assert.throws(()=>decide(data,"close",{start:0,weeks:4}),/overlapping attendance/);
    record("absent");
    decide(data,"close",{start:0,weeks:4});
    assert.equal(pay()["Care worked"],420);
    assert.equal(pay()["Training paid"],0);
  }
});
