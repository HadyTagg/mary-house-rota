import test from "node:test";
import assert from "node:assert/strict";
import {demoRota} from "../seed.mjs";
import {applyDecision,existingOperation,saveMetadata,shiftCredit,periodReport} from "../public/core.js";
import {auditChanges,auditSnapshot} from "../public/audit-model.js";
import {publishedWeek} from "../published.mjs";

function decide(data,type,fields) {
  applyDecision(data,{type,rev:data.ledger.rev,...fields},"manager","2026-12-03T10:00:00Z");
}
function allocation(data,person="MH001",day=1) {
  const parts=[[480,960]];
  const shift={person,day,id:"shift-"+person,rev:1,kind:"Custom",status:"Confirmed",parts,credit:shiftCredit(parts)};
  data.shifts.push(shift);
  return shift;
}
const publish=data=>decide(data,"publish",{week:0,reason:"Issue week"});

test("shift notes follow their assignment and publication, including whole-week time off",()=>{
  const d=demoRota(), a=allocation(d), b=allocation(d,"MH002");
  const input={...a,shiftNote:"  Bring the folder  ",operation:crypto.randomUUID()};
  saveMetadata(d,a,null,input,"manager");
  assert.equal(existingOperation(d.ledger,input,"manager").id,a.id);
  assert.throws(()=>existingOperation(d.ledger,{...input,shiftNote:"Different text"},"manager"),/different booking/);
  assert.throws(()=>decide(d,"shiftNote",{id:a.id,shiftNote:"x".repeat(1001)}),/1,000/);
  const pay=periodReport(d,0,1);
  decide(d,"shiftNote",{id:a.id,shiftNote:"Updated"});
  assert.deepEqual(periodReport(d,0,1),pay);
  decide(d,"booking",{person:a.person,week:0,weekMinutes:2100,category:"Compassionate leave",absenceReason:"A private matter"});
  publish(d);
  const issue=publishedWeek(d,0), rows=issue.groups.flatMap(g=>g.staff);
  const rowFor=shift=>rows.find(row=>row.name===d.people.find(p=>p.id===shift.person).name);
  assert.ok(rowFor(a).days[a.day].some(entry=>entry.kind==="Unavailable" && entry.shiftNote==="Updated"));
  assert.ok(rowFor(b).days[b.day].every(entry=>!entry.shiftNote));
  assert.ok(!JSON.stringify(d.ledger.publications).includes("A private matter"));
  decide(d,"shiftNote",{id:a.id,shiftNote:""});
  assert.deepEqual(publishedWeek(d,0),issue);
  publish(d);
  assert.ok(!JSON.stringify(publishedWeek(d,0)).includes("Updated"));
});

test("absence reasons survive legacy amendments, clear explicitly and stay out of audit and staff publications",()=>{
  const d=demoRota(), shift=allocation(d), id=shift.id;
  const actual={id,category:"Sick leave",minutes:480,reason:"Payroll correction"};
  decide(d,"actual",{...actual,absenceReason:"Original private reason"});
  decide(d,"actual",actual);
  assert.equal(d.ledger.actuals[0].absenceReason,"Original private reason");
  const sick={person:shift.person,category:"Sick leave",rows:[{day:shift.day,shift:id,start:null,end:null}]};
  decide(d,"booking",sick);
  const bookingId=d.ledger.bookings[0].id;
  assert.equal(d.ledger.bookings[0].absenceReason,"Original private reason");
  const before=auditSnapshot(d);
  decide(d,"booking",{...sick,id:bookingId,absenceReason:"New private reason"});
  const events=auditChanges(before,auditSnapshot(d),"booking","edit");
  assert.ok(events.some(e=>e.changes.absenceReason?.changed));
  assert.ok(!JSON.stringify(events).includes("private reason"));
  decide(d,"booking",{...sick,id:bookingId});
  assert.equal(d.ledger.bookings[0].absenceReason,"New private reason");
  publish(d);
  for (const item of [d.ledger.publications.at(-1),publishedWeek(d,0)]) {
    assert.ok(!JSON.stringify(item).includes("private reason"));
    assert.ok(!JSON.stringify(item).includes("absenceReason"));
  }
  decide(d,"booking",{...sick,id:bookingId,absenceReason:" "});
  assert.equal(d.ledger.bookings[0].absenceReason,undefined);
  decide(d,"booking",{id:bookingId,rows:[]});
  decide(d,"departure",{id,category:"Sick leave",finish:720,worked:240,leave:240,reason:"Correction",absenceReason:"Departure reason"});
  assert.equal(d.ledger.actuals[0].absenceReason,"Departure reason");
  decide(d,"actual",{id,category:"Care worked",minutes:480,reason:"Restored attendance"});
  assert.equal(d.ledger.actuals[0].absenceReason,undefined);
});

test("a missed training session has a private editable reason until attendance is restored",()=>{
  const d=demoRota(), person="MH001";
  decide(d,"session",{title:"Handover",day:2,start:600,end:660,unpaid:0,credit:60,people:[person],mode:"timed"});
  const session=d.sessions[0].id, att={session,person,attendanceMode:"absent"};
  decide(d,"attendance",{...att,absenceReason:"Private training reason"});
  const entry=()=>d.ledger.attendance[session+"-"+person];
  assert.equal(entry().absenceReason,"Private training reason");
  decide(d,"attendance",att);
  assert.equal(entry().absenceReason,"Private training reason");
  publish(d);
  assert.ok(!JSON.stringify(d.ledger.publications.at(-1)).includes("Private training reason"));
  decide(d,"attendance",{...att,attendanceMode:"full"});
  assert.equal(entry().absenceReason,undefined);
});
