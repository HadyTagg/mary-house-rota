import test from "node:test";
import assert from "node:assert/strict";
import {demoRota, seed} from "../seed.mjs";
import {gapShiftDay, shiftStaffingOverview, staffing} from "../public/core.js";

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
  assert.deepEqual(night.get(null).at(-1),night.get(role).at(-1));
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
