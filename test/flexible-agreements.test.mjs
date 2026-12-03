import test from "node:test";
import assert from "node:assert/strict";
import {demoRota} from "../seed.mjs";
import {applyDecision, issueConflicts, shiftCredit, templates, validate} from "../public/core.js";
import {agreementConflicts} from "../public/workforce.js";
import {auditSnapshot, auditChanges} from "../public/audit-model.js";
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
