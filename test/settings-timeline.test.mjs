import test from "node:test";
import assert from "node:assert/strict";
import {demoRota} from "../seed.mjs";
import {contractHoursTimeline,shiftNameTimeline,shiftTargetTimeline,shiftTimeTimelines,staffRoleTimeline,weekendHoursTimeline} from "../public/settings-timeline.js";

test("the target timeline groups effective changes, including partial and legacy saves on the same date", () => {
  const data=demoRota(), nurse="Registered nurse", band="Early";
  data.minima=[{name:band,role:nurse,need:1}];
  data.ledger.targets=[
    {band,day:41,nurse:3}, {band,day:-21,nurse:4}, {band,day:-20,counts:{Chef:1}},
    {band,day:10,nurse:5}, {band,day:10,counts:{[nurse]:2}},
    {band,day:41,counts:{Chef:0}}, {band,day:12,nurse:2}, {band:"Late",day:16,nurse:8},
  ];
  assert.deepEqual(shiftTargetTimeline(data,band,10),[
    {day:-20,lines:[{label:"Chef",before:"Off",value:"1"}]},
    {day:10,lines:[{label:"Chef",value:"1"},{label:"Registered Nurse",before:"4",value:"2"}]},
    {day:41,lines:[{label:"Chef",before:"1",value:"Off"},{label:"Registered Nurse",before:"2",value:"3"}]},
  ]);
  assert.deepEqual(shiftTargetTimeline(data,"Daily",10),[{day:10,lines:[{value:"No active targets"}]}]);
});

test("female eligibility, retirement and the calendar date govern the visible schedule", () => {
  const data=demoRota(), band="shift-evening";
  data.ledger.shiftTypes={[band]:{name:"Evening",retiredFrom:13}};
  const female=(minimum,roles)=>({minimum,roles});
  data.ledger.targets=[
    {band,day:2,female:female(1,["Chef","Registered nurse"])},
    {band,day:4,female:female(1,["Registered nurse","Chef"])},
    {band,day:12,female:female(1,["Registered nurse"])},
    {band,day:13,counts:{Chef:3}}, {band,day:14,counts:{Chef:4}},
  ];
  const timeline=shiftTargetTimeline(data,band,10);
  assert.deepEqual(timeline.map(e=>e.day),[2,10,12,13]);
  assert.deepEqual(timeline[2].lines,[{label:"Minimum female staff",before:"1 (Chef, Registered Nurse)",value:"1 (Registered Nurse)"}]);
  assert.deepEqual(timeline[3].lines,[{value:"Shift retires"}]);
  assert.deepEqual(shiftTargetTimeline(data,band,15).at(-1),{day:15,lines:[{value:"Shift retired"}]});
});

test("name timeline uses the original label, effective dates and latest correction before retirement", () => {
  const ledger={shiftTypes:{Early:{name:"Morning",retiredFrom:33}},shiftNameChanges:{Early:[
    {day:31,name:"Breakfast"}, {day:-36,name:"Dawn"}, {day:8,name:"AM"},
    {day:31,name:"Daybreak"}, {day:32,name:"Daybreak"}, {day:34,name:"Too late"},
  ], Late:[{day:25,name:"Evening"}]}};
  const timeline=shiftNameTimeline(ledger,"Early",12);
  assert.deepEqual(timeline,[
    {day:-36,lines:[{before:"Morning",value:"Dawn"}]},
    {day:8,lines:[{before:"Dawn",value:"AM"}]},
    {day:12,lines:[{value:"AM"}]},
    {day:31,lines:[{before:"AM",value:"Daybreak"}]},
    {day:33,lines:[{value:"Shift retires"}]},
  ]);
});

test("time timelines follow booking defaults, including overnight finishes and same-day corrections", () => {
  const data=demoRota(), relief="shift-relief";
  data.ledger.shiftTypes={[relief]:{name:"Relief",parts:[[600,840]],retiredFrom:40}};
  data.ledger.shiftTimes=[
    {day:30,times:{Night:[1320,0]}},
    {day:-36,times:{[relief]:[720,900]}},
    {day:4,times:{Night:[1260,450],[relief]:[780,0]}},
    {day:4,times:{Night:[1290,420],[relief]:[780,0]}},
    {day:13,times:{Night:[1290,420]}},
    {day:44,times:{Night:[1320,0],[relief]:[720,870]}},
  ];
  const timelines=shiftTimeTimelines(data,["Early","Night",relief],10);
  assert.deepEqual(timelines.get("Early"),[{day:10,lines:[{value:"07:30–14:30"}]}]);
  assert.deepEqual(timelines.get("Night"),[
    {day:4,lines:[{before:"20:30–08:00 · Next day",value:"21:30–07:00 · Next day"}]},
    {day:10,lines:[{value:"21:30–07:00 · Next day"}]},
    {day:30,lines:[{before:"21:30–07:00 · Next day",value:"22:00–00:00 · Next day"}]},
  ]);
  assert.deepEqual(timelines.get(relief),[
    {day:-36,lines:[{before:"10:00–14:00",value:"12:00–15:00"}]},
    {day:4,lines:[{before:"12:00–15:00",value:"13:00–00:00 · Next day"}]},
    {day:10,lines:[{value:"13:00–00:00 · Next day"}]},
    {day:40,lines:[{value:"Shift retires"}]},
  ]);
});

test("contract timelines use the agreed cycle and distinguish consecutive overrides, replacement and resumption", () => {
  const data=demoRota(), person=data.people[0].id;
  data.ledger.contracts[person]=2100;
  const row=(week,once,...amounts)=>({person,week,once,pattern:amounts.map(h=>h*60)});
  data.ledger.contractChanges=[
    row(-2,false,36,24), row(0,false,36,24), // continuation of the same cycle
    row(1,true,18), row(1,true,19), row(2,true,0), row(2,false,32,16,24),
    {...row(4,true,80),person:"another"}, row(6,false,32,16,24), // restarts the cycle
  ];
  const timeline=contractHoursTimeline(data,person,1);
  assert.deepEqual(timeline.map(e=>e.day),[-14,1,7,14,21,42]);
  assert.deepEqual(timeline[1].lines,[
    {value:"36 h this week · Week 1 of 2"},{value:"36 h / 24 h · Repeating pattern"},
  ]);
  assert.deepEqual(timeline[2].lines,[{value:"19 h this week only (usual 24 h)"}]);
  assert.deepEqual(timeline[3].lines,[
    {value:"0 h this week only (usual 32 h)"},
    {before:"36 h / 24 h · Repeating pattern",value:"32 h / 16 h / 24 h · Repeating pattern",compactValue:"32 h · 3-week pattern"},
  ]);
  assert.deepEqual(timeline[4].lines,[{value:"16 h · Usual hours resume"}]);
  assert.equal(timeline[5].lines[0].before,"16 h / 24 h / 32 h · Repeating pattern");
  const duringOverride=contractHoursTimeline(data,person,18).find(e=>e.day===18);
  assert.equal(duringOverride.lines[0].value,"0 h this week only (usual 32 h)");
  data.ledger.contractChanges=[];
  assert.deepEqual(contractHoursTimeline(data,person,5),[{day:5,lines:[{value:"35 h each week"}]}]);
});

test("role and weekend timelines use effective values, including the starting role and a zero-hour credit", () => {
  const data=demoRota(), person=data.people[0];
  data.ledger.roleDates={[person.id]:[{day:-100000000,role:"Support worker"},{day:12,role:"Chef"},
    {day:12,role:"Senior support"},{day:14,role:"Senior support"}]};
  assert.deepEqual(staffRoleTimeline(data,person,5),[
    {day:5,lines:[{value:"Support Worker"}]},
    {day:12,lines:[{before:"Support Worker",value:"Senior Support Worker"}]},
  ]);
  data.ledger.fridayLong=[{day:11,minutes:330},{day:4,minutes:360},{day:11,minutes:0},{day:18,minutes:0}];
  assert.deepEqual(weekendHoursTimeline(data,5),[
    {day:4,lines:[{before:"7 h",value:"6 h"}]},{day:5,lines:[{value:"6 h"}]},
    {day:11,lines:[{before:"6 h",value:"0 h"}]},
  ]);
});
