import test from "node:test";
import assert from "node:assert/strict";
import {plannerTimeRows,plannerTrainingGroups} from "../public/core.js";

test("adjacent private absences share one public interval per date and preserve a split-duty break",()=>{
  const groups=[
    {label:"On duty",spans:[[1530,1620],[1260,1320]]},
    {label:"Unavailable",spans:[[1410,1470],[1320,1410]]},
  ];
  assert.deepEqual(plannerTimeRows(0,groups),[
    {label:"On duty",time:"21:00–22:00",minutes:60,date:"Mon 30 Nov"},
    {label:"Unavailable",time:"22:00–00:00",minutes:120},
    {label:"Unavailable",time:"00:00–00:30",minutes:30,date:"Tue 1 Dec"},
    {label:"On duty",time:"01:30–03:00",minutes:90},
  ]);
});

test("cover held without times does not become attended training; overlapping sessions use one clock interval",()=>{
  const course={day:0,people:["A"],status:"Attended",title:"Moving and handling",start:600,end:630,credit:30};
  const sessions=[course,{...course,title:"Second booking",status:"Booked",start:615},
    {...course,title:"Other colleague",people:["B"],start:540}];
  const render=manager=>plannerTimeRows(0,plannerTrainingGroups([[540,660]],sessions,"A",manager));
  const manager=render(true);
  assert.deepEqual(manager.map(r=>[r.label,r.minutes]),[
    ["Cover held for untimed training",60],["Training attended",15],["Training",15],["Cover held for untimed training",30]]);
  assert.equal(manager[2].description,"Moving and handling, Second booking");
  const staff=render(false);
  assert.deepEqual(staff.map(r=>[r.label,r.minutes]),[
    ["Cover held for untimed training",60],["Training",30],["Cover held for untimed training",30]]);
  assert.ok(staff.every(row=>!("description" in row)));
});
