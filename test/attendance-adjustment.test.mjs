import test from "node:test";
import assert from "node:assert/strict";
import {demoRota} from "../seed.mjs";
import {applyDecision,attendanceLock,coverRanges,periodReport,projectActualAttendance,shiftCredit} from "../public/core.js";
import {bookingRejection} from "../public/audit-model.js";
import {bookingLockedPeriod} from "../public/workforce.js";

function allocate(data,person,day,kind,parts) {
  const shift={id:"duty-"+person,person,day,kind,parts,credit:shiftCredit(parts),status:"Confirmed",rev:1};
  data.shifts.push(shift);
  return shift;
}
function decide(data,type,input) {
  return applyDecision(data,{...input,type,rev:data.ledger.rev},"fixture.manager","2026-11-29T12:00:00Z");
}
function verifyAdjustment(data,shift,input,intervals,paid,weekend) {
  const draft={category:"Care worked",noWork:false,...input};
  const previous=data.ledger.actuals.find(a=>a.id===shift.id);
  const before=structuredClone(data);
  const preview=projectActualAttendance(data,shift,previous,draft);
  assert.deepEqual(data,before);
  assert.deepEqual(coverRanges(shift,preview),intervals);
  assert.equal(preview.minutes,paid);
  assert.equal(preview.weekend,weekend);
  decide(data,"actual",{...draft,id:shift.id,minutes:preview.minutes,reason:"Fictional confirmation"});
  const saved=data.ledger.actuals.find(a=>a.id===shift.id);
  assert.deepEqual(coverRanges(shift,saved),intervals);
  for (const key of ["actualDay","intervals","minutes","weekend","weekendShift","roundedWorkInterval","singleSecondOffset"])
    assert.deepEqual(saved[key],preview[key],key);
}

test("weekly leave, Payroll attendance and restorable work respect the same exclusive midnight boundary",()=>{
  const d=demoRota();
  const duty=(pid,end,day=27)=>allocate(d,pid,day,"Night",[[1230,end]]);
  const planner=duty("MH001",480), payroll=duty("MH002",480), midnight=duty("MH003",0), minute=duty("MH004",1);
  const corrected=duty("MH005",480,26);
  decide(d,"actual",{id:corrected.id,category:"Care worked",actualDay:27,start:1230,end:480,minutes:690,reason:"Recorded Night"});
  decide(d,"booking",{person:planner.person,category:"Compassionate leave",rows:[{day:27,shift:planner.id,start:1230,end:480,useDutyTimes:true}]});
  for (const shift of [payroll,midnight,minute,corrected])
    decide(d,"actual",{id:shift.id,category:"Compassionate leave",minutes:shift.credit,reason:"Whole duty"});
  decide(d,"close",{start:4,weeks:8});
  const lock=attendanceLock(d,27,payroll);
  assert.equal(lock.start,4);
  const booking=d.ledger.bookings[0];
  assert.equal(bookingLockedPeriod(d,booking.person,booking.rows),lock);
  assert.equal(attendanceLock(d,27,midnight),undefined);
  for (const shift of [minute,corrected]) assert.equal(attendanceLock(d,shift.day,shift),lock);
  const restored={category:"Care worked",intervals:[[28*1440,28*1440+1]],minutes:0};
  assert.equal(bookingLockedPeriod(d,midnight.person,[{day:27,shift:midnight.id,original:restored}]),lock);
  assert.equal(bookingLockedPeriod(d,"MH010",[{day:27,creditShift:corrected.id}]),undefined);
  const before=structuredClone(d);
  assert.throws(()=>decide(d,"actual",{id:payroll.id,minutes:690,category:"Maternity leave",reason:"Change"}),/28\/12\/2026/);
  assert.deepEqual(d,before);
  const pay=periodReport(d,0,4).find(r=>r.id===payroll.person).rows[3];
  assert.equal(pay["Compassionate leave"],690);
});

test("rejected annual credit indexes the signed carry-in date only while the linked duty belongs to the employee",()=>{
  const d=demoRota(), shift=allocate(d,"MH006",27,"Night",[[1230,480]]);
  decide(d,"booking",{person:shift.person,category:"Annual leave",rows:[{day:27,creditShift:shift.id,leave:120}]});
  decide(d,"close",{start:4,weeks:8});
  const cancel={id:d.ledger.bookings[0].id,rows:[]};
  assert.throws(()=>decide(d,"booking",cancel),/28\/12\/2026/);
  assert.deepEqual(bookingRejection(d,cancel).spans,[[27,28]]);
  shift.person="MH007";
  assert.deepEqual(bookingRejection(d,cancel).spans,[[27,27]]);
  assert.equal(bookingLockedPeriod(d,"MH006",d.ledger.bookings[0].rows),undefined);
});
test("preview and commit retain exact short work and round the combined Split once",()=>{
  const d=demoRota();
  const tiny=allocate(d,"MH001",0,"Custom",[[450,455]]);
  verifyAdjustment(d,tiny,{},[[450,455]],0,0);
  verifyAdjustment(d,tiny,{start:450,end:455},[[450,455]],0,0);
  verifyAdjustment(d,tiny,{noWork:true},[],0,0);
  const split=allocate(d,"MH002",0,"Split",[[450,454],[600,604]]);
  verifyAdjustment(d,split,{parts:split.parts},[[450,454],[600,604]],15,0);
  verifyAdjustment(d,split,{parts:[[450,454],[600,603]]},[[450,454],[600,603]],0,0);
  const before=structuredClone(d);
  assert.throws(()=>projectActualAttendance(d,tiny,null,{category:"Care worked",start:450}),/both actual times/);
  assert.deepEqual(d,before);
});

test("the confirmed Friday date determines the weekend estimate and saved credit",()=>{
  const d=demoRota(), thursday=allocate(d,"MH001",3,"Custom",[[1380,60]]), friday=allocate(d,"MH002",4,"Custom",[[840,1020]]);
  const intervals=[[4*1440+840,4*1440+1020]];
  for (const late of [840,855]) {
    decide(d,"shiftTimes",{day:4,times:{Early:[450,870],Late:[late,1260],"Long day":[450,1260],Night:[1230,480]}});
    verifyAdjustment(d,thursday,{actualDay:4,start:840,end:1020},intervals,180,1020-late);
    verifyAdjustment(d,friday,{},intervals,180,1020-late);
  }
});

test("a reopened corrected Split and its second-only correction keep their dated work and payroll owner",()=>{
  const d=demoRota(), split=allocate(d,"MH001",6,"Split",[[1200,1320],[60,180]]);
  const monday=[7*1440+1200,7*1440+1320],tuesday=[8*1440+60,8*1440+180];
  const draft={parts:split.parts,actualDay:7,secondDayOffset:1,extraPaid:60,extraReason:"Fictional allowance"};
  verifyAdjustment(d,split,draft,[monday,tuesday],240,0);
  verifyAdjustment(d,split,draft,[monday,tuesday],240,0);
  verifyAdjustment(d,split,{...draft,parts:[[60,180]],secondDayOffset:null,actualDay:8,singleSecondOffset:1},[tuesday],120,0);
  const record=d.ledger.actuals.find(a=>a.id===split.id);
  assert.equal(record.extraPaid,60);
  assert.equal(record.extraReason,"Fictional allowance");
  const pay=periodReport(d,0,4).find(r=>r.id===split.person).rows;
  assert.equal(pay[0]["Care worked"],120);
  assert.equal(pay[1]["Care worked"],0);
});

test("the departure lock follows the corrected Split across payroll periods and preserves its signed version",()=>{
  const d=demoRota();
  const parts=[[1230,1410],[60,480]];
  const split=allocate(d,"MH033",61,"Split",parts);
  const midnight=allocate(d,"MH034",62,"Night",[[1230,0]]);
  decide(d,"actual",{id:split.id,category:"Care worked",actualDay:62,parts,minutes:600,reason:"Working dates confirmed"});
  decide(d,"close",{start:9,weeks:13});
  const frozen=structuredClone(d.ledger.closed);
  assert.equal(attendanceLock(d,split.day,split).start,9);
  assert.equal(attendanceLock(d,midnight.day,midnight),undefined);
  const departure={id:split.id,absenceDay:63,finish:240,category:"Sick leave",worked:360,leave:240,reason:"Fictional early departure"};
  const before=structuredClone(d);
  assert.throws(()=>decide(d,"departure",departure),/01\/02\/2027.*28\/02\/2027/);
  assert.deepEqual(d,before);
  decide(d,"unlock",{weeks:13,version:1,reason:"Authorised review"});
  assert.equal(attendanceLock(d,split.day,split),undefined);
  decide(d,"departure",departure);
  const report=periodReport(d,5,9).find(p=>p.id===split.person).rows[3];
  assert.deepEqual([report["Care worked"],report["Sick leave"]],[360,240]);
  assert.deepEqual(d.ledger.periods.find(p=>p.weeks===13 && p.version===1),frozen);
});
