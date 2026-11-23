import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { seed } from "../seed.mjs";
import { staffing, validate, affected, templates, projectedShift } from "../public/core.js";
import { database } from "../db.mjs";

test("Known nursing deficits include recorded leave and the Thursday staffing gap", () => {
  const data = seed(),
    g = staffing(data, 0);
  assert.deepEqual(
    g.filter((x) => x.role === "Registered nurse"),
    [
      {
        day: 0,
        role: "Registered nurse",
        band: "Early",
        start: 450,
        end: 870,
        need: 1,
        have: 0,
      },
      {
        day: 0,
        role: "Registered nurse",
        band: "Late",
        start: 840,
        end: 1260,
        need: 1,
        have: 0,
      },
      {
        day: 3,
        role: "Registered nurse",
        band: "Late",
        start: 1050,
        end: 1260,
        need: 1,
        have: 0,
      },
      {day:6,role:"Registered nurse",band:"Late",start:840,end:870,need:1,have:0},
    ],
  );
  assert.equal(data.people.length, 65);
  assert.equal(data.shifts.filter((s) => s.day >= 0 && s.day < 7).length, 251);
  assert.equal(data.sessions[0].people.length, 4);
  for (let week = 1; week < 5; week++)
    assert.ok(staffing(data, week).length > 0);
  for (const a of data.shifts.filter((s) => s.day >= 0)) validate(data, a);
});
test("Eligibility, distinct people, requested relief and partial confirmed relief", () => {
  const d = seed(),
    gap = staffing(d, 0).find(
      (g) => g.day === 3 && g.role === "Registered nurse",
    ),
    original = d.shifts.find((s) => s.id === affected(d, gap)[0]);
  const relief = {
    ...original,
    id: "relief",
    person: "MH002",
    parts: [[1050, 1170]],
    status: "Requested",
  };
  d.shifts.push(relief);
  assert.deepEqual(
    staffing(d, 0).filter((g) => g.day === 3 && g.role === "Registered nurse"),
    [gap],
  );
  relief.status = "Confirmed";
  assert.deepEqual(
    staffing(d, 0).filter((g) => g.day === 3 && g.role === "Registered nurse"),
    [{ ...gap, start: 1170 }],
  );
  relief.parts = [[1050, 1260]];
  assert.deepEqual(
    staffing(d, 0).filter((g) => g.day === 3 && g.role === "Registered nurse"),
    [],
  );
  d.people.find((p) => p.id === relief.person).eligible = false;
  assert.deepEqual(
    staffing(d, 0).filter((g) => g.day === 3 && g.role === "Registered nurse"),
    [gap],
  );
  d.people.find((p) => p.id === relief.person).eligible = true;
  d.shifts.push({ ...relief, id: "same-person" });
  d.minima.find((b) => b.role === gap.role && b.name === "Late").need = 2;
  assert.ok(
    staffing(d, 0).some(
      (g) => g.day === 3 && g.have === 1 && g.start <= 1050 && g.end >= 1230,
    ),
  );
});
test("Group training takes a worker out of simultaneous cover and blocks double booking", () => {
  const d = seed(),
    s = d.sessions[0],
    p = d.shifts.find(
      (a) => a.day === 2 && a.kind === "Early" && a.person === "MH003",
    );
  s.people.push(p.person);
  assert.throws(() => validate(d, p), /group training/);
  assert.ok(
    staffing(d, 0).some(
      (g) =>
        g.day === 2 &&
        g.role === "Registered nurse" &&
        g.start === 540 &&
        g.end === 750,
    ),
  );
});
test("Overnight carry-in, split interval gap and per-assignment credit changes", () => {
  const d = seed(),
    s = d.shifts.find(
      (a) => a.day === -1 && a.kind === "Night" && a.person === "MH008",
    );
  assert.ok(s);
  s.parts = [[1230, 420]];
  assert.ok(
    staffing(d, 0).some((g) => g.day === 0 && g.start === 420 && g.end === 480),
  );
  const night = d.shifts.find((a) => a.day === 0 && a.kind === "Night");
  for (const reason of ["", "Fixture exception."])
    assert.throws(() => validate(d, { ...night, credit:630, reason }), /match the shift times/);
  assert.deepEqual(templates.Night, [1230, 480, 690]);
  const th = d.shifts.find(
    (a) =>
      a.id ===
      affected(
        d,
        staffing(d, 0).find((g) => g.day === 3 && g.role === "Registered nurse"),
      )[0],
  );
  Object.assign(th, {
    kind: "Split",
    parts: [
      [840, 1050],
      [1080, 1230],
    ],
    credit: 360,
    reason: "Two work intervals.",
  });
  validate(d, th);
  applyDecision(d, {type:"actual", id:th.id, category:"Care worked", minutes:360,
    reason:"Worked both intervals", rev:d.ledger.rev}, "rowan", "fixture");
  assert.ok(
    staffing(d, 0).some(
      (g) => g.day === 3 && g.start === 1050 && g.end === 1080,
    ),
  );
});
test("PostgreSQL persistence, named audit and competing managers", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "mary-rota-fixture-"));
  const original = {
    url: process.env.DATABASE_URL,
    data: process.env.ROTA_DATA,
    port: process.env.ROTA_PG_PORT,
  };
  delete process.env.DATABASE_URL;
  process.env.ROTA_DATA = dir;
  process.env.ROTA_PG_PORT = "55441";
  let db;
  try {
    db = await database(seed);
    const d = await db.read(),
      g = staffing(d, 0).find(
        (g) => g.day === 3 && g.role === "Registered nurse",
      ),
      shift = d.shifts.find((a) => a.id === affected(d, g)[0]);
    const edit = {
      ...shift,
      parts: [[840, 1260]],
      credit: 420,
      reason: "Extended dummy cover.",
    };
    edit.reviewedStaffing=projectedShift(d,shift,edit).review;
    const results = await Promise.allSettled([
      db.save(edit, "rowan"),
      db.save(edit, "alex"),
    ]);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(
      results.find((r) => r.status === "rejected").reason.code,
      "STALE",
    );
    const changed = await db.read();
    assert.ok(changed.ledger.actuals.find((a) => a.id === shift.id).review);
    await db.decision(
      {
        type: "actual",
        id: shift.id,
        category: "Care worked",
        minutes: 420,
        reason: "Confirmed extension",
        rev: changed.ledger.rev,
      },
      "rowan",
    );
    assert.ok(
      !staffing(await db.read(), 0).some(
        (g) => g.day === 3 && g.role === "Registered nurse",
      ),
    );
    const audit = (await db.pool.query("SELECT * FROM mh_audit")).rows;
    assert.equal(audit.length, 1);
    const {reason:privateReason,...safePrior}=shift;
    assert.deepEqual(audit[0].previous, safePrior);
    assert.equal(audit[0].current.credit, 420);
    assert.ok(["alex", "rowan"].includes(audit[0].actor));
    assert.equal(audit[0].rule_version, "manager-3");
    const a = d.shifts.find((x) => x.day === 0 && x.person === "MH001"),
      b = d.shifts.find((x) => x.day === 0 && x.person === "MH006");
    const current=await db.read();
    await Promise.all([
      db.save({ ...a, reason: "Manager A test", reviewedStaffing:projectedShift(current,a,a).review }, "rowan"),
      db.save({ ...b, reason: "Manager B test", reviewedStaffing:projectedShift(current,b,b).review }, "alex"),
    ]);
    await db.close();
    db = await database();
    assert.ok(
      !staffing(await db.read(), 0).some(
        (g) => g.day === 3 && g.role === "Registered nurse",
      ),
    );
    assert.equal(
      (await db.pool.query("SELECT count(*)::int n FROM mh_audit")).rows[0].n,
      3,
    );
    const request = {
      person: "MH002",
      kind: "Custom",
      day: 0,
      parts: [[540, 1020]],
      credit: 60, // The server calculates the full eight-hour interval.
      status: "Requested",
      reason: "Retry regression",
      operation: "fixture-retry-operation",
    };
    const replay = await Promise.all([
      db.save(request, "rowan"),
      db.save(request, "rowan"),
      db.save(request, "rowan"),
    ]);
    assert.equal(new Set(replay.map((x) => x.id)).size, 1);
    assert.equal((await db.read()).shifts.find(s=>s.id===replay[0].id).credit,480);
    assert.equal(
      (await db.read()).shifts.filter((a) => a.reason === "Retry regression")
        .length,
      1,
    );
    await assert.rejects(
      db.save({ ...request, day: 2 }, "rowan"),
      /already used/,
    );
    const priorSession=(await db.read()).sessions[0];
    await db.decision({type:"deleteTraining",id:priorSession.id,rev:(await db.read()).ledger.rev},"rowan");
    // Re-open an actual pre-1.7 row and ledger together.
    await db.tx(async c => {
      await c.query("UPDATE mh_shift SET credit=60,reason=$2 WHERE id=$1",[replay[0].id,"Relief for registered nurse gap on Monday"]);
      await c.query("UPDATE mh_ledger SET payload=jsonb_set(payload,'{reliefTeams}',$1::jsonb) WHERE id=1",
        [JSON.stringify({[replay[0].id]:"Early"})]);
    });
    await db.close();
    db=await database();
    const upgraded = await db.read();
    const ordinary = upgraded.shifts.find(s=>s.id===replay[0].id);
    assert.equal(ordinary.kind,"Early");
    assert.equal(ordinary.reason,"");
    assert.deepEqual(ordinary.parts,request.parts);
    assert.equal(ordinary.credit,480);
    assert.equal(ordinary.person,request.person);
    assert.equal(ordinary.rev,replay[0].rev+2);
    assert.ok(!upgraded.ledger.reliefTeams);
    assert.ok(!(await db.read()).sessions.some(s=>s.id===priorSession.id));
    assert.equal((await db.pool.query("SELECT 1 FROM mh_booking WHERE session=$1",[priorSession.id])).rowCount,0);
    const rev=(await db.read()).ledger.rev;
    const sign=await Promise.allSettled([200,201].map((start,i)=>
      db.decision({type:"close",start,weeks:start+4,rev},"manager"+i)));
    assert.equal(sign.filter(r=>r.status==="fulfilled").length,1);
    const signed=(await db.read()).ledger.closed, start=signed.start, end=signed.weeks;
    const decide=async change=>db.decision({...change,rev:(await db.read()).ledger.rev},"rowan");
    await assert.rejects(decide({type:"payrollWindow",start:start-3,length:4}),/overlaps/);
    await decide({type:"unlock",weeks:end,version:1,reason:"Recheck the test"});
    await decide({type:"close",start,weeks:end,resignVersion:1});
    assert.equal((await db.pool.query("SELECT count(*)::int AS n FROM mh_payroll_week")).rows[0].n,4);
    // In this disposable database, exercise migration of a pre-reservation signed handover.
    await db.pool.query("TRUNCATE mh_payroll_week");
    await db.pool.query("UPDATE mh_ledger SET payload=jsonb_set(payload,'{periods}','[]'::jsonb)");
    await db.close();db=await database();
    assert.equal((await db.pool.query("SELECT count(*)::int AS n FROM mh_payroll_week")).rows[0].n,4);
    // The database alone must still refuse new overlapping periods if report metadata is lost.
    await db.pool.query("UPDATE mh_ledger SET payload=payload - 'closed' - 'periods'");
    await assert.rejects(decide({type:"payrollWindow",start:end-1,length:5}),/overlaps/);
    await assert.rejects(decide({type:"close",start:end-1,weeks:end+3}),/overlaps/);
    const personId = (await db.read()).people[0].id;
    await assert.rejects(decide({type:"booking",person:personId,category:"Annual leave",
      rows:[{day:start*7,leave:420}]}),/Payroll is locked/);
    await assert.rejects(decide({type:"session",day:start*7,title:"Locked learning",
      mode:"timed",start:600,end:660,people:[personId]}),/Payroll is locked/);
    await decide({type:"payrollWindow",start:end,length:4});
  } finally {
    if (db) await db.close();
    await rm(dir, { recursive: true, force: true });
    for (const [key, val] of [
      ["DATABASE_URL", original.url],
      ["ROTA_DATA", original.data],
      ["ROTA_PG_PORT", original.port],
    ]) {
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
  }
});

import { applyDecision, payReport } from "../public/core.js";
test("Attendance, paid override, weekly and period cut-offs, frozen decisions", () => {
  const d = seed(),
    id = d.sessions[0].people[0];
  const apply = (input) =>
    applyDecision(
      d,
      { ...input, rev: d.ledger.rev },
      "rowan",
      "2026-11-17T22:00:00Z",
    );
  const report = () => payReport(d, 5).find((p) => p.id === id);
  const before = report().total;
  assert.throws(() => apply({ type: "publish", week: 0, reason: "" }));
  const expectedGaps = staffing(d,0);
  apply({ type: "publish", week: 0, reason: "Fixture escalation" });
  apply({ type: "target", day: 3, band: "Late", support: 13, senior: 3 });
  assert.deepEqual(d.ledger.publications[0].gaps, expectedGaps);
  assert.ok(staffing(d, 0).some((g) => g.day === 3 && g.need === 13));
  for (const person of d.sessions[0].people)
    apply({
      type: "attendance",
      session: "TR-A",
      person,
      attended: 120,
      paid: 120,
    });
  apply({
    type: "attendance",
    session: "TR-A",
    person: id,
    attended: 120,
    paid: 180,
    reason: "Authorised additional hour",
  });
  assert.equal(report().total["Training paid"] - before["Training paid"], 180);
  assert.equal(report().total["Total worked"] - before["Total worked"], 120);
  apply({
    type: "session",
    mode: "direct",
    context: "separate",
    day: 34,
    people: [id],
    individual: true,
    title: "Refresher",
    credit: 75,
  });
  apply({
    type: "attendance",
    session: d.sessions.at(-1).id,
    person: id,
    attended: 75,
    paid: 75,
  });
  assert.equal(report().total["Training paid"], 255);
  apply({ type: "close", weeks: 4 });
  const frozen = d.ledger.closed.report.find((p) => p.id === id);
  assert.equal(frozen.rows.length, 4);
  assert.equal(frozen.total["Training paid"], 180);
  assert.throws(
    () =>
      apply({
        type: "attendance",
        session: "TR-A",
        person: id,
        attended: 90,
        paid: 90,
      }),
    /locked/,
  );
});

import { weekendShift, upgradeLedger } from "../public/core.js";
test("Weekly overtime eligibility is independent of actual worked hours", () => {
  const d = seed(),
    person = d.people[0].id;
  d.ledger.contracts[person] = 35 * 60;
  const actual = (category, h) => ({
    category,
    minutes: h * 60,
    day: 0,
    person,
    weekend: 0,
  });
  const care = actual("Care worked", 32),
    leave = actual("Annual leave", 7);
  d.shifts = [];
  d.ledger.actuals = [care, leave];
  const row = () => payReport(d, 4)[0].rows[0];
  for (const category of [
    "Annual leave",
    "Compassionate leave",
    "Maternity leave",
    "Sick leave",
  ]) {
    leave.category = category;
    leave.countForOvertime = false; // Older records may have an exclusion.
    assert.equal(row().Overtime, 240);
    assert.equal(row()["Total worked"], 1920);
  }
});
test("Whole shift treatment from Friday late through Sunday night and locked history", () => {
  for (const [day, kind, want] of [
    [4, "Early", false],
    [4, "Long day", true],
    [4, "Late", true],
    [4, "Night", true],
    [5, "Early", true],
    [6, "Night", true],
    [7, "Early", false],
  ])
    assert.equal(weekendShift(day, { kind }), want);
  assert.equal(weekendShift(4, { kind: "Custom", parts: [[840, 1030]] }), true);
  const old = {
    rev: 10,
    closed: { weeks: 4 },
    actuals: [
      { day: 4, id: "old", weekend: 420 },
      {
        day: 32,
        id: "day",
        category: "Care worked",
        minutes: 810,
        weekend: 420,
      },
      {
        day: 34,
        id: "sun",
        category: "Care worked",
        minutes: 690,
        weekend: 210,
      },
    ],
  };
  assert.ok(
    upgradeLedger(old, [
      { id: "day", kind: "Long day" },
      { id: "sun", kind: "Night" },
    ]),
  );
  assert.deepEqual(
    old.actuals.map((a) => a.weekend),
    [420, 420, 690],
  );
  assert.equal(upgradeLedger(old, []), false);
});

test("Partial sickness preserves the plan, identifies uncovered minutes and credits relief once", () => {
  const d = seed(),
    a = d.shifts.find(
      (s) => s.day === 1 && s.person === "MH002" && s.kind === "Early",
    );
  const plan = structuredClone(a),
    before = payReport(d, 5).find((p) => p.id === a.person).rows[0];
  const act = (input) =>
    applyDecision(d, { ...input, rev: d.ledger.rev }, "rowan", "2026-12-01");
  const change = {
    type: "departure",
    id: a.id,
    finish: 690,
    worked: 240,
    leave: 180,
    category: "Sick leave",
    reason: "Recorded departure",
  };
  act(change);
  act(change);
  assert.deepEqual(a, plan);
  const row = payReport(d, 5).find((p) => p.id === a.person).rows[0];
  assert.equal(row["Care worked"], before["Care worked"] - 180);
  assert.equal(row["Sick leave"], before["Sick leave"] + 180);
  const gap = staffing(d, 0).find(
    (g) => g.day === 1 && g.role === "Registered nurse",
  );
  assert.deepEqual([gap.start, gap.end], [690, 870]);
  const relief = {
    id: "relief-test",
    rev: 1,
    day: 1,
    person: "MH001",
    kind: "Custom",
    parts: [[690, 870]],
    credit: 180,
    reason: "Relief",
    status: "Confirmed",
  };
  validate(d, relief);
  d.shifts.push(relief);
  assert.ok(!staffing(d, 0).some((g) => g.day === 1 && g.role === gap.role));
  const prior = payReport(d, 5)[0].rows[0]["Care worked"];
  const attendance = {
    type: "actual",
    id: relief.id,
    minutes: 180,
    category: "Care worked",
    reason: "Relief completed",
  };
  act(attendance);
  act(attendance);
  assert.equal(payReport(d, 5)[0].rows[0]["Care worked"], prior);
  assert.throws(() => validate(d, { ...a, credit:240, parts: [[450, 690]] }), /departure/);
  act({
    type: "actual",
    id: a.id,
    minutes: 420,
    category: "Care worked",
    reason: "Corrected attendance",
  });
  assert.equal(d.ledger.actuals.find((x) => x.id === a.id).absence, undefined);
});
test("Sunday night early departure changes only the worked weekend hours and carries cover into Monday", () => {
  const d = seed(),
    a = d.shifts.find(
      (s) => s.day === 6 && s.person === "MH006" && s.kind === "Night",
    );
  applyDecision(
    d,
    {
      type: "departure",
      id: a.id,
      finish: 180,
      worked: 390,
      leave: 300,
      category: "Sick leave",
      reason: "Went home",
      rev: d.ledger.rev,
    },
    "alex",
    "test",
  );
  const actual = d.ledger.actuals.find((x) => x.id === a.id);
  assert.equal(actual.weekend, 390);
  assert.ok(
    staffing(d, 1).some(
      (g) =>
        g.day === 7 &&
        g.role === "Registered nurse" &&
        g.start === 180 &&
        g.end === 480,
    ),
  );
});

test("Each care band has independently dated nurse, senior and support targets, including overnight carry-in", () => {
  const d = seed();
  const change = (day, band, support, senior, nurse) =>
    applyDecision(
      d,
      { type: "target", rev: d.ledger.rev, day, band, support, senior, nurse },
      "alex",
      "test",
    );
  for (const band of ["Early", "Late", "Night"]) change(6, band, 15, 3, 2);
  const gaps = staffing(d, 0),
    monday = staffing(d, 1);
  for (const band of ["Early", "Late", "Night"]) {
    for (const [role, need] of [
      ["Registered nurse", 2],
      ["Senior support", 3],
      ["Support worker", 15],
    ]) {
      assert.ok(
        gaps.some(
          (g) =>
            g.day === 6 &&
            g.start >= 450 &&
            g.band === band &&
            g.role === role &&
            g.need === need,
        ),
      );
      assert.ok(
        !gaps.some((g) => g.day < 6 && g.role === role && g.need === need),
      );
    }
  }
  assert.ok(gaps.some((g) => g.day === 6 && g.start === 0));
  assert.ok(
    monday.some(
      (g) =>
        g.day === 7 &&
        g.start === 0 &&
        g.need === 2 &&
        g.role === "Registered nurse",
    ),
  );
  change(7, "Night", 5, 1, 0);
  assert.ok(
    !staffing(d, 1).some(
      (g) => g.day === 7 && g.start >= 1230 && g.role === "Registered nurse",
    ),
  );
  assert.ok(
    !staffing(d, 1).some(
      (g) => g.day === 7 && g.end === 480 && g.role === "Registered nurse",
    ),
  );
  change(8, "Early", 12, 2, undefined);
  assert.ok(
    staffing(d, 1).some(
      (g) =>
        g.day === 8 &&
        g.band === "Early" &&
        g.role === "Registered nurse" &&
        g.need === 2,
    ),
  );
  for (const n of [-1, 1.5, 101, null])
    assert.throws(() => change(8, "Early", 12, 2, n), /whole numbers/);
});

test("Daily chef cover includes weekends, excludes absent or requested chefs, and counts each person once", () => {
  const d = seed(),
    sunday = 6,
    chef = d.shifts.find(
      (s) =>
        s.day === sunday &&
        d.people.find((p) => p.id === s.person).role === "Chef",
    );
  const check = () =>
    staffing(d, 0).find((g) => g.day === sunday && g.role === "Chef");
  const record = d.ledger.actuals.find((a) => a.id === chef.id);
  const apply = (input) =>
    applyDecision(d, { ...input, rev: d.ledger.rev }, "alex", "test");
  assert.equal(check(), undefined);
  chef.status = "Requested";
  assert.deepEqual(check(), {
    day: 6,
    role: "Chef",
    band: "Daily",
    need: 1,
    have: 0,
    start: 0,
    end: 1440,
  });
  chef.status = "Confirmed";
  apply({
    type: "actual",
    id: chef.id,
    category: "Sick leave",
    minutes: 480,
    reason: "Fixture sickness",
  });
  assert.equal(check().have, 0);
  apply({
    type: "actual",
    id: chef.id,
    category: "Care worked",
    minutes: 480,
    reason: "Corrected attendance",
  });
  assert.equal(record.wholeShiftAbsent, false);
  d.sessions.push({
    id: "chef-training",
    day: sunday,
    start: 480,
    end: 960,
    people: [chef.person],
  });
  assert.equal(check().have, 0);
  d.sessions.at(-1).end = 720;
  assert.equal(check(), undefined);
  apply({ type: "target", day: sunday, band: "Daily", chef: 2 });
  d.shifts.push({ ...chef, id: "split-cover", parts: [[995, 1050]] });
  assert.equal(check().have, 1);
  assert.ok(!staffing(d, 0).some((g) => g.role === "Chef" && g.day < sunday));
  const other = d.people.find((p) => p.role === "Chef" && p.id !== chef.person);
  d.shifts.push({ ...chef, id: "other-chef", person: other.id });
  assert.equal(check(), undefined);
  assert.throws(
    () => apply({ type: "target", day: 6, band: "Daily", chef: -1 }),
    /whole numbers/,
  );
});

test("Changing the Night template preserves a previously booked 20:30–07:30 Night", () => {
  const data = seed();
  const oldNight = data.shifts.find((a) => a.day === 0 && a.kind === "Night");
  Object.assign(oldNight, { parts: [[1230, 450]], credit: 660, reason: "" });
  validate(data, { ...oldNight });
  assert.deepEqual(oldNight.parts, [[1230, 450]]);
  assert.deepEqual(templates.Night, [1230, 480, 690]);
  assert.throws(() => validate(data, { ...oldNight, credit:675 }), /match the shift times/);
});
