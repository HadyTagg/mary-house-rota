import test from "node:test";
import assert from "node:assert/strict";
import {demoRota} from "../seed.mjs";
import {applyDecision, periodReport, coverRanges, upgradeLedger, workedEntries, trainingToReconcile} from "../public/core.js";

function fixture() {
  const d=demoRota(), person="MH001", day=0, id="test-long";
  const shift={id,person,day,kind:"Long day",parts:[[450,1260]],credit:810,rev:1,status:"Confirmed"};
  d.shifts.push(shift);
  const change=(type,input)=>applyDecision(d,{type,rev:d.ledger.rev,...input},"manager","2026-11-30T18:00:00Z");
  const pay=(extraPaid)=>change("exceptionalPay",{person,day,id,extraPaid,reason:"Approved credit"});
  const report=()=>periodReport(d,0,4,person).find(p=>p.id===person);
  return {d,shift,person,day,id,change,pay,report};
}

test("exceptional pay leaves assumed attendance and cover intact and follows its recipient through sign-off and unlock",()=>{
  const {d,shift,id,person,day,change,pay,report}=fixture();
  pay(60);
  assert.equal(d.ledger.actuals.length,0);
  assert.deepEqual(coverRanges(shift,workedEntries(d).get(id)),[[450,1260]]);
  assert.deepEqual([report().total["Care worked"],report().total["Exceptional paid credit"]],[810,60]);
  change("close",{start:0,weeks:4});
  const signed=structuredClone(d.ledger.closed);
  assert.throws(()=>pay(120),/locked/i);
  change("unlock",{weeks:4,version:1,reason:"Correction"});
  assert.equal(d.ledger.actuals.length,0);
  pay(90);
  assert.deepEqual(d.ledger.closed,signed);
  change("withdraw",{id,reason:"Cancelled duty"});
  assert.deepEqual(report().entries,[{id,day,creditOnly:true,exceptional:90}]);
  pay(0);
  assert.equal(report().entries.length,0);
  assert.throws(()=>change("exceptionalPay",{person:"MH002",day,id,extraPaid:60,reason:"Wrong person"}));
});

test("pay overrides replace historical credit exactly once through paired leave, amendment, cancellation and restoration",()=>{
  const {d,id,shift,day,person,change,pay,report}=fixture();
  change("actual",{id,category:"Care worked",minutes:810,extraPaid:60,extraReason:"Prior credit",reason:"Shift attended"});
  change("departure",{id,finish:855,worked:405,leave:405,category:"Annual leave",reason:"Annual leave"});
  change("booking",{person,category:"Sick leave",rows:[{shift:id,day,start:540,end:600}]});
  const original=structuredClone(d.ledger.actuals);
  const cover=coverRanges(shift,workedEntries(d).get(id));
  pay(90); pay(90);
  assert.deepEqual(d.ledger.actuals,original);
  assert.deepEqual(coverRanges(shift,workedEntries(d).get(id)),cover);
  assert.deepEqual(["Care worked","Sick leave","Annual leave","Exceptional paid credit"].map(k=>report().total[k]),[345,60,405,90]);
  change("booking",{id:d.ledger.bookings[0].id,rows:[]});
  assert.equal(report().total["Exceptional paid credit"],90);
  change("departure",{id,finish:900,worked:450,leave:360,category:"Annual leave",reason:"Corrected finish"});
  assert.equal(d.ledger.actuals.length,1);
  assert.deepEqual(["Care worked","Annual leave","Exceptional paid credit"].map(k=>report().total[k]),[450,360,90]);
  pay(0);
  assert.equal(report().total["Exceptional paid credit"],0);
});

test("historical standalone leave is identifiable and correctable in place",()=>{
  const {d,person,change,report}=fixture();
  d.ledger.actuals.push({person,day:1,category:"Annual leave",minutes:120,extraPaid:30});
  upgradeLedger(d.ledger,d.shifts);
  const {id}=d.ledger.actuals[0];
  upgradeLedger(d.ledger,d.shifts);
  assert.ok(id && d.ledger.actuals[0].id===id);
  change("actual",{id,category:"Compassionate leave",minutes:150,reason:"Corrected leave"});
  assert.deepEqual(["Annual leave","Compassionate leave","Exceptional paid credit"].map(k=>report().total[k]),[0,150,30]);
  assert.equal(d.ledger.actuals.length,1);
});

test("training warnings identify the attendee even for duplicate names",()=>{
  const {d,change}=fixture();
  const [first,second]=d.people;
  second.name=first.name;
  change("session",{people:[first.id,second.id],day:1,title:"Moving safely",mode:"timed",start:540,end:600,context:"auto"});
  assert.deepEqual(new Set(trainingToReconcile(d,0,4).map(w=>w.personId)),new Set([first.id,second.id]));
});

test("correcting the leave portion of an unlinked historical entry preserves its worked and exceptional hours",()=>{
  const {d,person,change,report}=fixture();
  const id="historical-absence";
  d.ledger.actuals.push({id,person,day:2,category:"Care worked",minutes:120,absence:{category:"Annual leave",minutes:60},extraPaid:30});
  change("actual",{id,category:"Compassionate leave",minutes:90,leaveComponent:true,absenceReason:"Manager record",reason:"Corrected entry"});
  assert.deepEqual(["Care worked","Annual leave","Compassionate leave","Exceptional paid credit"].map(k=>report().total[k]),[930,0,90,30]);
  assert.equal(d.ledger.actuals.length,1);
});
