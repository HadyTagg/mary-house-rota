import test from "node:test";
import assert from "node:assert/strict";
import {demoRota} from "../seed.mjs";
import {applyDecision, saveMetadata, shiftKinds, shiftName, shiftTemplates, staffing, templates, validate, weekendCredit} from "../public/core.js";
import {hasUnpublishedChanges, publishedWeek} from "../public/published-planner.js";
import {agreementConflicts} from "../public/workforce.js";

function fixture() {
  const data = demoRota();
  const save = (type,fields) => applyDecision(data,{type,...fields,rev:data.ledger.rev},"manager","2026-12-03T12:00:00Z");
  return {data,save};
}

test("renaming a staffed band preserves its target, approved restriction and issued week", () => {
  const {data,save} = fixture();
  const shift = {id:"early",person:"MH001",day:7,kind:"Early",parts:[[450,870]],credit:420,status:"Confirmed",rev:1};
  save("target",{day:7,band:"Early",counts:{"Registered nurse":1}});
  save("agreement",{person:shift.person,from:7,to:13,firm:true,days:[0,1,2,3,4,5,6],kinds:["Late"],
    start:null,end:null,limit:null,maxShifts:null,notes:""});
  const input = {...shift,agreementOverride:{rev:data.ledger.rev,reason:"Agreed with member of staff"}};
  validate(data,shift,input);
  saveMetadata(data,shift,null,input,"manager");
  data.shifts.push(shift);
  save("publish",{week:1,reason:"Issue week"});
  const issued=publishedWeek(data,1), gaps=staffing(data,1);
  save("shiftType",{id:"Early",name:"Morning duty"});
  assert.deepEqual(staffing(data,1),gaps);
  assert.deepEqual(publishedWeek(data,1),issued);
  assert.equal(hasUnpublishedChanges(data,1),true);
  const [warning]=agreementConflicts(data,shift);
  assert.equal(warning.overridden,true);
  assert.match(warning.text,/Morning duty shifts/);
  save("publish",{week:1,reason:"New name"});
  assert.equal(publishedWeek(data,1).shiftLabels.Early,"Morning duty");
  assert.equal(hasUnpublishedChanges(data,1),false);
});

test("a named duty retains booked times and follows Custom cover and weekend rules for staff and agency", () => {
  const {data,save} = fixture();
  save("shiftType",{name:"Twilight",times:[780,60]});
  const kind=shiftKinds(data.ledger).find(id=>id.startsWith("shift-"));
  assert.deepEqual(shiftTemplates(data,11)[kind],[780,60,720]);
  const shift={id:"twilight",day:11,person:"MH001",kind,parts:[[780,60]],credit:720,status:"Confirmed"};
  validate(data,shift);
  data.shifts.push(shift);
  save("target",{day:7,band:"Late",counts:{"Registered nurse":2}});
  save("agencyProfile",{action:"save",name:"Example agency"});
  save("agencyBooking",{agency:"Example agency",role:"Registered nurse",day:11,kind,parts:shift.parts,status:"Confirmed"});
  const equivalent=structuredClone(data);
  equivalent.shifts[0].kind=equivalent.ledger.agencyBookings[0].kind="Custom";
  assert.deepEqual(staffing(data,1),staffing(equivalent,1));
  const record={category:"Care worked",minutes:720};
  assert.equal(weekendCredit(data,shift,record).weekend,660);
  const times=Object.fromEntries(Object.entries(templates).map(([k,t])=>[k,t.slice(0,2)]));
  save("shiftTimes",{day:14,times:{...times,[kind]:[1080,120]}});
  assert.deepEqual(shiftTemplates(data,14)[kind],[1080,120,480]);
  assert.deepEqual(shiftTemplates(data,11)[kind],[780,60,720]);
  assert.deepEqual(data.ledger.agencyBookings[0].parts,[[780,60]]);
  assert.deepEqual(shift.parts,[[780,60]]);
  save("shiftType",{id:kind,name:"Evening relief"});
  save("publish",{week:1,reason:"Issue week"});
  assert.equal(publishedWeek(data,1).shiftLabels[kind],"Evening relief");
  assert.throws(()=>save("shiftType",{name:" evening RELIEF ",times:[0,1]}),/already in use/);
  assert.throws(()=>save("shiftType",{name:"Zero hours",times:[600,600]}),/start and finish/);
  assert.throws(()=>save("shiftType",{id:"unknown",name:"Something else"}),/existing shift/);
});

test("legacy agreements allowing every type carry forward, while an explicit selection stays restricted", () => {
  const {data,save} = fixture();
  const oldKinds = Object.keys(templates);
  const rule = {person:"MH001",from:0,to:6,firm:true,days:[0,1,2,3,4,5,6],kinds:oldKinds,
    start:null,end:null,limit:null,maxShifts:null,notes:""};
  save("agreement",rule);
  const agreement = data.ledger.agreements[0];
  delete agreement.allKinds;
  save("shiftType",{name:"Day relief",times:[540,900]});
  const kind = shiftKinds(data.ledger).find(id=>id.startsWith("shift-"));
  const shift = {id:"relief",day:2,person:"MH001",kind,parts:[[540,900]],credit:360,status:"Confirmed"};
  validate(data,shift);
  save("agreement",{...rule,id:agreement.id,kinds:oldKinds});
  assert.throws(()=>validate(data,shift),/Day relief shifts are outside/);
});

test("midweek names use the booked start date and are frozen for staff at publication", () => {
  const {data,save}=fixture();
  data.ledger.shiftTypes={Night:{name:"Night duty"}}; // An existing, undated rename.
  for (const day of [7,8,9]) data.shifts.push({id:"night-"+day,person:"MH001",day,kind:"Night",
    parts:[[1230,480]],credit:690,status:"Confirmed",rev:1});
  save("publish",{week:1,reason:"First issue"});
  const issued=publishedWeek(data,1);
  save("shiftType",{id:"Night",day:8,name:"Overnight"});
  save("shiftType",{id:"Night",day:10,name:"Waking night"});
  const names=(source,days)=>days.map(day=>shiftName(source,"Night",day));
  assert.deepEqual(names(data.ledger,[7,8,10]),["Night duty","Overnight","Waking night"]);
  assert.deepEqual(publishedWeek(data,1),issued);
  assert.ok(hasUnpublishedChanges(data,1));
  save("publish",{week:1,reason:"New issue"});
  assert.deepEqual(names(publishedWeek(data,1),[7,8,10]),["Night duty","Overnight","Waking night"]);
  assert.equal(hasUnpublishedChanges(data,1),false);
  save("shiftType",{id:"Night",day:14,name:"Later name"});
  assert.equal(hasUnpublishedChanges(data,1),false);
  save("shiftType",{id:"Night",day:8,name:"Overnight care"});
  assert.deepEqual(names(data.ledger,[7,8,10,14]),["Night duty","Overnight care","Waking night","Later name"]);
  assert.deepEqual(names(publishedWeek(data,1),[8,10]),["Overnight","Waking night"]);
});

test("name uniqueness is enforced over the effective range including future changes", () => {
  const {data,save}=fixture();
  const rename=(id,day,name)=>save("shiftType",{id,day,name});
  rename("Late",20,"Twilight");
  assert.throws(()=>rename("Early",10,"TWILIGHT"),/already in use/);
  rename("Early",20,"Morning");
  rename("Early",10,"Twilight");
  assert.throws(()=>rename("Early",null,"New name"),/valid effective date/);
  assert.equal(shiftName(data.ledger,"Early",9),"Early");
  assert.equal(shiftName(data.ledger,"Early",19),"Twilight");
  assert.equal(shiftName(data.ledger,"Early",20),"Morning");
  assert.equal(shiftName(data.ledger,"Late",20),"Twilight");
});
