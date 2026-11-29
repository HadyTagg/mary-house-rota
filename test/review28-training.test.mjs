import test from "node:test";
import assert from "node:assert/strict";
import {demoRota} from "../seed.mjs";
import {applyDecision,shiftCredit,validate} from "../public/core.js";

function setup(finish) {
  const data=demoRota(), person="MH001";
  const change=(type,fields)=>applyDecision(data,{type,rev:data.ledger.rev,...fields},"fixture.manager","2026-11-29T12:00:00Z");
  const shift={id:"sunday",person,day:27,kind:"Night",parts:[[1230,480]],status:"Confirmed",rev:1,credit:690};
  validate(data,shift);
  data.shifts.push(shift);
  change("actual",{id:shift.id,category:"Care worked",actualDay:27,start:1230,end:finish,
    minutes:shiftCredit([[1230,finish]]),reason:"Observed actual finish"});
  return {data,person,change,course:()=>change("session",{title:"Monday training",day:28,people:[person],mode:"timed",start:420,end:480})};
}

test("MHR-148 a session beyond the confirmed finish can be booked or reconciled on either side of the signature",()=>{
  for (const finish of [0,419,420]) {
    for (const bookFirst of [true,false]) {
      const {data,person,change,course}=setup(finish);
      if (bookFirst) course();
      change("close",{start:0,weeks:4});
      const signed=structuredClone(data.ledger.closed);
      if (!bookFirst) course();
      change("attendance",{session:data.sessions[0].id,person,attendanceMode:"full"});
      change("close",{start:4,weeks:8});
      assert.deepEqual(data.ledger.periods[0],signed);
      assert.equal(signed.report[0].total["Care worked"],shiftCredit([[1230,finish]]));
      assert.equal(data.ledger.closed.report[0].total["Training paid"],60);
    }
  }
});

test("MHR-148 one factual minute within the protected duty still locks the neighbouring course",()=>{
  const {data,change,course}=setup(421);
  change("close",{start:0,weeks:4});
  const saved=structuredClone(data);
  assert.throws(course,/Payroll is locked for 30\/11/);
  assert.deepEqual(saved,data);
});
