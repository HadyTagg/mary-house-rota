import test from "node:test";
import assert from "node:assert/strict";
import {demoRota} from "../seed.mjs";
import {
  applyDecision, dayAssignments, issueConflicts, payReport, shiftCredit, validate,
} from "../public/core.js";
import {rejectedTrainingScope} from "../public/audit-model.js";
import {publishedWeek} from "../published.mjs";

const a="MH001", b="MH002";
const stamp="2026-11-29T12:00:00Z";

function decide(d,type,fields) {
  applyDecision(d,{type,rev:d.ledger.rev,...fields},"fictional.manager",stamp);
}
function shift(d,person,day,parts,kind="Night") {
  const s={id:"duty-"+(d.shifts.length+1),person,day,kind,parts,
    credit:shiftCredit(parts),status:"Confirmed",rev:1};
  validate(d,s);
  d.shifts.push(s);
  return s;
}
function correct(d,s,day,start,end) {
  decide(d,"actual",{id:s.id,category:"Care worked",actualDay:day,start,end,
    minutes:shiftCredit([[start,end]]),reason:"Factual attendance"});
}
function course(d,day,people,fields={}) {
  decide(d,"session",{day,people,title:"Fictional course",mode:"timed",start:540,end:600,...fields});
  return d.sessions.at(-1).id;
}
function attendance(d,session,person,fields={}) {
  decide(d,"attendance",{session,person,attendanceMode:"full",...fields});
}
function agree(d,from,to) {
  decide(d,"agreement",{person:a,from,to,days:[0,1,2,3,4,5,6],kinds:["Early"],
    firm:true,start:null,end:null,limit:null,maxShifts:null,notes:""});
}
const publish=(d,week)=>decide(d,"publish",{week,reason:"Fictional handover"});
const sign=(d,start=0)=>decide(d,"close",{start,weeks:start+4});

test("MHR-141 the reviewed course uses the chosen date, factual attendance and independent payment",()=>{
  for (const [mode,paid,expected] of [["absent",null,0],["absent",15,0],["partial",null,30]]) {
    const d=demoRota(),sid=course(d,2,[a]);
    const fields={attendanceMode:mode,paid,reason:paid==null ? "" : "Approved attendance allowance",
      ...(mode==="partial" ? {attendStart:552,attendEnd:582} : {})};
    attendance(d,sid,a,fields);
    course(d,9,[a],{id:sid});
    attendance(d,sid,a,{...fields,keepDate:false});
    const entry=d.ledger.attendance[sid+"-"+a];
    assert.equal(entry.day,9);
    assert.equal(entry.attended,expected);
    assert.equal(entry.paid,paid ?? expected);
    sign(d);
    assert.deepEqual(d.ledger.closed.report[0].rows.slice(0,2).map(r=>r["Training paid"]),[0,paid ?? expected]);
  }
});

test("MHR-142 reschedule the open group without touching a former attendee's signed course",()=>{
  const d=demoRota(),sid=course(d,2,[a,b]);
  attendance(d,sid,a);
  publish(d,0);
  course(d,29,[b],{id:sid,title:"New course"});
  attendance(d,sid,a,{keepDate:true});
  sign(d);
  const signed=structuredClone(d.ledger.closed);
  const event=structuredClone(d.ledger.attendance[sid+"-"+a]);
  const issue=publishedWeek(d,0);
  course(d,30,[b],{id:sid,title:"Revised new course"});
  assert.deepEqual(d.ledger.attendance[sid+"-"+a],event);
  const saved=structuredClone(d);
  assert.throws(()=>course(d,31,[a,b],{id:sid}),/Payroll is locked/);
  assert.throws(()=>course(d,3,[b],{id:sid}),/Payroll is locked/);
  assert.throws(()=>decide(d,"deleteTraining",{id:sid,reason:"Fictional removal"}),/Unlock/);
  assert.deepEqual(d,saved);
  attendance(d,sid,b);
  publish(d,4);
  sign(d,4);
  assert.deepEqual(publishedWeek(d,0),issue);
  assert.deepEqual(d.ledger.periods[0],signed);
  assert.equal(signed.report[0].total["Training paid"],60);
  assert.equal(d.ledger.closed.report[1].total["Training paid"],60);
});

test("MHR-143 enforce a working agreement only on issues reached by the corrected duty",()=>{
  const d=demoRota(),s=shift(d,a,6,[[1230,0]]);
  publish(d,0);
  const sunday=structuredClone(d.ledger.publications[0]);
  correct(d,s,7,660,900);
  publish(d,1);
  agree(d,7,13);
  assert.deepEqual(issueConflicts(d,0),[]);
  publish(d,0);
  const before=structuredClone(d);
  assert.throws(()=>publish(d,1),/Mon 7 Dec 11:00–15:00/);
  assert.deepEqual(d,before);
  assert.deepEqual(d.ledger.publications[0],sunday);
  assert.equal(payReport(d,4)[0].rows[0]["Care worked"],240);
  assert.equal(payReport(d,4)[0].rows[1]["Care worked"],0);
});

test("MHR-143 one minute across a week boundary brings the whole working duty into the next issue",()=>{
  // Each issue that carries work checks the agreement on the owning start date.
  for (const [finish,reachesMonday] of [[1439,false],[0,false],[1,true]]) {
    const d=demoRota();
    shift(d,a,6,[[1260,finish]]);
    agree(d,6,6);
    assert.equal(issueConflicts(d,0).length,1);
    assert.equal(issueConflicts(d,1).length,Number(reachesMonday));
  }
});

test("MHR-144 list the corrected civil duty even when all of its floor time is in training",()=>{
  for (const [planned,day] of [[6,7],[27,28],[34,35]]) {
    const d=demoRota(),s=shift(d,a,planned,[[1230,0]]);
    correct(d,s,day,540,600);
    shift(d,b,day,[[540,600]],"Custom");
    const sid=course(d,day,[a,b]);
    const absolute=minute=>day*1440+minute;
    const cases=[["booked",null],["full",null],["partial",541],["absent",null]];
    for (const [mode,partialStart] of cases) {
      if (mode!=="booked") for (const id of [a,b])
        attendance(d,sid,id,{attendanceMode:mode,...(partialStart==null ? {} : {attendStart:partialStart,attendEnd:600})});
      const rows=dayAssignments(d,day);
      assert.equal(rows.length,2,mode);
      const expected=mode==="absent" ? [[absolute(540),absolute(600)]] :
        mode==="partial" ? [[absolute(540),absolute(541)]] : [];
      for (const row of rows) {
        assert.deepEqual(row.available,expected);
        assert.deepEqual(row.work,[[absolute(540),absolute(600)]]);
        assert.equal(row.carryIn,false);
      }
    }
  }
});

test("MHR-142 blocked course amendments index only affected employees and civil dates",()=>{
  const d=demoRota(),sid=course(d,2,[a,b]);
  attendance(d,sid,a);
  course(d,29,[b],{id:sid});
  attendance(d,sid,a,{keepDate:true});
  sign(d);
  const fields={id:sid,title:"Current group",day:4,people:[b],mode:"timed",start:540,end:600};
  assert.throws(()=>decide(d,"session",fields),/Payroll is locked/);
  const amended=rejectedTrainingScope(d,{type:"session",...fields});
  assert.deepEqual(amended.people,[b]);
  assert.deepEqual(amended.spans,[[4,4],[29,29]]);
  const deleted=rejectedTrainingScope(d,{type:"deleteTraining",id:sid});
  assert.deepEqual(new Set(deleted.people),new Set([a,b]));
  assert.deepEqual(deleted.spans,[[2,2],[29,29]]);
});

test("MHR-145 five and seven minutes of time off stay factual while eight minutes earn a quarter hour",()=>{
  for (const category of ["Compassionate leave","Maternity leave"]) {
    for (const span of [5,7,8]) {
      const d=demoRota(),s=shift(d,a,9,[[450,450+span]],"Custom");
      shift(d,b,9,[[450,450+span]],"Custom");
      decide(d,"actual",{id:s.id,category,minutes:shiftCredit(s.parts),reason:"Confirmed time off"});
      decide(d,"booking",{person:b,category,rows:[{day:9,shift:d.shifts[1].id,start:450,end:450+span,useDutyTimes:true}]});
      const rows=dayAssignments(d,9);
      assert.equal(rows.length,2);
      assert.ok(rows.every(r=>!r.available.length));
      publish(d,1);
      const cells=publishedWeek(d,1).groups.flatMap(g=>g.staff).filter(p=>p.days[2].length);
      assert.equal(cells.length,2);
      for (const p of cells) assert.equal(p.days[2][0].kind,"Unavailable");
      sign(d);
      for (const r of d.ledger.closed.report.slice(0,2)) {
        assert.equal(r.total[category],span<8 ? 0 : 15);
        assert.equal(r.total["Care worked"],0);
      }
    }
  }
});
