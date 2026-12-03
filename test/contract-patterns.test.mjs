import test from "node:test";
import assert from "node:assert/strict";
import {demoRota} from "../seed.mjs";
import {applyDecision, handoverRow, payReport, plannerWeekHours} from "../public/core.js";
import {contractAt, contractPatternAt, updatedContractChanges} from "../public/workforce.js";
import {auditChanges, auditSnapshot} from "../public/audit-model.js";

const person = "MH001";
function save(data, type, fields) {
  applyDecision(data, {type, rev:data.ledger.rev, ...fields}, "fixture.manager", "2026-12-01T12:00:00Z");
}

test("a six-week cycle stays in phase across payroll periods, overrides, leave and sign-off", () => {
  const data = demoRota();
  const pattern = [0, 1800, 2160, 2400, 900, 2700];
  save(data, "contract", {person, week:-2, pattern});
  save(data, "contract", {person, week:6, once:true, pattern:[0]});
  save(data, "contract", {person, week:7, pattern:[1200]});
  save(data, "booking", {person, category:"Annual leave", week:2, weekMinutes:contractAt(data, person, 2)});
  data.shifts.push({id:"off-week", person, day:28, kind:"Early", parts:[[420,900]], credit:480, status:"Confirmed", rev:1});
  const report = payReport(data, 5, undefined, 2).find(p => p.id === person);
  assert.deepEqual(report.rows.map(row => row.Contract), [900,2700,0,1800,0]);
  assert.deepEqual(report.rows.map(row => row.Overtime), [0,0,480,0,0]);
  assert.equal(report.rows[0]["Annual leave"], 900);
  assert.equal(plannerWeekHours(data, 2).get(person).total, 900);
  assert.equal(handoverRow(report.total).Variance, 900 + 480 - 5400);
  save(data, "close", {start:2, weeks:7});
  const signed = structuredClone(data.ledger.closed);
  assert.deepEqual(signed.report.find(p => p.id === person).rows, report.rows);
  assert.throws(() => save(data, "contract", {person, week:6, once:true, removeOverride:true}), /locked/);
  assert.throws(() => save(data, "contract", {person, week:1, pattern:[60]}), /locked/);
  save(data, "contract", {person, week:7, pattern:[0, 600]});
  assert.deepEqual(data.ledger.closed, signed);
});

test("removing a one-week override restores the effective pattern and records the affected week", () => {
  const data = demoRota();
  save(data, "contract", {person, week:-1, pattern:[1800, 0, 2170]});
  save(data, "contract", {person, week:0, once:true, pattern:[1200]});
  save(data, "contract", {person, week:1, pattern:[900]});
  const input = {person, week:0, once:true, removeOverride:true};
  const projected = {...data, ledger:{...data.ledger, contractChanges:updatedContractChanges(data,input)}};
  assert.equal(contractAt(data,person,0), 1200);
  assert.equal(contractAt(projected,person,0), 0);
  assert.deepEqual(contractPatternAt(projected,person,0), [0,2175,1800]);
  const before = auditSnapshot(data);
  save(data, "contract", input);
  const [event] = auditChanges(before, auditSnapshot(data), "contract", "test");
  assert.deepEqual([event.first,event.last], [0,6]);
  assert.deepEqual(event.changes.pattern, {before:[1200],after:null});
  assert.deepEqual([-1,0,1,2].map(w => contractAt(data,person,w)), [1800,0,900,900]);
  assert.throws(() => save(data,"contract",input), /already follows/);
});

test("reject an invalid week anywhere in a longer cycle without replacing the saved contract", () => {
  const data = demoRota();
  save(data,"contract",{person,week:0,pattern:[2100]});
  const before = structuredClone(data.ledger);
  for (const pattern of [[], [2100,-1], [0,0,0,0,0,0,10081], [null]]) {
    assert.throws(() => save(data,"contract",{person,week:0,pattern}), /hours/);
    assert.deepEqual(data.ledger,before);
  }
  assert.throws(() => save(data,"contract",{person,week:0,once:true,pattern:[0,60]}), /single number/);
});

test("changing an open contract preserves the leave hours already booked for that week", () => {
  const data = demoRota();
  save(data,"contract",{person,week:4,pattern:[1800,2160]});
  save(data,"booking",{person,week:5,category:"Annual leave",weekMinutes:contractAt(data,person,5)});
  save(data,"contract",{person,week:5,once:true,pattern:[1920]});
  const row = handoverRow(payReport(data,4,undefined,5)[0].rows[0]);
  assert.equal(row["Contracted hours"], 1920);
  assert.equal(row["Annual leave"], 2160);
  assert.equal(row.Variance, 240);
  assert.equal(row["Overtime hours"], 240);
  assert.equal(plannerWeekHours(data,5).get(person).total, 2160);
  assert.equal(contractAt(data,person,6), 1800);
});
