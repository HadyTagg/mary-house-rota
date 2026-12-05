import test from "node:test";
import assert from "node:assert/strict";
import {demoRota} from "../seed.mjs";
import {shiftNameTimeline,shiftTargetTimeline} from "../public/settings-timeline.js";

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
