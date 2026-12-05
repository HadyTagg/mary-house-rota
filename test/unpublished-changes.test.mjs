import test from "node:test";
import assert from "node:assert/strict";
import {demoRota, originalDirectory} from "../seed.mjs";
import {applyDecision} from "../public/core.js";
import {hasUnpublishedChanges,publishedWeek} from "../public/published-planner.js";

function decide(data,type,fields) {
  applyDecision(data,{type,rev:data.ledger.rev,...fields},"manager","2026-12-03T10:00:00Z");
}
const publish=(data,week)=>decide(data,"publish",{week,reason:"Issue week"});

test("an overnight shift, its note, and its removal flag only its card's week",()=>{
  const d=demoRota();
  const status=()=>[0,1].map(week=>hasUnpublishedChanges(d,week));
  assert.deepEqual(status(),[false,false]);
  d.shifts.push({id:"night",person:"MH001",day:6,kind:"Night",parts:[[1260,450]],credit:630,status:"Confirmed",rev:1});
  assert.deepEqual(status(),[true,false]);
  publish(d,0);
  publish(d,1);
  assert.deepEqual(status(),[false,false]);

  decide(d,"shiftNote",{id:"night",shiftNote:"Check handover"});
  assert.deepEqual(status(),[true,false]);
  decide(d,"shiftNote",{id:"night",shiftNote:""});
  assert.deepEqual(status(),[false,false]);

  d.shifts.pop();
  assert.deepEqual(status(),[true,false]);
  publish(d,0);
  assert.deepEqual(status(),[false,false]);
});

test("training release can change two issued weeks, and each clears independently",()=>{
  const d=demoRota();
  d.shifts.push({id:"night",person:"MH001",day:6,kind:"Night",parts:[[1260,450]],credit:630,status:"Confirmed",rev:1});
  publish(d,0);
  publish(d,1);
  d.sessions.push({id:"early-training",day:7,title:"Handover",start:360,end:420,credit:60,people:["MH001"]});
  assert.equal(hasUnpublishedChanges(d,0),true);
  assert.equal(hasUnpublishedChanges(d,1),true);
  publish(d,1);
  assert.equal(hasUnpublishedChanges(d,0),true);
  assert.equal(hasUnpublishedChanges(d,1),false);
});

test("staff names, role order and visible leave count, while payroll and private edits stay quiet",()=>{
  const d=demoRota();
  const person=d.people[0];
  decide(d,"booking",{person:person.id,week:0,weekMinutes:2100,category:"Compassionate leave",absenceReason:"Private"});
  assert.equal(hasUnpublishedChanges(d,0),true);
  publish(d,0);
  d.ledger.bookings[0].absenceReason="Updated privately";
  d.ledger.contracts[person.id]=1800;
  d.people.reverse();
  assert.equal(hasUnpublishedChanges(d,0),false);
  const oldName=person.name;
  person.name="Updated surname";
  assert.equal(hasUnpublishedChanges(d,0),true);
  person.name=oldName;
  assert.equal(hasUnpublishedChanges(d,0),false);
  d.ledger.plannerRoleOrder=[person.role];
  assert.equal(hasUnpublishedChanges(d,0),true);
});

test("historical issues use their original directory when checking for changes",()=>{
  const d=demoRota();
  d.people=originalDirectory().filter(p=>["Registered nurse","Senior support","Support worker"].includes(p.role));
  d.ledger.publications.push({week:0,version:1,shifts:[]});
  assert.equal(hasUnpublishedChanges(d,0),false);
  d.people[0].name="Amended name";
  assert.equal(hasUnpublishedChanges(d,0),true);
});

test("a role icon changes on the staff planner only when the week is reissued",()=>{
  const d=demoRota();
  publish(d,0);
  const issuedIcon=()=>publishedWeek(d,0).groups.find(g=>g.role==="Registered Nurse").icon;
  // Older issued weeks did not store an icon.
  for (const role of d.ledger.publications[0].roleLabels) delete role.icon;
  assert.equal(issuedIcon(),"stethoscope");
  assert.equal(hasUnpublishedChanges(d,0),false);
  decide(d,"role",{id:"Registered nurse",name:"Registered nurse",icon:"pill"});
  assert.equal(issuedIcon(),"stethoscope");
  assert.equal(hasUnpublishedChanges(d,0),true);
  publish(d,0);
  assert.equal(issuedIcon(),"pill");
  assert.equal(hasUnpublishedChanges(d,0),false);
});
