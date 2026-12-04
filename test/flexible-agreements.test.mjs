import test from "node:test";
import assert from "node:assert/strict";
import {demoRota} from "../seed.mjs";
import {applyDecision, issueConflicts, shiftCredit, templates, validate, overrideWithdrawalImpact, saveMetadata, existingOperation} from "../public/core.js";
import {agreementConflicts} from "../public/workforce.js";
import {auditSnapshot, auditChanges, rejectedWorkforceScope} from "../public/audit-model.js";
import {publishedWeek} from "../published.mjs";

const person = "MH001";
function save(d, type, fields) {
  applyDecision(d, {type, rev:d.ledger.rev, ...fields}, "manager", "2026-11-28T12:00:00Z");
}
function rule(d, fields) {
  save(d,"agreement",{person,from:-7,to:40,firm:true,days:[0,1,2,3,4,5,6],kinds:Object.keys(templates),
    start:null,end:null,limit:null,maxShifts:null,notes:"Private note",...fields});
}
function shift(day, kind = "Early", parts = [[480,720]]) {
  return {id:crypto.randomUUID(),person,day,kind,parts,credit:shiftCredit(parts),status:"Confirmed"};
}
const publish = (d, week) => save(d,"publish",{week,reason:"Fixture"});
const runError = /3 consecutive shifts.*maximum 2/;

test("different weekday rules coexist with general availability, and a Split checks each duty start", () => {
  const d = demoRota();
  rule(d,{selectedDaysOnly:true,days:[0],kinds:["Early","Night","Split"],start:420,end:840});
  rule(d,{selectedDaysOnly:true,days:[4],kinds:["Late"],start:720,end:1260,firm:false});
  validate(d,shift(0));
  assert.throws(() => validate(d,shift(0,"Late")), /Late shifts/);
  validate(d,shift(1,"Late"));
  const fri = shift(4);
  validate(d,fri);
  assert.match(agreementConflicts(d,fri)[0].text,/Preference.*Early shifts/);
  assert.throws(() => validate(d,shift(6,"Split",[[1200,1320],[60,180]])), /Mon .*07:00–14:00/);
  validate(d,shift(6,"Night",[[1260,420]]));
  rule(d,{days:[0,1,2,3,4]});
  assert.throws(() => validate(d,shift(6)), /Sunday is outside/);
});

test("bridging a weekend run checks a later governed day on create, move, copy and either issue", () => {
  const d = demoRota(), original = shift(-1);
  d.shifts.push(original,shift(5),shift(7));
  // Monday's limit includes earlier shifts outside the effective dates.
  rule(d,{from:7,to:7,days:[0],selectedDaysOnly:true,maxConsecutive:2});
  assert.throws(() => validate(d,shift(6)),runError);
  assert.throws(() => validate(d,{...original,day:6}),runError);
  const before = structuredClone(d);
  assert.throws(() => save(d,"copyWeek",{week:-1,to:0}),runError);
  assert.deepEqual(d,before);
  validate(d,shift(8)); // A shift after the governed Monday cannot breach Monday's limit.
  d.shifts.push(shift(6));
  for (const week of [0,1]) assert.throws(() => publish(d,week),runError);
  rule(d,{...d.ledger.agreements[0],firm:false});
  for (const week of [0,1]) {
    publish(d,week);
    assert.ok(d.ledger.publications.at(-1).warnings.some(w => !w.firm && runError.test(w.text)));
    assert.ok(!JSON.stringify(publishedWeek(d,week)).includes("Private note"));
  }
});

test("count confirmed assignments once across midnight, twice for separate same-day shifts and reset on a gap", () => {
  const d = demoRota();
  rule(d,{maxConsecutive:2});
  d.shifts.push(shift(5,"Split",[[420,480],[900,960]]),shift(6,"Night",[[1200,420]]));
  assert.throws(() => validate(d,shift(7)),runError);
  validate(d,shift(8));
  d.shifts = [shift(5,"Early",[[420,480]]),shift(5,"Late",[[900,960]])];
  assert.throws(() => validate(d,shift(6)),runError);
  d.shifts[0].status = "Requested";
  validate(d,shift(6));
  d.shifts[0].status = "Confirmed";
  d.ledger.actuals.push({id:d.shifts[0].id,person,day:5,category:"Sick leave",wholeShiftAbsent:true,minutes:60});
  validate(d,shift(6));
  assert.deepEqual(issueConflicts(d,0),[]);
});

test("a corrected working start can bridge or break a run independently of its planner card date", () => {
  const d = demoRota(), moved = shift(3);
  d.shifts.push(moved,shift(5),shift(6));
  rule(d,{maxConsecutive:2});
  assert.deepEqual(issueConflicts(d,0),[]);
  d.ledger.actuals.push({id:moved.id,person,day:3,category:"Care worked",minutes:60,intervals:[[4*1440+480,4*1440+540]]});
  assert.ok(issueConflicts(d,0).some(w=>runError.test(w.text)));
});

test("a selected-day weekly cap counts just the governed starts and permits other weekdays", () => {
  const d = demoRota();
  rule(d,{selectedDaysOnly:true,days:[5,6],limit:240,maxShifts:1});
  d.shifts.push(shift(3),shift(5));
  validate(d,shift(4));
  assert.throws(() => validate(d,shift(6)), /weekly limit is 4 hours.*weekly limit is 1 shifts/);
  d.shifts.push(shift(6));
  assert.equal(issueConflicts(d,0).length,2);
});

test("save, audit, stale clients and payroll locks preserve new agreement fields", () => {
  const d = demoRota();
  const snapshot = auditSnapshot(d);
  rule(d,{selectedDaysOnly:true,days:[0,3],maxConsecutive:3});
  const [event] = auditChanges(snapshot,auditSnapshot(d),"agreement","fixture");
  assert.equal(event.changes.maxConsecutive.after,3);
  assert.equal(event.changes.selectedDaysOnly.after,true);
  assert.ok(!JSON.stringify(event).includes("Private note"));
  const id = d.ledger.agreements[0].id;
  rule(d,{id,days:[0,4]});
  assert.equal(d.ledger.agreements[0].maxConsecutive,3);
  assert.equal(d.ledger.agreements[0].selectedDaysOnly,true);
  for (const change of [{maxConsecutive:-1},{maxConsecutive:2.5},{selectedDaysOnly:true,days:[]}]) {
    const before = structuredClone(d.ledger);
    assert.throws(() => rule(d,{id,...change}));
    assert.deepEqual(d.ledger,before);
  }
  rule(d,{id,selectedDaysOnly:false,maxConsecutive:null});
  assert.equal(d.ledger.agreements[0].maxConsecutive,null);
  save(d,"close",{start:0,weeks:4});
  assert.throws(() => rule(d,{id,from:30,to:40,maxConsecutive:1}),/locked/);
});

function approve(d, duty) {
  const prior = d.shifts.find(s => s.id === duty.id);
  const input = {...duty, operation:crypto.randomUUID(), agreementOverride:{rev:d.ledger.rev,reason:"Reviewed by rota lead"}};
  validate(d,duty,input);
  saveMetadata(d,duty,prior,input,"manager");
  d.shifts = d.shifts.filter(s => s.id !== duty.id).concat(duty);
  d.ledger.rev++;
  return input;
}

test("deleting a rule lifts only its checks and retains shifts, publications and override history", () => {
  const d = demoRota(), duty = shift(7,"Late");
  rule(d,{kinds:["Early"]});
  rule(d,{kinds:["Late"],firm:false});
  const [firm, preference] = d.ledger.agreements;
  approve(d,duty);
  publish(d,1);
  const before = structuredClone(d), snapshot = auditSnapshot(d);
  save(d,"deleteAgreement",{person,id:firm.id});
  assert.deepEqual(d.ledger.agreements,[preference]);
  assert.deepEqual(d.shifts,before.shifts);
  assert.deepEqual(d.ledger.publications,before.ledger.publications);
  assert.deepEqual(d.ledger.agreementOverrides,before.ledger.agreementOverrides);
  assert.deepEqual(issueConflicts(d,1),[]);
  validate(d,shift(8,"Late"));
  assert.equal(agreementConflicts(d,shift(8))[0].firm,false);
  const [event] = auditChanges(snapshot,auditSnapshot(d),"deleteAgreement","fixture");
  assert.equal(event.verb,"removed");
  assert.equal(event.record,firm.id);
  assert.deepEqual(event.spans,[[firm.from,firm.to]]);
  assert.deepEqual(event.people,[person]);
  assert.ok(!JSON.stringify(event).includes("Private note"));
  save(d,"deleteAgreement",{person,id:preference.id});
  assert.deepEqual(agreementConflicts(d,shift(8)),[]);
  rule(d,{kinds:["Early"]});
  assert.throws(() => publish(d,1),/Firm restriction/);
});

test("deletion rejects stale, mismatched and payroll-locked requests without altering records", () => {
  const d = demoRota();
  rule(d,{from:-7,to:35});
  const {id} = d.ledger.agreements[0];
  const input = {type:"deleteAgreement",id,person,from:50,to:51};
  const before = structuredClone(d);
  assert.throws(() => save(d,input.type,{id,person:"MH002"}),/no longer/);
  assert.throws(() => save(d,input.type,{person,id:"missing"}),/no longer/);
  assert.throws(() => save(d,input.type,{...input,rev:d.ledger.rev-1}),{code:"STALE"});
  assert.deepEqual(d,before);
  save(d,"close",{start:0,weeks:4});
  const locked = structuredClone(d);
  assert.throws(() => save(d,input.type,input),/locked/);
  assert.deepEqual(d,locked);
  assert.deepEqual(rejectedWorkforceScope(d,input),{type:"agreement",record:id,spans:[[-7,35]],first:-7,last:35});
});

test("a one-off duty approval records the decision, survives reissue and cannot approve a copied or changed shift", () => {
  const d = demoRota(), duty = shift(7,"Late",[[900,1140]]);
  rule(d,{kinds:["Early"]});
  const before = auditSnapshot(d);
  assert.throws(() => validate(d,duty), /Firm restriction/);
  const input = approve(d,duty);
  const [approval] = d.ledger.agreementOverrides;
  assert.equal(approval.actor,"manager");
  assert.equal(approval.shift,duty.id);
  assert.equal(approval.reason,input.agreementOverride.reason);
  assert.ok(auditChanges(before,auditSnapshot(d),"Add shift","op").some(e => e.type === "agreement override"));
  assert.equal(existingOperation(d.ledger,input,"manager").id,duty.id);
  assert.throws(() => existingOperation(d.ledger,{...input,agreementOverride:{...input.agreementOverride,reason:"Another reason"}},"manager"),/different booking/);
  publish(d,1);
  assert.equal(d.ledger.publications.at(-1).warnings[0].overridden,true);
  assert.ok(!JSON.stringify(publishedWeek(d,1)).includes(approval.reason));
  assert.throws(() => save(d,"copyWeek",{week:1,to:2}),/Firm restriction/);
  assert.throws(() => validate(d,{...duty,day:8}),/Firm restriction/);
  rule(d,{...d.ledger.agreements[0],end:1000});
  assert.throws(() => publish(d,1),/Firm restriction/);
});

test("a reviewed weekly or consecutive breach covers the same assignments whichever week is checked", () => {
  const d = demoRota();
  d.shifts.push(shift(5),shift(7));
  rule(d,{maxConsecutive:2,maxShifts:1,limit:240});
  const sunday = shift(6);
  approve(d,sunday);
  for (const w of [0,1]) {
    assert.ok(issueConflicts(d,w).every(c => !c.firm));
    publish(d,w);
  }
  assert.throws(() => validate(d,shift(8)),/4 consecutive shifts/);
  assert.throws(() => validate(d,shift(1)),/weekly limit/);
  assert.throws(() => validate(d,{...sunday,parts:[[540,780]]}),/Firm restriction/);
});

test("a changed rota, a missing reason, overlapping duties and payroll locks cannot use the override", () => {
  const d = demoRota(), duty = shift(7,"Late");
  rule(d,{kinds:["Early"]});
  const opts = reason => ({agreementOverride:{rev:d.ledger.rev,reason}});
  assert.throws(() => validate(d,duty,opts(" ")),/reason/);
  assert.throws(() => validate(d,duty,{agreementOverride:{rev:0,reason:"Reviewed"}}),/rota changed/);
  d.shifts.push(shift(7));
  assert.throws(() => validate(d,duty,opts("Reviewed")),/already has a shift/);
  d.shifts = [];
  save(d,"close",{start:0,weeks:4});
  assert.throws(() => validate(d,duty,opts("Reviewed")),/locked/);
});

test("withdrawing a needed override removes the reviewed assignment and preserves the published copy", () => {
  const d = demoRota(), duty = shift(5);
  rule(d,{days:[0]});
  approve(d,duty);
  publish(d,0);
  const before = structuredClone(d.ledger.publications);
  const approval = d.ledger.agreementOverrides[0];
  const snapshot = structuredClone(d);
  assert.throws(() => save(d,"withdrawAgreementOverride",{id:approval.id}),{code:"STALE"});
  assert.deepEqual(d,snapshot);
  const impact = overrideWithdrawalImpact(d,approval.id);
  save(d,"withdrawAgreementOverride",{id:approval.id,reviewedWithdrawal:impact.removal.review});
  assert.equal(approval.status,"Withdrawn");
  assert.equal(approval.endedBy,"manager");
  assert.deepEqual(d.ledger.publications,before);
  assert.deepEqual(d.shifts,[]);
  assert.deepEqual(d.ledger.withdrawn[duty.id].plan,duty);
  publish(d,0);
});

test("withdrawal keeps a now-compliant assignment and rejects an obsolete removal confirmation", () => {
  const d = demoRota(), duty = shift(5);
  rule(d,{days:[0]});
  approve(d,duty);
  const {id} = d.ledger.agreementOverrides[0];
  const reviewedWithdrawal = overrideWithdrawalImpact(d,id).removal.review;
  rule(d,{id:d.ledger.agreements[0].id,days:[0,5]});
  assert.equal(overrideWithdrawalImpact(d,id).removal,null);
  assert.throws(() => save(d,"withdrawAgreementOverride",{id,reviewedWithdrawal}),{code:"STALE"});
  save(d,"withdrawAgreementOverride",{id,reviewedWithdrawal:null});
  assert.deepEqual(d.shifts,[duty]);
  publish(d,0);
});

test("withdrawing a weekly limit exception removes only its originating shift", () => {
  const d = demoRota(), first=shift(1), second=shift(2);
  rule(d,{maxShifts:1});
  d.shifts.push(first);
  approve(d,second);
  const {id}=d.ledger.agreementOverrides[0];
  save(d,"withdrawAgreementOverride",{id,reviewedWithdrawal:overrideWithdrawalImpact(d,id).removal.review});
  assert.deepEqual(d.shifts,[first]);
  publish(d,0);
});

test("signed payroll prevents both revocation and shift removal", () => {
  const d = demoRota(), duty = shift(2);
  rule(d,{kinds:["Late"]});
  approve(d,duty);
  const {id} = d.ledger.agreementOverrides[0];
  const reviewedWithdrawal = overrideWithdrawalImpact(d,id).removal.review;
  save(d,"close",{start:0,weeks:4});
  const before = structuredClone(d);
  assert.throws(() => save(d,"withdrawAgreementOverride",{id,reviewedWithdrawal}),/locked/);
  assert.deepEqual(d,before);
});

test("deleting an approved shift ends its override without altering the issued rota",()=>{
  const d=demoRota(), duty=shift(2);
  rule(d,{kinds:["Late"]});
  approve(d,duty);
  publish(d,0);
  const issue=structuredClone(d.ledger.publications);
  save(d,"withdraw",{id:duty.id,reason:"No longer needed"});
  assert.equal(d.ledger.agreementOverrides[0].status,"Superseded");
  assert.equal(d.ledger.agreementOverrides[0].endedBy,"manager");
  assert.deepEqual(d.ledger.publications,issue);
});

test("an overnight Custom duty keeps its Night restriction after leave ends at midnight",()=>{
  const d=demoRota(), duty=shift(6,"Custom",[[1260,420]]);
  d.shifts.push(duty);
  save(d,"booking",{category:"Annual leave",person,rows:[{day:6,shift:duty.id,start:1260,end:0,useDutyTimes:true}]});
  rule(d,{days:[6],selectedDaysOnly:true,kinds:["Custom"]});
  assert.match(agreementConflicts(d,duty)[0].text,/Night shifts are outside/);
  assert.throws(()=>publish(d,1),/Night shifts are outside/);
});

test("a return after midnight keeps the agreement clock on the original duty date",()=>{
  const d=demoRota(), duty=shift(6,"Night",[[1260,420]]);
  d.shifts.push(duty);
  save(d,"booking",{category:"Annual leave",person,rows:[{day:6,shift:duty.id,start:1260,end:60,useDutyTimes:true}]});
  rule(d,{days:[6],selectedDaysOnly:true,kinds:["Night"],start:1200});
  publish(d,1);
  rule(d,{days:[6],selectedDaysOnly:true,kinds:["Night"],end:0});
  assert.throws(()=>publish(d,1),/latest finish is 00:00/);
});
