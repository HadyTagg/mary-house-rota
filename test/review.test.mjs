import test from "node:test";
import assert from "node:assert/strict";
import { seed } from "../seed.mjs";
import { publishedWeek } from "../published.mjs";
import {
  applyDecision,
  coverRanges,
  staffing,
  dayAssignments,
  roleOn,
  saveMetadata,
  payReport,
  payrollIssues,
  timingUnresolved,
} from "../public/core.js";
const act = (d, x) =>
  applyDecision(
    d,
    { ...x, rev: d.ledger.rev },
    "review.manager",
    "2026-12-01T18:00:00Z",
  );
const gap = (d, day) =>
  staffing(d, Math.floor(day / 7))
    .filter((g) => g.role === "Registered nurse" && g.day === day)
    .map((g) => [g.start, g.end, g.have]);
const nurse = "Registered nurse";
const admit = (d, name, ref) => {
  act(d, {
    type: "profile",
    name,
    sex: "Not recorded",
    email: "",
    role: nurse,
    contract: 420,
    payRef: ref,
    verified: true,
  });
  return d.people.at(-1);
};
const assignment = (id, p, day, start, end) => ({
  id,
  person: p.id,
  day,
  parts: [[start, end]],
  kind: "Custom",
  credit: (end - start + 1440) % 1440,
  status: "Confirmed",
  rev: 1,
  reason: "Fixture",
});
const outcome = (d, a, n, more = {}) =>
  act(d, {
    type: "actual",
    id: a.id,
    minutes: n,
    category: "Care worked",
    reason: "Fixture",
    ...more,
  });
const report = (d, p) => payReport(d, 5).find((x) => x.id === p.id).rows[0];
test("Legacy leave, unresolved partial attendance and zero minutes remove unsupported cover; frozen issue stays issued", () => {
  const d = seed(),
    a = d.shifts.find((s) => s.person === "MH001" && s.day === 0);
  assert.deepEqual(gap(d, 0), [
    [450, 870, 0],
    [840, 1260, 0],
  ]);
  act(d, { type: "publish", week: 0, reason: "Fixture" });
  const issued = publishedWeek(d, 0);
  assert.deepEqual(issued.groups.find((g)=>g.role==="Registered Nurse").staff[0].days[0], [
    { kind: "Unavailable", time: "" },
  ]);
  assert.throws(() => outcome(d, a, 60), /attendance interval/);
  const older = d.ledger.actuals.find(r => r.id === a.id);
  Object.assign(older, {category:"Care worked", minutes:60, wholeShiftAbsent:false});
  delete older.absence;
  assert(
    timingUnresolved(
      a,
      d.ledger.actuals.find((r) => r.id === a.id),
    ),
  );
  assert.deepEqual(gap(d, 0), [
    [450, 870, 0],
    [840, 1260, 0],
  ]);
  outcome(d, a, 60, { start: 480, end: 540 });
  assert.deepEqual(gap(d, 0), [
    [450, 480, 0],
    [540, 870, 0],
    [840, 1260, 0],
  ]);
  outcome(d, a, 0);
  assert.deepEqual(
    coverRanges(
      a,
      d.ledger.actuals.find((r) => r.id === a.id),
    ),
    [],
  );
  assert.deepEqual(publishedWeek(d, 0), issued);
});
test("An allocation supplies its role across its exact booked interval", () => {
  const d=seed(), p=admit(d,"Test Relief","RELIEF");
  d.shifts.push(assignment("relief",p,3,1050,1170));
  assert.deepEqual(gap(d,3),[[1170,1260,0]]);
});
test("Dated role and assignment survive republication; a subsequently added firm restriction blocks issue", () => {
  const d = seed(),
    p = admit(d, "Drew Flint", "R02"),
    a = assignment("drew", p, 2, 1050, 1230);
  d.shifts.push(a);
  act(d, {
    type: "profile",
    person: p.id,
    sex: "Not recorded",
    role: "Support worker",
    name: p.name,
    roleDay: 7,
  });
  assert.equal(roleOn(d, p, 2), nurse);
  assert.equal(roleOn(d, p, 7), "Support worker");
  assert.equal(d.ledger.shiftRoles.drew, nurse);
  const rule = {
    type: "agreement",
    person: p.id,
    from: 0,
    to: 34,
    days: [0, 1, 4, 5, 6],
    kinds: ["Custom"],
    start: null,
    end: null,
    limit: null,
    maxShifts: null,
    notes: "Private fixture",
  };
  act(d, { ...rule, firm: true });
  assert.throws(
    () => act(d, { type: "publish", week: 0, reason: "Approve deficit" }),
    /Firm restriction/,
  );
  act(d, { ...rule, id: d.ledger.agreements[0].id, firm: false });
  act(d, { type: "publish", week: 0, reason: "Fixture" });
  assert(d.ledger.publications[0].warnings[0].text.includes("Preference"));
  assert(
    publishedWeek(d, 0)
      .groups.find((g) => g.role === "Registered Nurse")
      .staff.find((s) => s.name === p.name).days[2].length,
  );
});
test("Civil day lists cross-week carry-in once and keeps the source shift", () => {
  const d = seed();
  const a = d.shifts.find((s) => s.day === 6 && s.kind === "Night");
  const matches = dayAssignments(d, 7).filter((e) => e.shift.id === a.id);
  assert.equal(matches.length, 1);
  assert.deepEqual(matches[0].available, [[10080, 10560]]);
});
test("Actual ceiling, exceptional paid credit, genuine timed extension and both Friday premium corrections", () => {
  const d = seed(),
    p = admit(d, "Blair Vale", "R03"),
    a = assignment("relief", p, 1, 660, 870);
  d.shifts.push(a);
  assert.throws(() => outcome(d, a, 1440), /fit/);
  outcome(d, a, 240, {
    start: 660,
    end: 900,
    extraPaid: 60,
    extraReason: "Exception",
  });
  assert.equal(report(d, p)["Total worked"], 240);
  assert.equal(report(d, p)["Exceptional paid credit"], 60);
  const fri = { ...assignment("fri", p, 4, 840, 1260), kind: "Late" },
    sun = { ...assignment("sun", p, 6, 1230, 480), kind: "Night" };
  d.shifts.push(fri, sun);
  outcome(d, fri, 420);
  outcome(d, sun, 690);
  assert.equal(report(d, p)["Weekend worked"], 1110);
  for (const [kind, parts, expected] of [
    ["Early", [[450, 870]], 690],
    ["Late", [[840, 1260]], 1110],
  ]) {
    const prior = structuredClone(fri);
    Object.assign(fri, { kind, parts });
    saveMetadata(d, fri, prior, fri, "test");
    outcome(d, fri, 420);
    assert.equal(report(d, p)["Weekend worked"], expected);
    assert.equal(report(d, p)["Total worked"], 1350);
  }
});
test("On-duty vs separate training, historical attendance limits, retry and overtime qualifying subtotal", () => {
  const d = seed(),
    p = admit(d, "Morgan Meade", "R04"),
    a = assignment("onshift", p, 0, 450, 870);
  d.shifts.push(a);
  outcome(d, a, 420);
  const booking = {
    type: "session",
    day: 0,
    title: "Workshop",
    people: [p.id],
    context: "on",
    mode: "timed",
    start: 540,
    end: 720,
    unpaid: 0,
  };
  act(d, booking);
  const id = d.sessions.at(-1).id;
  const attendance = {
    type: "attendance",
    session: id,
    person: p.id,
    attended: 180,
    paid: 180,
  };
  act(d, attendance);
  act(d, attendance);
  assert.deepEqual(
    ["Care worked", "Training attended", "Total worked"].map(
      (k) => report(d, p)[k],
    ),
    [240, 180, 420],
  );
  assert.deepEqual(
    dayAssignments(d, 0).find((x) => x.shift.id === a.id).available,
    [
      [450, 540],
      [720, 870],
    ],
  );
  act(d, { ...booking, id, mode: "direct", context: "separate", credit: 180 });
  assert.throws(
    () => act(d, { ...attendance, attended: 600, paid: 600 }),
    /minutes/,
  );
  act(d, { ...attendance, keepDate: false });
  assert.equal(report(d, p)["Total worked"], 600);
  const leave = assignment("leave", p, 1, 450, 870);
  d.shifts.push(leave);
  outcome(d, leave, 420, { category: "Annual leave" });
  assert.equal(report(d, p)["Overtime qualifying"], 1020);
  outcome(d, leave, 420, { category: "Annual leave", countForOvertime: false });
  assert.equal(report(d, p)["Overtime qualifying"], 1020);
  assert.equal(report(d, p)["Total worked"], 600);
});
test("Duplicate and missing payroll references are flagged; withdrawal retains original, signed corrections version the original report", () => {
  const d = seed(),
    p = admit(d, "Robin Shore", "R06");
  assert.throws(() => admit(d, "Robin Shore", "R06"), /unique/);
  const q = admit(d, "Robin Shore", "");
  assert(payrollIssues(d).some((s) => s.includes(q.id)));
  act(d, {
    type: "profile",
    person: q.id,
    name: q.name,
    role: q.role,
    sex: "Not recorded",
    payRef: "R07",
    verified: true,
  });
  for (const person of d.sessions[0].people)
    act(d, {
      type: "attendance",
      session: "TR-A",
      person,
      attended: 0,
      paid: 0,
    });
  const a = assignment("withdrawal", p, 1, 450, 870);
  d.shifts.push(a);
  outcome(d, a, 420);
  act(d, { type: "close", weeks: 4 });
  const prior = JSON.stringify(d.ledger.closed);
  assert.throws(
    () => act(d, { type: "withdraw", id: a.id, reason: "test" }),
    /signed/,
  );
  act(d,{type:"unlock",weeks:4,version:1,reason:"Withdrawal approved"});
  act(d,{type:"withdraw",id:a.id,reason:"Duplicate shift"});
  act(d,{type:"close",start:0,weeks:4,resignVersion:1});
  assert.equal(JSON.stringify(d.ledger.periods[0]), prior);
  assert.equal(d.ledger.closed.version,2);
  assert.equal(d.ledger.withdrawn[a.id].plan.id, a.id);
  assert(!d.shifts.some((s) => s.id === a.id));
});
test("Contract threshold uses 14 qualifying hours including leave, even with a legacy exclusion", () => {
  const d = seed(),
    p = admit(d, "Morgan Birch", "R08");
  const work = assignment("work", p, 1, 450, 870),
    leave = assignment("leave", p, 2, 450, 870);
  d.shifts.push(work, leave);
  outcome(d, work, 420);
  outcome(d, leave, 420, { category: "Annual leave" });
  const values = () =>
    ["Total worked", "Overtime qualifying", "Overtime"].map(
      (k) => report(d, p)[k] / 60,
    );
  assert.deepEqual(values(), [7, 14, 7]);
  outcome(d, leave, 420, { category: "Annual leave", countForOvertime: false });
  assert.deepEqual(values(), [7, 14, 7]);
});
test("Original and amended training dates have separate caps, with paid overrides retaining their original entry", () => {
  const d = seed(),
    s = d.sessions[0],
    person = s.people[0];
  act(d, {
    type: "attendance",
    session: s.id,
    person,
    attended: 210,
    paid: 230,
    reason: "Rehearsal",
  });
  act(d, {
    type: "session",
    id: s.id,
    mode: "direct",
    context: "separate",
    day: 15,
    title: "Changed",
    credit: 180,
    people: [person],
  });
  const log = {
    type: "attendance",
    session: s.id,
    person,
    reason: "Review",
    paid: 230,
  };
  assert.throws(
    () => act(d, { ...log, attended: 600, keepDate: true }),
    /minutes/,
  );
  assert.throws(
    () => act(d, { ...log, attended: 210, keepDate: false }),
    /minutes/,
  );
  act(d, { ...log, attended: 210, keepDate: true });
  assert.equal(d.ledger.attendance[s.id + "-" + person].day, 2);
});
test("Reissue after withdrawing a request preserves the previous issue and original reasoned plan", () => {
  const d = seed(),
    p = admit(d, "Avery Fen", "R09"),
    a = assignment("request", p, 2, 450, 870);
  a.status = "Requested";
  d.shifts.push(a);
  act(d, { type: "publish", week: 0, reason: "Test issue" });
  const first = structuredClone(d.ledger.publications[0]);
  act(d, {
    type: "withdraw",
    id: a.id,
    shiftRev: 1,
    reason: "Request no longer needed",
  });
  assert(d.ledger.withdrawn[a.id].plan.status === "Requested");
  assert.equal(d.ledger.withdrawn[a.id].actor, "review.manager");
  act(d, { type: "publish", week: 0, reason: "New issue" });
  assert.deepEqual(d.ledger.publications[0], first);
  const cell = publishedWeek(d, 0)
    .groups.flatMap((g) => g.staff)
    .find((x) => x.name === p.name).days[2];
  assert.deepEqual(cell, []);
});
test("Sunday carry-in and Monday Early are both visible through the handover", () => {
  const d = seed(),
    a = admit(d, "Avery Fen", "R10"),
    b = admit(d, "Blair Vale", "R11");
  d.shifts.push(
    assignment("sun", a, 6, 1230, 480),
    assignment("mon", b, 7, 450, 870),
  );
  const day = dayAssignments(d, 7);
  assert.deepEqual(
    day.filter((x) => x.shift.id === "sun").map((x) => x.available),
    [[[10080, 10560]]],
  );
  assert.deepEqual(
    day.filter((x) => x.shift.id === "mon").map((x) => x.available),
    [[[10530, 10950]]],
  );
});
test("Payroll accepts a unique reference without verification and flags duplicates", () => {
  const d = seed(),
    p = d.people[0],
    q = d.people[1];
  const meta = d.ledger.profiles[p.id];
  d.sessions = [];
  assert.deepEqual(payrollIssues(d),[]);
  meta.payRef = d.ledger.profiles[q.id].payRef;
  assert.throws(
    () => act(d, { type: "close", weeks: 4 }),
    /duplicate payroll references/,
  );
});
