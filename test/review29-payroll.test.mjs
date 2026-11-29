import test from "node:test";
import assert from "node:assert/strict";
import {demoRota} from "../seed.mjs";
import {
  applyDecision, coverRanges, handoverRow, shiftCredit, staffing, validate,
} from "../public/core.js";

test("MHR-157 a sickness cancellation restores factual cover separately from exceptional pay",()=>{
  for (const duration of [3,5,7,8,15]) for (const prior of ["rostered","confirmed","no work"]) {
    for (const exceptional of [0,30]) {
      const d=demoRota(), person="MH001", start=450, parts=[[start,start+duration]];
      const shift={id:"short-duty",day:0,person,kind:"Early",parts,credit:shiftCredit(parts),status:"Confirmed",rev:1};
      const decide=(type,fields)=>applyDecision(d,{type,...fields,rev:d.ledger.rev},"fictional.manager","2026-11-29T05:00:00Z");
      decide("target",{day:0,band:"Early",counts:{"Registered nurse":1}});
      validate(d,shift);
      d.shifts.push(shift);
      if (prior!=="rostered") {
        const attendance=prior==="confirmed" ? {start,end:start+duration,minutes:shift.credit} : {minutes:0,noWork:true};
        decide("actual",{id:shift.id,category:"Care worked",reason:"Factual prior outcome",...attendance});
      }
      const active=()=>d.ledger.actuals.find(a=>a.id===shift.id);
      const original=coverRanges(shift,active());
      const sick={id:shift.id,category:"Sick leave",minutes:shift.credit,reason:"Reported sickness"};
      decide("actual",sick);
      assert.deepEqual(coverRanges(shift,active()),[]);
      if (exceptional) decide("actual",{...sick,extraPaid:exceptional,extraReason:"Approved allowance"});
      decide("clearSickness",{id:shift.id,reason:"Sickness corrected"});
      assert.deepEqual(coverRanges(shift,active()),original);
      const gap=staffing(d,0).find(g=>g.day===0 && g.role==="Registered nurse" && g.band==="Early");
      assert.equal(gap.start,prior==="no work" ? start : start+duration);
      decide("close",{start:0,weeks:4});
      const row=handoverRow(d.ledger.closed.report.find(p=>p.id===person).rows[0]);
      assert.equal(row["Care hours"],prior==="no work" ? 0 : shift.credit);
      assert.equal(row["Sick leave"],0);
      assert.equal(row["Exceptional hours"],exceptional);
    }
  }
});
