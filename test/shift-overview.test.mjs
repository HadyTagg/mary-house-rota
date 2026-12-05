import test from "node:test";
import assert from "node:assert/strict";
import {savedOverviewRoles} from "../public/workforce.js";
import {demoRota, seed} from "../seed.mjs";
import {applyDecision, gapShiftDay, limitingCoverInterval, nextStaffingTargetDay, shiftStaffingOverview, staffing, targetFor} from "../public/core.js";

test("one RN target applies on every day, with only complete cover meeting the target", () => {
  const data = demoRota(), role = "Registered nurse";
  applyDecision(data,{type:"target",rev:data.ledger.rev,day:7,band:"Early",counts:{[role]:1}},"manager","2026-12-05T12:00:00Z");
  for (const [day,kind,parts] of [[7,"Early",[[450,870]]],[8,"Custom",[[450,840]]],
    [9,"Split",[[450,600],[630,870]]],[13,"Long day",[[450,1260]]]]) {
    data.shifts.push({id:"d"+day,person:"MH001",day,kind,parts,status:"Confirmed"});
  }
  const overview = shiftStaffingOverview(data,1);
  const counts = overview.Early.map(roles=>limitingCoverInterval(roles.get(role)));
  assert.deepEqual(counts.map(s=>[s.have,s.need]),[[1,1],[0,1],[0,1],[0,1],[0,1],[0,1],[1,1]]);
  assert.deepEqual(counts.slice(1,3).map(s=>[s.start%1440,s.end%1440]),[[840,870],[600,630]]);
  assert.deepEqual(staffing(data,1).map(s=>s.day), [8,9,10,11,12]);
  assert.equal(limitingCoverInterval(overview.Late[0].get(role)),undefined);
  assert.ok(shiftStaffingOverview(data,2).Early.every(roles=>limitingCoverInterval(roles.get(role)).need===1));
});

test("summaries pair a headcount with its own active target across an overnight change", () => {
  const data=demoRota(), role="Registered nurse", night=6;
  data.ledger.targets=[{day:7,band:"Night",counts:{[role]:1}}];
  data.shifts.push({id:"cover", day:7, person:"MH001",kind:"Night",parts:[[0,480]],status:"Confirmed"});
  const nightCover=()=>shiftStaffingOverview(data,0).Night[night].get(role);
  assert.deepEqual(nightCover().map(s=>[s.have,s.need]),[[0,0],[1,1]]);
  assert.deepEqual(limitingCoverInterval(nightCover()),{start:7*1440,end:7*1440+480,have:1,need:1});
  data.ledger.targets.push({day:6,band:"Night",counts:{[role]:1}}, {day:7,band:"Night",counts:{[role]:3}});
  const worst=limitingCoverInterval(nightCover());
  assert.deepEqual([worst.have,worst.need],[1,3]);
});

test("the next scheduled setting is specific to the role, band and date, including a saved zero", () => {
  const data=demoRota(), role="Registered nurse";
  data.ledger.targets=[{day:8,band:"Early",counts:{[role]:2}}, {day:7,band:"Early",counts:{Chef:2}},
    {day:8,band:"Early",nurse:0}, {day:6,band:"Night",counts:{[role]:5}},
    {day:7,band:"Early",female:{minimum:1,roles:[role]}}];
  assert.equal(nextStaffingTargetDay(data,0,"Early",role),8);
  assert.equal(targetFor(data,8,"Early",role),0);
  assert.equal(nextStaffingTargetDay(data,8,"Early",role),undefined);
  assert.equal(nextStaffingTargetDay(data,0,"Early",null),7);
});

test("saving senior and support minima through the older form does not schedule a nurse target", () => {
  const data=demoRota(), role="Registered nurse";
  const save=(type,fields)=>applyDecision(data,{type,rev:data.ledger.rev,...fields},"manager","2026-12-05T12:00:00Z");
  save("target",{day:9,band:"Early",senior:2,support:3});
  save("target",{day:7,band:"Early",counts:{[role]:1}});
  assert.equal(nextStaffingTargetDay(data,7,"Early",role),undefined);
  const gaps=staffing(data,1).filter(g=>g.role===role);
  assert.equal(gaps.length,7);
  assert.ok(gaps.every(g=>g.have===0 && g.need===1));
  assert.ok(shiftStaffingOverview(data,1).Early.every(roles=>limitingCoverInterval(roles.get(role)).need===1));
  save("publish",{week:1,reason:"Review uncovered shifts"});
  assert.deepEqual(data.ledger.publications.at(-1).gaps.filter(g=>g.role===role),gaps);
  save("target",{day:9,band:"Early",senior:2,support:3,nurse:0});
  assert.deepEqual(staffing(data,1).filter(g=>g.role===role).map(g=>g.day),[7,8]);
  assert.deepEqual(data.ledger.publications.at(-1).gaps.filter(g=>g.role===role),gaps);
});

test("weekly overview has the same short intervals as staffing checks for every shift and role", () => {
  const data=seed();
  for (const week of [0,1]) {
    const shifts=shiftStaffingOverview(data,week);
    const gaps=staffing(data,week);
    for (const [band,days] of Object.entries(shifts)) {
      assert.equal(days.length,7);
      for (const [i,roles] of days.entries()) {
        const day=week*7+i;
        for (const [role,spans] of roles) {
          const observed=spans.filter(s=>s.have<s.need).map(({start,end,need,have})=>[start,end,need,have]);
          const expected=gaps.filter(g=>g.band===band && gapShiftDay(g)===day && g.role===role)
            .map(g=>[g.day*1440+g.start,g.day*1440+g.end,g.need,g.have]);
          assert.deepEqual(observed,expected);
        }
      }
    }
  }
});

test("Sunday night measures an untargeted role and applies Monday’s new role and female minima after midnight", () => {
  const data=demoRota(), role="Registered nurse";
  data.shifts.push({id:"sun",person:"MH001",kind:"Night",day:6,status:"Confirmed",parts:[[1230,480]],credit:690});
  data.ledger.targets=[{day:7,band:"Night",counts:{[role]:2},female:{minimum:2,roles:[role]}}];
  const night=shiftStaffingOverview(data,0).Night[6];
  assert.deepEqual(night.get(role),[
    {start:6*1440+1230,end:7*1440,have:1,need:0},
    {start:7*1440,end:7*1440+480,have:1,need:2},
  ]);
  assert.deepEqual(night.get(null).at(-1),{...night.get(role).at(-1), roles:[role]});
  assert.equal(shiftStaffingOverview(data,1).Night[0].get(role)[0].have,0);
});

test("untargeted cover falls during on-duty training and a partial sickness absence", () => {
  const data=demoRota(), role="Registered nurse";
  const shift={id:"early",person:"MH001",kind:"Early",day:0,status:"Confirmed",parts:[[450,870]],credit:420};
  data.shifts.push(shift);
  data.sessions.push({id:"training",day:0,title:"Moving and handling",mode:"timed",context:"auto",
    start:540,end:600,credit:60,people:[shift.person]});
  data.ledger.actuals.push({id:shift.id,person:shift.person,day:0,category:"Care worked",intervals:[[450,780]],
    minutes:330,absence:{category:"Sick leave",minutes:90,span:[780,870]}});
  assert.deepEqual(shiftStaffingOverview(data,0).Early[0].get(role).map(s=>[s.start,s.end,s.have,s.need]),[
    [450,540,1,0],[540,600,0,0],[600,780,1,0],[780,870,0,0],
  ]);
});

test("two seniors on duty: checks and overview share exact handover cover, including partial absences", () => {
  const data = demoRota(), day = 4, role = "Senior support";
  const people = data.people.filter(p => p.role === role);
  const add = (i,kind,start,end) => data.shifts.push({id:kind,person:people[i].id,day,kind,
    parts:[[start,end]],credit:(end-start+1440)%1440,status:"Confirmed",rev:1});
  add(0,"Early",450,870);
  add(1,"Long day",450,1260);
  add(2,"Late",840,1260);
  add(3,"Night",1230,480);
  data.ledger.targets = ["Early","Late"].map(band => ({day,band,counts:{[role]:2}}));
  const gaps = () => staffing(data,0).filter(g => g.day === day && g.role === role);
  const spanAt = (overview,band,minute) => overview[band][day].get(role)
    .find(s => s.start <= day*1440+minute && day*1440+minute < s.end);
  const full = shiftStaffingOverview(data,0);
  assert.deepEqual(gaps(),[]);
  for (const band of ["Early","Late"]) assert.equal(spanAt(full,band,840).have,3);
  assert.equal(spanAt(full,"Late",870).have,2);

  // The Early worker goes home sick, the Long day worker is briefly in training,
  // and a duplicate legacy Late allocation must still count as just one person.
  data.ledger.actuals.push({id:"Early",person:people[0].id,day,category:"Care worked",
    minutes:390,intervals:[[day*1440+450,day*1440+840]],
    absence:{category:"Sick leave",minutes:30,span:[day*1440+840,day*1440+870]}});
  data.sessions.push({id:"training",day,title:"Workshop",mode:"timed",context:"auto",
    start:850,end:860,credit:10,people:[people[1].id]});
  data.shifts.push({...data.shifts[2],id:"duplicated-late"});
  assert.deepEqual(gaps().map(g=>[g.band,g.start,g.end,g.have,g.need]),
    [["Early",850,860,1,2],["Late",850,860,1,2]]);
  const partial = shiftStaffingOverview(data,0);
  for (const band of ["Early","Late"]) {
    assert.deepEqual([840,850,860].map(t=>spanAt(partial,band,t).have),[2,1,2]);
  }
});

test("shared cover uses configured handover times and each band's own minimum", () => {
  const d=demoRota(), role="Senior support", person=d.people.find(p=>p.role===role).id;
  d.ledger.shiftTimes=[{day:0,times:{Early:[450,885],Late:[870,1260],"Long day":[450,1260],Night:[1230,480]}}];
  d.ledger.targets=[{day:0,band:"Early",counts:{[role]:2}},{day:0,band:"Late",counts:{[role]:1}}];
  d.shifts.push({id:"early",kind:"Early",person,parts:[[450,885]],day:0,status:"Confirmed",credit:435,rev:1});
  const overview=shiftStaffingOverview(d,0);
  assert.deepEqual(overview.Late[0].get(role),[
    {start:870,end:885,have:1,need:1},{start:885,end:1260,have:0,need:1},
  ]);
  assert.deepEqual(overview.Early[0].get(role),[{start:450,end:885,have:1,need:2}]);
});

test("daily overview uses the same distinct available people and dated targets as Staffing checks", () => {
  const data = demoRota();
  const role = "Registered nurse";
  data.ledger.targets = [{day:2,band:"Daily",counts:{[role]:1}}, {day:5,band:"Daily",counts:{[role]:0}}];
  const add = (id, day, start, end, person="MH001") => data.shifts.push({
    id, person, day, kind:"Custom", status:"Confirmed", parts:[[start,end]], credit:end-start
  });
  add("morning",2,480,600);
  add("afternoon",2,780,900);
  add("course",2,600,720,"MH002");
  data.sessions.push({id:"training",day:2,title:"Workshop",mode:"timed",context:"auto",
    start:600,end:720,credit:120,people:["MH002"]});
  const checks = [];
  staffing(data,0,entry => { if (entry.band === "Daily") checks.push([entry.day,entry.role,entry.have,entry.need]); });
  const daily = shiftStaffingOverview(data,0).Daily.flatMap((roles,day) =>
    [...roles].filter(([, [entry]]) => entry.need).map(([id,[entry]]) => [day,id,entry.have,entry.need]));
  assert.deepEqual(daily, [[2,role,1,1],[3,role,0,1],[4,role,0,1]]);
  assert.deepEqual(daily, checks);
});

test("legacy shared role choices survive section edits, empty selections and older clients", () => {
  const data=demoRota();
  data.ledger.overviewRoles=["Chef"];
  const shared={Early:["Chef"],Late:["Chef"],Night:["Chef"]};
  assert.deepEqual(savedOverviewRoles(data.ledger),shared);
  const save=fields=>applyDecision(data,{type:"overviewRoles",rev:data.ledger.rev,...fields},"manager","2026-12-04T12:00:00Z");
  save({rolesByBand:{Early:["Registered nurse"],Daily:[]}});
  const expected={...shared,Early:["Registered nurse"],Daily:[]};
  assert.deepEqual(data.ledger.overviewRolesByBand,expected);
  assert.throws(()=>save({rolesByBand:{Early:[],Daily:["unknown role"]}}));
  assert.deepEqual(data.ledger.overviewRolesByBand,expected);
  save({roles:["Support worker"]});
  assert.deepEqual(data.ledger.overviewRoles,["Support worker"]);
  assert.deepEqual(data.ledger.overviewRolesByBand,{Early:["Support worker"],Late:["Support worker"],Night:["Support worker"],Daily:[]});
});

test("overview keeps the effective female target roles when headcount stays constant at midnight", () => {
  const data = demoRota(), sunday = 6, monday = 7;
  const nightStart = sunday*1440+1230, midnight = monday*1440, finish = midnight+480;
  for (const [day, role] of [[sunday,"Registered nurse"], [monday,"Senior support"]]) {
    const member = data.people.find(p => p.role === role);
    data.ledger.profiles[member.id] = {sex:"Female"};
    data.shifts.push({id:member.id, person:member.id, kind:"Night", day:sunday,
      status:"Confirmed", parts:[[1230,480]], credit:690});
    applyDecision(data,{type:"target", rev:data.ledger.rev, day, band:"Night",
      counts:{[role]:1}, female:{minimum:2, roles:[role]}},"manager","2026-12-05T12:00:00Z");
  }
  const expected = [
    {start:nightStart, end:midnight, have:1, need:2, roles:["Registered nurse"]},
    {start:midnight, end:finish, have:1, need:2, roles:["Senior support"]},
  ];
  assert.deepEqual(shiftStaffingOverview(data,0).Night[sunday].get(null),expected);
  const checks = staffing(data,0).filter(g => g.check==="female" && gapShiftDay(g)===sunday)
    .map(g => ({start:g.day*1440+g.start, end:g.day*1440+g.end, have:g.have, need:g.need, roles:g.roles}));
  assert.deepEqual(checks,expected);
});

test("every overview interval uses the configured minimum for its band and calendar date", () => {
  const data = demoRota(), role = "Registered nurse";
  const targets = {Early:2, Late:3, Night:1, Daily:4};
  for (const [band, need] of Object.entries(targets))
    applyDecision(data,{type:"target",rev:data.ledger.rev,day:0,band,counts:{[role]:need}},"manager","2026-12-05T12:00:00Z");
  data.ledger.targets.push({day:3,band:"Early",counts:{[role]:5}}, {day:3,band:"Late",counts:{[role]:0}},
    {day:7,band:"Night",counts:{[role]:3}}, {day:4,band:"Early",counts:{Chef:1}});
  const windows = {Early:[450,870],Late:[840,1260],Night:[1230,1920],Daily:[0,1440]};
  for (const week of [0,1]) {
    const overview=shiftStaffingOverview(data,week);
    for (const [band,days] of Object.entries(overview)) {
      for (const [index,roles] of days.entries()) {
        const day=week*7+index;
        let cursor=day*1440+windows[band][0];
        for (const span of roles.get(role)) {
          assert.equal(span.start,cursor);
          for (let t=span.start;t<span.end;t++) {
            const date=Math.floor(t/1440);
            const need=band==="Early" && date>=3 ? 5 : band==="Late" && date>=3 ? 0 :
              band==="Night" && date>=7 ? 3 : targets[band];
            assert.equal(span.need,need);
          }
          cursor=span.end;
        }
        assert.equal(cursor,day*1440+windows[band][1]);
      }
    }
  }
});
