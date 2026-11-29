import test from "node:test";
import assert from "node:assert/strict";
import {demoRota} from "../seed.mjs";
import {affected, applyDecision, canRecordAttendance, staffing, trainingLockedPeriods, validate} from "../public/core.js";

const person="MH001";
function change(data,type,fields) {
  return applyDecision(data,{type,...fields,rev:data.ledger.rev},"fictional.manager","2026-12-28T10:00:00Z");
}
function shift(data,day,parts,kind) {
  const assignment={id:"duty",person,kind,day,parts,status:"Confirmed",rev:1,
    credit:(parts[0][1]-parts[0][0]+1440)%1440};
  validate(data,assignment);
  data.shifts.push(assignment);
}
function workshop(data,day,start,end) {
  change(data,"session",{title:"Fictional workshop",day,start,end,people:[person],mode:"timed",context:"auto"});
  return data.sessions.at(-1);
}

test("a protected overnight duty permits a reasoned payment for an absent attendee in an open period",()=>{
  const data=demoRota();
  shift(data,27,[[1230,480]],"Night");
  const session=workshop(data,28,360,420);
  const absent={session:session.id,person,attendanceMode:"absent"};
  change(data,"attendance",absent);
  change(data,"close",{start:0,weeks:4});
  const signed=structuredClone(data.ledger.closed);
  assert.equal(canRecordAttendance(data,session,person),true);
  assert.deepEqual(trainingLockedPeriods(data,session,person,absent),[]);
  const full={...absent,attendanceMode:"full"};
  assert.equal(trainingLockedPeriods(data,session,person,full)[0].start,0);
  assert.throws(()=>change(data,"attendance",full),/locked/);
  assert.throws(()=>change(data,"attendance",{...absent,paid:30}),/reason/i);
  change(data,"attendance",{...absent,paid:30,reason:"Approved payment"});
  const entry=data.ledger.attendance[session.id+"-"+person];
  assert.deepEqual([entry.attended,entry.paid],[0,30]);
  assert.deepEqual(data.ledger.closed,signed);
  change(data,"close",{start:4,weeks:8});
  assert.equal(canRecordAttendance(data,session,person),false);
  assert.throws(()=>change(data,"attendance",absent),/locked/);
  assert.deepEqual(data.ledger.periods.find(p=>p.start===0),signed);
});

test("corrected and directly booked duties supply the same staffing gap links",()=>{
  for (const corrected of [false,true]) {
    const data=demoRota(), descriptions=[];
    change(data,"target",{band:"Early",day:0,counts:{"Registered nurse":1}});
    shift(data,corrected?1:2,corrected?[[1380,0]]:[[660,900]],"Custom");
    if (corrected) change(data,"actual",{id:"duty",actualDay:2,category:"Care worked",
      minutes:240,start:660,end:900,reason:"Confirmed Wednesday"});
    const session=workshop(data,2,720,780);
    change(data,"attendance",{session:session.id,person,attendanceMode:"full"});
    const gaps=staffing(data,0,detail=>descriptions.push(detail)).filter(g=>g.day===2);
    assert.deepEqual(gaps.map(g=>[g.start,g.end,g.have,g.need]),[[450,660,0,1],[720,780,0,1]]);
    assert.deepEqual(affected(data,gaps[0],descriptions),[]);
    assert.deepEqual(affected(data,gaps[1],descriptions),["duty"]);
    assert.deepEqual(affected(data,gaps[1]),["duty"]);
    assert.ok(gaps.every(g=>!Object.hasOwn(g,"shifts")));
  }
});
