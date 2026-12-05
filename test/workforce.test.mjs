import test from "node:test";
import assert from "node:assert/strict";
import { seed, demoRota } from "../seed.mjs";
import {auditChanges, auditSnapshot} from "../public/audit-model.js";
import {
  applyDecision,
  validate,
  staffing,
  payReport,
} from "../public/core.js";
import {
  roleList, orderedPlannerRoles,
  contractAt,
  segments,
  spanFor,
} from "../public/workforce.js";
function manager(d, x) {
  applyDecision(
    d,
    { ...x, rev: d.ledger.rev },
    "Fictional manager",
    "2026-11-17T23:00:00Z",
  );
}
test("staff telephone numbers retain their formatting and survive profile edits from older clients", () => {
  const data = demoRota(), person = data.people[0];
  const profile = {type:"profile", person:person.id, name:person.name, role:person.role, sex:"Not recorded"};
  const number = "+44 (0)1632 960123 ext 4";
  manager(data,profile);
  const before = auditSnapshot(data);
  manager(data,{...profile,phone:"  "+number+"  "});
  const [event] = auditChanges(before,auditSnapshot(data),"profile","edit-phone");
  assert.deepEqual(event.changes,{phone:{changed:true}});
  manager(data,profile);
  assert.equal(data.ledger.profiles[person.id].phone,number);
  manager(data,{type:"publish",week:0,reason:"Issue week"});
  assert.ok(!JSON.stringify(data.ledger.publications[0]).includes(number));
  for (const phone of [12345,"1".repeat(51)])
    assert.throws(()=>manager(data,{...profile,phone}),/telephone number/);
  assert.equal(data.ledger.profiles[person.id].phone,number);
  manager(data,{...profile,phone:""});
  assert.equal(data.ledger.profiles[person.id].phone,"");
});

test("Role archive retains links, frozen publication and prior shift cover", () => {
  const d = seed(),
    p = d.people[0],
    old = p.role,
    g = staffing(d, 0);
  manager(d, { type: "publish", week: 0, reason: "Fixture review" });
  const published = structuredClone(d.ledger.publications[0]);
  manager(d, { type: "role", id: old, name: "Duty nurse", archived: true });
  assert.deepEqual(staffing(d, 0), g);
  assert.equal(roleList(d).find((r) => r.id === old).name, "Duty Nurse");
  assert.throws(
    () =>
      manager(d, {
        type: "profile",
        name: "New worker",
        email: "",
        sex: "Not recorded",
        role: old,
        contract: 1800,
      }),
    /active role/,
  );
  assert.throws(
    () =>
      manager(d, {
        type: "profile",
        name: "New worker",
        email: "bad",
        sex: "Not recorded",
        role: "Chef",
        contract: 1800,
      }),
    /valid email/,
  );
  manager(d, {
    type: "profile",
    person: p.id,
    name: p.name,
    email: "",
    sex: "Not recorded",
    role: "Chef",
  });
  assert.deepEqual(staffing(d, 0), g);
  assert.deepEqual(d.ledger.publications[0], published);
});
test("Leave and sickness cannot overwrite one another, alter a signed week or double count unscheduled leave", () => {
  const d = seed(),
    s = d.shifts.find((a) => a.id === "anc-3-6");
  const row = { day: s.day, shift: s.id, start: 480, end: 720 };
  const x = {
    type: "booking",
    person: s.person,
    category: "Annual leave",
    rows: [row],
  };
  manager(d, x);
  const b = d.ledger.bookings[0];
  assert.equal(b.rows[0].leave, 240);
  assert.equal(d.ledger.actuals.find((x) => x.id === s.id).minutes, 240);
  assert.throws(
    () => manager(d, { ...x, category: "Sick leave" }),
    /overlaps sick leave/,
  );
  assert.throws(
    () =>
      manager(d, {
        type: "actual",
        id: s.id,
        category: "Care worked",
        minutes: 480,
        reason: "Duplicate",
      }),
    /linked absence/,
  );
  const before = structuredClone(d.ledger);
  assert.throws(
    () =>
      manager(d, {
        ...x,
        id: b.id,
        rows: [row, { day: NaN, shift: null, leave: 60 }],
      }),
    /valid rota date/,
  );
  assert.deepEqual(d.ledger, before);
  manager(d, { type: "booking", id: b.id, rows: [] });
  assert.deepEqual(
    d.ledger.actuals.find((a) => a.id === s.id),
    b.rows[0].original,
  );
  const blank = {
    type: "booking",
    person: s.person,
    category: "Annual leave",
    rows: [{ day: 0, shift: null, leave: 90 }],
  };
  manager(d, blank);
  const after = d.ledger.bookings[0];
  assert.throws(() => manager(d, blank), /already/);
  d.ledger.closed = { weeks: 4 };
  assert.throws(
    () => manager(d, { type: "booking", id: after.id, rows: [] }),
    /locked/,
  );
  assert.throws(
    () =>
      manager(d, {
        type: "contract",
        person: s.person,
        week: 1,
        once: true,
        pattern: [1200],
      }),
    /locked/,
  );
  assert.throws(() => validate(d, s), /locked/);
});
test("Partial annual leave counts the remaining shift hours immediately", () => {
  const d = seed(),
    s = d.shifts.find((a) => a.id === "anc-3-6");
  d.ledger.actuals = d.ledger.actuals.filter((a) => a.id !== s.id);
  const row = { shift: s.id, day: s.day, start: 480, end: 720 };
  const booking = {
    type: "booking",
    category: "Annual leave",
    person: s.person,
    rows: [row],
  };
  manager(d, booking);
  let a = d.ledger.actuals.find((r) => r.id === s.id);
  assert.equal(a.pending,false);
  assert.equal(a.minutes, 240);
  assert.equal(a.absence.minutes, 240);
  manager(d, {
    ...booking,
    id: d.ledger.bookings[0].id,
    rows: [{ ...row, confirmWorked: true }],
  });
  a = d.ledger.actuals.find((r) => r.id === s.id);
  assert.equal(a.minutes, 240);
  assert.equal(a.pending, false);
});
test("Training moves retain earned pay in its recorded week and require review, including removed attendees", () => {
  const d = seed(),
    s = d.sessions[0],
    id = s.people[0];
  manager(d, {
    type: "attendance",
    session: s.id,
    person: id,
    attended: 60,
  });
  manager(d, {
    type: "session",
    id: s.id,
    title: "Moved",
    day: 11,
    mode: "direct",
    context: "separate",
    credit: 60,
    people: [s.people[1]],
  });
  const entry = d.ledger.attendance[s.id + "-" + id];
  assert(entry.review);
  assert.equal(entry.history[0].paid, 60);
  assert.equal(
    payReport(d, 5).find((p) => p.id === id).rows[0]["Training paid"],
    60,
  );
  assert.throws(() => manager(d, { type: "close", weeks: 4 }), /Review|training booking/);
  manager(d, {
    type: "attendance",
    session: s.id,
    person: id,
    attended: 60,
    reason: "Reviewed",
    keepDate: false,
  });
  assert.equal(
    payReport(d, 5).find((p) => p.id === id).rows[1]["Training paid"],
    60,
  );
});
test("A short night sickness honours a break in a split assignment and weekly contract overrides", () => {
  const d = seed();
  const night = { day: 2, parts: [[1320, 360]] };
  assert.deepEqual(
    segments(night, spanFor(night, 120, 360)).map((x) => [x.absent, x.e - x.s]),
    [
      [false, 240],
      [true, 240],
    ],
  );
  const split = {
    day: 0,
    parts: [
      [420, 630],
      [660, 900],
    ],
  };
  assert.deepEqual(
    segments(split, spanFor(split, 600, 720)).map((x) => x.e - x.s),
    [180, 30, 60, 180],
  );
  const id = d.people[0].id;
  manager(d, { type: "contract", person: id, week: 0, pattern: [1800, 2160] });
  manager(d, {
    type: "contract",
    person: id,
    week: 1,
    once: true,
    pattern: [1920],
  });
  assert.deepEqual(
    [0, 1, 2, 3].map((w) => contractAt(d, id, w)),
    [1800, 1920, 1800, 2160],
  );
});

import { wholeLeaveWeeks } from "../public/workforce.js";
test("Whole-week leave covers Monday to Sunday across the epoch and year boundary",()=>{
  assert.deepEqual(wholeLeaveWeeks(-1,1),[-7,-1]);
  assert.deepEqual(wholeLeaveWeeks(30,2),[28,41]);
  assert.deepEqual(wholeLeaveWeeks(3,52),[0,363]);
  for (const n of [0,1.5,53,NaN]) assert.equal(wholeLeaveWeeks(4,n),null);
});

test("Planner order uses stable role IDs and leaves new roles and older issues usable", () => {
  const d = seed();
  const ids = () => orderedPlannerRoles(roleList(d), d.ledger.plannerRoleOrder).map(r => r.id);
  const [first, second, ...rest] = ids();
  manager(d, {type:"publish", week:0, reason:"Original planner"});
  manager(d, {type:"movePlannerRole", role:second, target:first, position:"before"});
  const reordered = [second, first, ...rest];
  assert.deepEqual(ids(), reordered);
  manager(d, {type:"publish", week:0, reason:"Reordered planner"});
  manager(d, {type:"role", id:second, name:"Renamed role", archived:false});
  manager(d, {type:"role", name:"Additional role", archived:false});
  const added = roleList(d).find(role => role.name === "Additional Role");
  assert.deepEqual(ids(), [...reordered, added.id]);
  assert.throws(() => manager(d, {type:"movePlannerRole", role:second, target:"unknown", position:"after"}));
  assert.deepEqual(d.ledger.plannerRoleOrder, reordered);
  assert.equal(d.ledger.publications[0].plannerRoleOrder, undefined);
  assert.deepEqual(d.ledger.publications[1].plannerRoleOrder, reordered);
});

test("role icons default by stable role ID, survive older role edits and record icon-only changes", () => {
  const data = demoRota(), id = "Registered nurse";
  const list = roleList(data);
  assert.equal(new Set(list.map(r=>r.icon)).size,list.length);
  const before = auditSnapshot(data);
  manager(data,{type:"role",id,name:"Registered nurse",icon:"pill"});
  const [event] = auditChanges(before,auditSnapshot(data),"role","edit-icon");
  assert.deepEqual(event.changes,{icon:{before:"stethoscope",after:"pill"}});
  manager(data,{type:"role",id,name:"Duty nurse",archived:true});
  assert.equal(roleList(data).find(r=>r.id===id).icon,"pill");
  assert.throws(()=>manager(data,{type:"role",id,name:"Duty nurse",icon:"constructor"}),/Choose an icon/);
  manager(data,{type:"role",name:"Relief staff"});
  assert.equal(roleList(data).find(r=>r.name==="Relief Staff").icon,"people");
});
