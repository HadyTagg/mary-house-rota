import test from "node:test";
import assert from "node:assert/strict";
import {demoRota} from "../seed.mjs";
import {
  applyDecision, handoverRow, initialLedger, payReport, plannerWeekHours,
  projectActualAttendance, shiftCredit, upgradeLedger, workedEntries,
} from "../public/core.js";
import {datedLeaveRows} from "../public/workforce.js";

function decide(data, type, fields) {
  applyDecision(data, {type, ...fields, rev:data.ledger.rev}, "fixture.manager", "2026-12-01T12:00:00Z");
}

test("Friday weekend credit agrees from the initial ledger through review, upgrade and sign-off", () => {
  for (const [kind, parts, weekend] of [
    ["Long day", [[450, 1260]], 420],
    ["Custom", [[825, 856]], 15],
    ["Split", [[830, 845], [900, 904]], 15],
    ["Early", [[450, 870]], 0],
  ]) {
    const data = demoRota();
    const shift = {id:"anc-friday", person:"MH001", day:4, kind, parts,
      credit:shiftCredit(parts), rev:1, status:"Confirmed"};
    data.shifts.push(shift);
    data.ledger = initialLedger(data);
    const record = data.ledger.actuals[0];
    assert.equal(record.weekend, weekend);
    data.ledger.payRules = 1;
    record.weekend = -1;
    upgradeLedger(data.ledger, data.shifts);
    assert.equal(record.weekend, weekend);
    data.ledger.actuals = [];
    assert.equal(workedEntries(data).get(shift.id).weekend, weekend);
    const attendance = {id:shift.id, category:"Care worked", minutes:shift.credit, reason:"Confirmed duty"};
    assert.equal(projectActualAttendance(data, shift, null, attendance).weekend, weekend);
    decide(data, "actual", attendance);
    assert.equal(data.ledger.actuals[0].weekend, weekend);
    const expected = handoverRow(payReport(data, 4)[0].rows[0]);
    assert.equal(expected["Weekend hours"], weekend);
    assert.equal(plannerWeekHours(data, 0).get(shift.person).total, expected["Total hours"]);
    decide(data, "close", {start:0, weeks:4});
    assert.deepEqual(handoverRow(data.ledger.closed.report[0].rows[0]), expected);
  }
});

test("older linked leave shows the same rounded balance in the Leave list, planner and payroll", () => {
  const data = demoRota();
  const person = "MH001";
  const shift = {id:"older", person, day:0, kind:"Early", parts:[[421,848]], credit:427, rev:1, status:"Confirmed"};
  const booking = {id:"leave", person, category:"Annual leave", rows:[{shift:shift.id, day:0, leave:209}]};
  const record = {id:shift.id, person, day:0, booking:booking.id, category:"Care worked", minutes:218,
    absence:{category:booking.category, minutes:209, span:[639,848]}};
  data.shifts.push(shift);
  data.ledger.bookings = [booking];
  data.ledger.actuals = [record];
  const entries = workedEntries(data);
  const row = handoverRow(payReport(data, 1, entries)[0].total);
  assert.equal(row["Care hours"], 225);
  assert.equal(row["Annual leave"], 195);
  assert.equal(datedLeaveRows(booking, entries)[0].leave, row["Annual leave"]);
  assert.equal(plannerWeekHours(data, 0, entries).get(person).total, 420);
  assert.equal(booking.rows[0].leave, 209);
});
