import test from "node:test";
import assert from "node:assert/strict";
import {demoRota} from "../seed.mjs";
import {alignLeaveAttendance,applyDecision,coverRanges,learningActivities,payReport,shiftCredit,validate} from "../public/core.js";
import {bookingRowShift} from "../public/workforce.js";

const nurse="MH001",other="MH002";
function decide(d,type,fields) {
  return applyDecision(d,{type,rev:d.ledger.rev,...fields},"fictional.manager","2026-11-28T21:00:00Z");
}
function allocate(d,day,parts,person=nurse) {
  const shift={id:crypto.randomUUID(),day,kind:parts.length===2 ? "Split" : "Custom",
    person,parts,status:"Confirmed",credit:shiftCredit(parts),rev:1};
  validate(d,shift);d.shifts.push(shift);return shift;
}
function separateCourse(d) {
  decide(d,"session",{title:"Independent course",mode:"direct",context:"separate",credit:420,day:28,people:[nurse]});
  decide(d,"attendance",{person:nurse,session:d.sessions.at(-1).id,attendanceMode:"full"});
}
const sign=d=>decide(d,"close",{start:0,weeks:4});
function lockedCapacity(error) {
  assert.match(error.message,/Payroll is locked.*420 minutes attended, 360 minutes available/);
  assert.deepEqual(error.conflictScope.spans,[[27,27],[28,28]]);
  assert.deepEqual(error.conflictScope.people,[nurse]);
  return true;
}

test("MHR-131 signed neighbouring care protects separate attendance across allocation, edits, copy and Payroll",()=>{
  const d=demoRota();
  allocate(d,27,[[1380,960]]);separateCourse(d);sign(d);
  const frozen=structuredClone(d.ledger.closed);
  assert.throws(()=>allocate(d,28,[[960,1080]]),lockedCapacity);
  allocate(d,35,[[480,540]],other);allocate(d,35,[[960,1080]]);
  const before=structuredClone(d);
  assert.throws(()=>decide(d,"copyWeek",{week:5,to:4}),lockedCapacity);
  assert.deepEqual(d,before);
  const allowed=allocate(d,28,[[960,1020]]);
  assert.throws(()=>validate(d,{...allowed,parts:[[960,1080]],credit:120}),lockedCapacity);
  assert.throws(()=>decide(d,"actual",{id:allowed.id,category:"Care worked",minutes:120,start:960,end:1080,reason:"Check attendance"}),lockedCapacity);
  assert.ok(!d.ledger.actuals.some(a=>a.id===allowed.id));
  decide(d,"close",{start:4,weeks:8});
  assert.deepEqual(d.ledger.periods[0],frozen);
  assert.equal(frozen.report[0].total["Care worked"],1020);
  const week=d.ledger.closed.report[0].rows[0];
  assert.equal(week["Care worked"],60);assert.equal(week["Training paid"],420);
});

test("MHR-131 restoring care by cancelling leave is atomic while the neighbouring duty is signed",()=>{
  const d=demoRota();allocate(d,27,[[1380,960]]);
  const pickup=allocate(d,28,[[960,1080]]);
  decide(d,"booking",{person:nurse,category:"Annual leave",rows:[{day:28,shift:pickup.id,start:null,end:null}]});
  separateCourse(d);sign(d);const saved=structuredClone(d);
  assert.throws(()=>decide(d,"booking",{id:d.ledger.bookings[0].id,rows:[]}),lockedCapacity);
  assert.deepEqual(d,saved);
});

test("MHR-132 weekend eligibility follows a Split's first confirmed duty and care stays in its payroll week",()=>{
  const d=demoRota(),parts=[[1200,1320],[60,180]];
  const corrected=allocate(d,6,parts);allocate(d,7,parts,other);allocate(d,6,parts,"MH003");
  decide(d,"actual",{id:corrected.id,parts,actualDay:7,secondDayOffset:1,category:"Care worked",minutes:240,reason:"Confirmed dates"});
  const report=payReport(d,4);
  for (const [id,week,premium] of [[nurse,0,0],[other,1,0],["MH003",0,240]]) {
    const row=report.find(p=>p.id===id);
    assert.equal(row.rows[week]["Care worked"],240);assert.equal(row.total["Weekend worked"],premium);
  }
});

test("MHR-133 both absence routes retain exact cover when the worked portion rounds to zero",()=>{
  for (const end of [455,870]) for (const route of ["booking","departure"]) {
    const d=demoRota(),s=allocate(d,0,[[450,end]]),finish=end===870 ? 455 : 453;
    if (route==="booking") decide(d,route,{person:nurse,category:"Sick leave",rows:[{day:0,shift:s.id,
      start:finish,end,absenceDay:0,departure:true}]});
    else decide(d,route,{id:s.id,finish,worked:0,leave:end===870 ? 420 : 0,category:"Sick leave",reason:"Fictional departure"});
    assert.deepEqual(coverRanges(s,d.ledger.actuals[0]),[[450,finish]]);
    sign(d);
    assert.equal(d.ledger.closed.report[0].total["Care worked"],0);
    assert.equal(d.ledger.closed.report[0].total["Sick leave"],end===870 ? 420 : 0);
  }
});

test("MHR-133 recover an editable five-minute departure without rewriting a signed handover",()=>{
  const d=demoRota(),s=allocate(d,0,[[450,870]]);
  decide(d,"departure",{id:s.id,finish:455,worked:0,leave:420,category:"Sick leave",reason:"Left sick"});
  const record=d.ledger.actuals[0];
  delete record.intervals;delete record.roundedWorkInterval;delete record.reconciledLeave;
  sign(d);const original=structuredClone(d.ledger.closed);
  assert.equal(alignLeaveAttendance(d.ledger,d.shifts),0);
  decide(d,"unlock",{weeks:4,version:1,reason:"Review recorded departure"});
  assert.deepEqual(coverRanges(s,d.ledger.actuals.find(a=>a.id===s.id)),[[450,455]]);
  assert.equal(alignLeaveAttendance(d.ledger,d.shifts),0);
  assert.deepEqual(original,d.ledger.closed);
});

test("MHR-134 annual credit keeps its origin after reassignment without acquiring the other person's lock",()=>{
  const d=demoRota(),s=allocate(d,7,[[450,870]]),row={day:7,creditShift:s.id,leave:120};
  decide(d,"booking",{person:nurse,category:"Annual leave",rows:[row]});
  const id=d.ledger.bookings[0].id;
  assert.equal(bookingRowShift(d,nurse,row),s);
  const moved={...s,person:other,day:28};validate(d,moved);Object.assign(s,moved);
  assert.equal(bookingRowShift(d,nurse,row),undefined);
  decide(d,"close",{start:4,weeks:8});const snapshot=structuredClone(d.ledger.closed);
  decide(d,"booking",{id,rows:[{...row,leave:180}]});
  assert.equal(d.ledger.bookings[0].rows[0].creditShift,s.id);
  assert.equal(payReport(d,4)[0].total["Annual leave"],180);
  decide(d,"booking",{id,rows:[]});assert.equal(payReport(d,4)[0].total["Annual leave"],0);
  assert.deepEqual(d.ledger.closed,snapshot);
});

test("MHR-135 a retained attendance carries the historical course title, a new occurrence uses its own title",()=>{
  const d=demoRota(),details={mode:"timed",people:[nurse,other],start:540,end:600};
  decide(d,"session",{...details,day:0,title:"First Aid"});const id=d.sessions.at(-1).id;
  const attend=(person,keepDate)=>decide(d,"attendance",{session:id,person,attendanceMode:"full",keepDate});
  attend(nurse,true);
  decide(d,"session",{...details,id,day:7,title:"Fire Drill"});
  attend(nurse,true);attend(other,false);
  assert.deepEqual(learningActivities(d).map(a=>[a.people[0],a.day,a.title]),
    [[nurse,0,"First Aid"],[other,7,"Fire Drill"]]);
  sign(d);assert.equal(d.ledger.closed.report[0].total["Training paid"],60);
});
