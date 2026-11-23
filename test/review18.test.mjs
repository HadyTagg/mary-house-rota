import test from "node:test";
import assert from "node:assert/strict";
import {demoRota} from "../seed.mjs";
import {applyDecision, trainingToReconcile} from "../public/core.js";

test("MHR-098 direct attendance stored before weekly leave is reconciled on its factual date", () => {
  const data = demoRota();
  const person = data.people[0].id;
  const decide = (type, fields) => applyDecision(data, {type, ...fields, rev:data.ledger.rev},
    "fictional.manager", "2026-11-21T10:00:00Z");
  const course = {day:0, title:"Fictional workshop", mode:"direct", credit:60, people:[person]};
  decide("session", course);
  const session = data.sessions.at(-1).id;
  decide("attendance", {person, session, attendanceMode:"full"});
  decide("session", {...course, id:session, day:28});
  decide("attendance", {person, session, keepDate:true, attendanceMode:"full"});
  decide("booking", {person, week:0, weekMinutes:2100, category:"Maternity leave"});
  const [issue] = trainingToReconcile(data, 0, 4);
  assert.equal(issue.session, session);
  assert.equal(issue.day, 0);
  assert.match(issue.reason, /Maternity leave/);
  assert.deepEqual(trainingToReconcile(data, 4, 8), []);
  assert.throws(() => decide("close", {start:0, weeks:4}), /Maternity leave/);
  decide("attendance", {person, session, attendanceMode:"absent", paid:60, reason:"Authorised payment"});
  decide("close", {start:0, weeks:4});
  const row = data.ledger.closed.report.find(p => p.id === person).rows[0];
  assert.deepEqual([row["Training attended"],row["Training paid"],row["Maternity leave"]], [0,60,2100]);
});
