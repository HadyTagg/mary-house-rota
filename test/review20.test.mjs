import test from "node:test";
import assert from "node:assert/strict";
import {applyDecision,trainingToReconcile} from "../public/core.js";
import {demoRota} from "../seed.mjs";

test("MHR-108 direct sessions share exact free minutes and paid overrides do not consume them",()=>{
  const d=demoRota(),person="MH001";
  const decide=(type,input)=>applyDecision(d,{type,...input,rev:d.ledger.rev},"fixture.manager","2026-11-21T12:00:00Z");
  function attend(title,credit) {
    decide("session",{title,people:[person],day:0,mode:"direct",credit});
    const session=d.sessions.at(-1).id;
    decide("attendance",{person,session,attendanceMode:"full"});
    return session;
  }
  attend("First course",60);
  const extra=attend("Short workshop",5);
  const shift={person,day:0,kind:"Custom",status:"Confirmed",rev:1};
  for (const [id,parts,credit,category] of [["first",[[0,720]],720,"Sick leave"],["second",[[780,0]],660,"Compassionate leave"]]) {
    d.shifts.push({...shift,id,parts,credit});
    decide("actual",{id,category,minutes:credit,reason:"Booked off"});
  }
  const conflicts=trainingToReconcile(d,0,4);
  assert.equal(conflicts.length,2);
  assert.ok(conflicts.every(r=>r.reason.includes("65 minutes attended, 60 minutes available")));
  decide("attendance",{person,session:extra,attendanceMode:"absent",paid:15,reason:"Authorised payment"});
  assert.deepEqual(trainingToReconcile(d,0,4),[]);
  decide("close",{start:0,weeks:4});
  const row=d.ledger.closed.report.find(p=>p.id===person).rows[0];
  assert.equal(row["Training attended"],60);
  assert.equal(row["Training paid"],75);
});
