import test from "node:test";
import assert from "node:assert/strict";
import { seed } from "../seed.mjs";
import { staffing, templates, payReport, workedEntries, applyDecision } from "../public/core.js";

function emptyTeam() {
  const d = seed();
  d.shifts = [];
  d.sessions = [];
  d.ledger.actuals = [];
  return d;
}
function add(d, p, day, kind, extra = {}) {
  const [start, end, credit] = templates[kind];
  const shift = { id: "test-" + d.shifts.length, person: p.id, kind, day,
    parts: [[start, end]], credit, status: "Confirmed", reason: "", rev: 1, ...extra };
  d.shifts.push(shift);
  return shift;
}
function decide(d, input) {
  applyDecision(d, { ...input, rev: d.ledger.rev }, "fictional.manager", "2026-12-01T15:00:00Z");
}

test("Sunday Night covers its own handover while Monday Early needs its own nurse", () => {
  const d = emptyTeam(), p = d.people[0];
  add(d,p,-1,"Night");
  const morning = staffing(d,0).filter((g) => g.role === p.role && g.day === 0);
  assert.ok(morning.some(g => g.band === "Early" && g.start === 450 && g.end === 870));
  assert.ok(!morning.some(g => g.band === "Night" && g.start < 480));
});

test("Night hours count on allocation with the shift's credit; requested and withdrawn shifts earn zero", () => {
  const d = emptyTeam(), p = d.people[0];
  const n = add(d,p,6,"Night",{parts:[[1230,450]],credit:660});
  add(d,p,5,"Late",{status:"Requested"});
  const row = () => payReport(d, 4)[0].rows[0];
  assert.equal(row()["Total worked"], 660);
  assert.equal(row()["Weekend worked"], 660);
  assert.equal(d.ledger.actuals.length, 0);
  decide(d, {type:"withdraw", id:n.id, reason:"Cancelled booking"});
  assert.equal(row()["Total worked"], 0);
});

test("Partial leave, sickness, and confirmed training take precedence over roster assumptions", () => {
  const d = emptyTeam(), p = d.people[0], s = add(d,p,0,"Early");
  const row = () => payReport(d,4)[0].rows[0];
  decide(d,{type:"booking",person:p.id,category:"Annual leave",rows:[{shift:s.id,day:0,start:660,end:870}]});
  assert.equal(row()["Total worked"],210);
  assert.equal(row()["Annual leave"],210);
  decide(d,{type:"booking",id:d.ledger.bookings[0].id,person:p.id,category:"Annual leave",rows:[]});
  assert.equal(row()["Total worked"],420);
  const sess={id:"learn",title:"Group learning",day:0,people:[p.id],context:"on",start:540,end:720,credit:180};
  d.sessions.push(sess);
  assert.equal(row()["Training attended"],0);
  decide(d,{type:"attendance",session:"learn",person:p.id,attended:180,paid:180});
  assert.equal(row()["Care worked"],240);
  assert.equal(row()["Training attended"],180);
  assert.equal(row()["Total worked"],420);
  d.sessions=[];
  decide(d,{type:"departure",id:s.id,category:"Sick leave",finish:660,worked:210,leave:210,reason:"Fictional exception"});
  assert.equal(row()["Care worked"],210);
  assert.equal(row()["Sick leave"],210);
});

test("Automatic hours freeze on sign-off; unconfirmed learning blocks close; signed corrections retain both versions", () => {
  const d = emptyTeam(), p = d.people[0], s = add(d,p,0,"Early");
  assert.equal(workedEntries(d).get(s.id).minutes,420);
  d.sessions.push({id:"learning",title:"Training",day:1,people:[p.id],start:540,end:600,credit:60});
  assert.throws(()=>decide(d,{type:"close",weeks:4}), /training booking/);
  decide(d,{type:"attendance",session:"learning",person:p.id,attended:0,paid:0});
  decide(d,{type:"close",weeks:4});
  assert.equal(d.ledger.closed.report[0].total["Total worked"],420);
  assert.ok(d.ledger.actuals.find((r)=>r.id===s.id).assumed);
  decide(d,{type:"unlock",weeks:4,version:1,reason:"Sickness reported"});
  decide(d,{type:"actual",id:s.id,category:"Sick leave",minutes:420,reason:"Reported sick"});
  decide(d,{type:"close",start:0,weeks:4,resignVersion:1});
  assert.equal(d.ledger.periods[0].report[0].total["Total worked"],420);
  assert.equal(d.ledger.closed.report[0].total["Total worked"],0);
  assert.equal(d.ledger.closed.report[0].total["Sick leave"],420);
});

test("Every role with a shift target keeps its own whole handovers, including a newly created role", async () => {
  const d=emptyTeam();
  decide(d,{type:"role",name:"Fictional coordinator"});
  const {roleList}=await import("../public/workforce.js");
  const roles=roleList(d);
  const counts=Object.fromEntries(roles.map(r=>[r.id,1]));
  for (const band of ["Early","Late","Night"]) decide(d,{type:"target",day:-1,band,counts});
  for (const role of roles) {
    decide(d,{type:"profile",name:"Fictional "+role.name,role:role.id,sex:"Not recorded",contract:420});
    const p=d.people.at(-1);
    add(d,p,-1,"Night");
    add(d,p,0,"Late");
    add(d,p,1,"Early");
    add(d,p,1,"Night");
    add(d,p,2,"Late");
    add(d,p,3,"Early");
  }
  const gaps=staffing(d,0);
  for (const role of roles) {
    for (const [day,band,start,end] of [[0,"Early",450,870],[1,"Late",840,1260],[2,"Night",1230,1920]])
      assert.deepEqual(gaps.filter(g=>g.day===day && g.band===band && g.role===role.id),
        [{day,band,role:role.id,start,end,have:0,need:1}]);
  }
});

test("Long day and custom intervals stay with one team through handover, including after a partial absence", () => {
  const d=emptyTeam(), p=d.people[0];
  const shift=add(d,p,0,"Long day");
  const gaps=()=>staffing(d,0).filter(g=>g.day===0 && g.role===p.role && g.band!=="Night")
    .map(g=>[g.band,g.start,g.end]);
  assert.deepEqual(gaps(),[["Late",840,870]]);
  shift.kind="Custom";
  assert.deepEqual(gaps(),[["Late",840,870]]);
  decide(d,{type:"booking",person:p.id,category:"Sick leave",rows:[{shift:shift.id,day:0,start:450,end:850}]});
  assert.deepEqual(gaps(),[["Early",450,850],["Late",840,870]]);
});

test("Sunday Night keeps Sunday's shift times while Monday's role target takes effect at midnight", () => {
  const d=emptyTeam(), p=d.people[0];
  const times={Early:[450,870],Late:[840,1260],"Long day":[450,1260],Night:[1230,510]};
  decide(d,{type:"shiftTimes",day:7,times});
  decide(d,{type:"target",day:7,band:"Night",counts:{[p.role]:2}});
  const gaps=staffing(d,0).filter(g=>g.role===p.role && g.band==="Night");
  assert.ok(gaps.some(g=>g.day===6 && g.start===1230 && g.end===1440 && g.need===1));
  assert.ok(gaps.some(g=>g.day===7 && g.start===0 && g.end===480 && g.need===2));
  assert.ok(staffing(d,1).some(g=>g.day===7 && g.band==="Night" && g.start===1230 && g.end===1950));
});
