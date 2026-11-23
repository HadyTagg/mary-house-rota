import test from "node:test";
import assert from "node:assert/strict";
import {demoRota} from "../seed.mjs";
import {alignLeaveAttendance, applyDecision, dayAssignments, handoverRow, payReport, ranges, shiftCredit,
  validate, withdrawalImpact} from "../public/core.js";
import {auditSnapshot} from "../public/audit-model.js";

const actor="fictional.manager", person="MH001";
function change(d,type,fields) {
  applyDecision(d,{type,...fields,rev:d.ledger.rev},actor,"2026-11-19T12:00:00Z");
}
function allocate(d,day,kind,parts) {
  const shift={id:crypto.randomUUID(),person,day,kind,parts,credit:shiftCredit(parts),status:"Confirmed",rev:1};
  validate(d,shift);
  d.shifts.push(shift);
  return shift;
}
function pay(d) {
  return handoverRow(payReport(d,4).find(p=>p.id===person).total);
}

test("MHR-040 withdrawal previews only the worsened part of Monday's Night gap and matches the final handover",()=>{
  const d=demoRota();
  const s=allocate(d,6,"Night",[[1230,480]]);
  change(d,"target",{day:6,band:"Night",counts:{"Registered nurse":1}});
  change(d,"actual",{id:s.id,category:"Care worked",start:60,end:180,actualDay:7,minutes:120,
    extraPaid:30,extraReason:"Allowance",reason:"Worked after midnight"});
  const original=structuredClone(d);
  const impact=withdrawalImpact(d,s);
  assert.deepEqual(impact.deficits.map(g=>[g.day,g.shiftDay,g.start,g.end,g.have,g.need]),[[7,6,60,180,0,1]]);
  assert.deepEqual([impact.pay["Total hours"],impact.pay["Care hours"],impact.pay["Exceptional hours"]],[150,120,30]);
  assert.deepEqual(d,original);
  change(d,"withdraw",{id:s.id,shiftRev:s.rev,reason:"Cancellation"});
  assert.equal(pay(d)["Total hours"],0);
  assert.equal(dayAssignments(d,7).length,0);
});

test("MHR-041/045 civil dates, overlapping intervals and corrections of overnight Split assignments",()=>{
  const d=demoRota();
  for (const parts of [[[450,630],[620,800]],[[1230,30],[15,480]],[[1230,30],[1400,60]]])
    assert.throws(()=>allocate(d,6,"Split",parts),/second interval/);
  const s=allocate(d,6,"Split",[[1230,0],[60,480]]);
  assert.deepEqual(auditSnapshot(d).get("shift/"+s.id).spans,[[6,7]]);
  assert.deepEqual(ranges(s),[[9870,10080],[10140,10560]]);
  const fields={id:s.id,category:"Care worked",actualDay:6,minutes:600,reason:"Checked times"};
  assert.throws(()=>change(d,"actual",{...fields,parts:[[1260,0],[30,480],[540,550]]}),/interval/);
  assert.throws(()=>change(d,"actual",{...fields,parts:[[1260,30],[15,480]]}),/second interval/);
  change(d,"actual",{...fields,parts:[[1260,0],[60,480]]});
  assert.deepEqual(dayAssignments(d,7)[0].available,[[10140,10560]]);
  assert.equal(pay(d)["Care hours"],600);
});

test("MHR-042 a repeated payroll sickness edit restores the original, including any prior partial leave",()=>{
  const d=demoRota(),s=allocate(d,0,"Early",[[450,870]]);
  change(d,"departure",{id:s.id,finish:630,category:"Compassionate leave",worked:180,leave:240,reason:"Left early"});
  const original=structuredClone(d.ledger.actuals[0]);
  for (const reason of ["Correction","Reviewed"]) change(d,"actual",{id:s.id,category:"Sick leave",minutes:420,reason});
  change(d,"clearSickness",{id:s.id,reason:"Restore previous attendance"});
  assert.deepEqual(d.ledger.actuals[0],original);
});

test("MHR-043 a retained whole-sickness original repairs editable extensions once, including after unlock",()=>{
  const d=demoRota(),s=allocate(d,0,"Early",[[450,870]]);
  change(d,"actual",{id:s.id,category:"Care worked",start:420,end:900,minutes:480,extraPaid:60,extraReason:"Allowance",reason:"Extension"});
  change(d,"booking",{person,category:"Sick leave",rows:[{day:0,shift:s.id,start:null,end:null}]});
  const rec=d.ledger.actuals[0];
  Object.assign(rec,{minutes:60,intervals:[[420,450],[870,900]],reconciledLeave:true});
  d.ledger.bookings[0].rows[0].worked=60;
  change(d,"close",{start:0,weeks:4});
  const signed=structuredClone(d.ledger.closed);
  assert.equal(alignLeaveAttendance(d.ledger,d.shifts),0);
  change(d,"unlock",{weeks:4,version:1,reason:"Fix sickness"});
  assert.deepEqual(d.ledger.closed,signed);
  assert.deepEqual([pay(d)["Care hours"],pay(d)["Sick leave"],pay(d)["Exceptional hours"]],[0,420,60]);
  assert.equal(alignLeaveAttendance(d.ledger,d.shifts),0);
});

test("MHR-044 exact short training occupies care even when rounded to zero; legacy partial duration stays capped",()=>{
  const d=demoRota(),s=allocate(d,4,"Custom",[[840,862]]);
  change(d,"session",{title:"Practice",day:4,people:[person],context:"on",mode:"timed",start:840,end:862});
  const session=d.sessions[0].id;
  change(d,"attendance",{session,person,attendanceMode:"partial",attendStart:840,attendEnd:847});
  assert.deepEqual(dayAssignments(d,4)[0].available,[[4*1440+847,4*1440+862]]);
  assert.deepEqual([pay(d)["Care hours"],pay(d)["Training hours"],pay(d)["Weekend hours"]],[15,0,15]);
  s.parts=[[840,900]];s.credit=60;
  const event={...d.sessions[0],start:840,end:900,credit:60};
  d.ledger.attendance[session+"-"+person]={event,day:4,attended:15,paid:30};
  assert.deepEqual([pay(d)["Care hours"],pay(d)["Training hours"],pay(d)["Weekend hours"]],[45,30,45]);
});
