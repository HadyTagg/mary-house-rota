import test from "node:test";
import assert from "node:assert/strict";
import {demoRota} from "../seed.mjs";
import {activeShiftKinds, applyDecision, saveMetadata, shiftKinds, shiftName, shiftTemplates, staffing, shiftStaffingOverview, targetBands, targetFor, femaleTargetFor, templates, upgradeLedger, validate, weekendCredit} from "../public/core.js";
import {hasUnpublishedChanges, publishedWeek} from "../public/published-planner.js";
import {agreementConflicts} from "../public/workforce.js";

function fixture() {
  const data = demoRota();
  const save = (type,fields) => applyDecision(data,{type,...fields,rev:data.ledger.rev},"manager","2026-12-03T12:00:00Z");
  return {data,save};
}

test("Custom and Split are reserved shift types with individually booked hours", () => {
  const {data,save} = fixture();
  save("agencyProfile",{action:"save",name:"Example agency"});
  for (const [kind,parts] of [["Custom",[[600,720]]],["Split",[[480,600],[900,960]]]]) {
    const before = structuredClone(data.ledger);
    assert.throws(()=>save("shiftType",{id:kind,name:"Renamed",day:7}),/fixed shift type/);
    assert.throws(()=>save("deleteShiftType",{id:kind}),/fixed shift type/);
    assert.throws(()=>save("shiftType",{name:kind.toUpperCase(),times:[540,720]}),/already in use/);
    assert.throws(()=>save("shiftType",{id:"Early",name:kind.toLowerCase(),day:7}),/already in use/);
    assert.deepEqual(data.ledger,before);
    const shift = {id:kind,person:"MH001",day:7,kind,parts,credit:kind==="Split" ? 180 : 120,status:"Confirmed"};
    validate(data,shift);
    save("agencyBooking",{agency:"Example agency",role:"Registered nurse",day:7,kind,parts,status:"Confirmed"});
    assert.deepEqual(data.ledger.agencyBookings.at(-1).parts,parts);
  }
  const times = Object.fromEntries(Object.keys(templates).map(k=>[k,templates[k].slice(0,2)]));
  save("shiftTimes",{day:7,times:{...times,Custom:[60,120],Split:[180,240]}});
  for (const kind of ["Custom","Split"]) assert.deepEqual(shiftTemplates(data,7)[kind],templates[kind]);
});

test("upgrading restores previously deleted fixed types and keeps historical and published names", () => {
  const {data,save} = fixture();
  const ledger = data.ledger;
  ledger.shiftTypes = {Custom:{name:"Relief",archived:true},Split:{archived:true},Late:{archived:true}};
  ledger.shiftNameChanges = {Split:[{day:4,name:"Two visits"},{day:12,name:"Two calls"}]};
  data.shifts.push({id:"relief",person:"MH001",day:8,kind:"Custom",parts:[[600,720]],credit:120,status:"Confirmed",rev:1});
  save("publish",{week:1,reason:"Original issue"});
  const issued = publishedWeek(data,1);
  const rev = ledger.rev;
  assert.ok(upgradeLedger(ledger,data.shifts,7));
  assert.equal(ledger.rev,rev+1);
  const active = activeShiftKinds(ledger,7);
  assert.ok(active.includes("Custom") && active.includes("Split") && !active.includes("Late"));
  assert.equal(shiftName(ledger,"Custom",6),"Relief");
  assert.equal(shiftName(ledger,"Split",6),"Two visits");
  for (const kind of ["Custom","Split"]) {
    assert.equal(shiftName(ledger,kind,7),kind);
    assert.equal(shiftName(ledger,kind,12),kind);
  }
  assert.deepEqual(publishedWeek(data,1),issued);
  assert.equal(shiftName(issued,"Custom",8),"Relief");
  assert.equal(upgradeLedger(ledger,data.shifts,8),false);
  assert.equal(ledger.rev,rev+1);
});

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

test("deleting a type keeps existing staff, agency, published and payroll records while preventing new bookings", () => {
  const {data,save}=fixture();
  save("shiftType",{name:"Twilight",times:[1080,60]});
  const kind=shiftKinds(data.ledger).find(id=>id.startsWith("shift-"));
  const shift={id:"duty",day:7,person:"MH001",kind,parts:[[1080,60]],credit:420,status:"Confirmed",rev:1};
  data.shifts.push(shift,{...shift,id:"later",day:11},{...shift,id:"keep",day:8,kind:"Early",parts:[[450,870]]});
  save("agencyProfile",{action:"save",name:"Trial agency"});
  const booking={agency:"Trial agency",role:"Registered nurse",day:7,kind,parts:shift.parts,status:"Confirmed"};
  save("agencyBooking",booking);
  save("shiftType",{id:kind,day:9,name:"Evening support"});
  save("publish",{week:1,reason:"Issue week"});
  const issued=publishedWeek(data,1), gaps=staffing(data,1);
  const rec={category:"Care worked",minutes:420};
  const premium=weekendCredit(data,data.shifts[1],rec);
  const shifts=structuredClone(data.shifts), bookings=structuredClone(data.ledger.agencyBookings);
  save("deleteShiftType",{id:kind});
  assert.deepEqual(data.shifts,shifts);
  assert.deepEqual(data.ledger.agencyBookings,bookings);
  assert.deepEqual(publishedWeek(data,1),issued);
  assert.equal(hasUnpublishedChanges(data,1),false);
  assert.deepEqual(staffing(data,1),gaps);
  assert.deepEqual(weekendCredit(data,data.shifts[1],rec),premium);
  assert.equal(shiftName(data.ledger,kind,7),"Twilight");
  assert.equal(shiftName(data.ledger,kind,11),"Evening support");
  validate(data,shift);
  assert.throws(()=>validate(data,{...shift,id:"new",day:9}),/retired/);
  assert.throws(()=>save("agencyBooking",{...booking,day:9}),/retired/);
  save("agencyBooking",{...bookings[0],status:"Attended",intervals:[[7*1440+1080,8*1440+60]]});
  save("copyWeek",{week:1,to:2});
  assert.deepEqual(data.shifts.filter(s=>s.day>=14).map(s=>s.kind),["Early"]);
  save("shiftType",{name:"Twilight",times:[1080,60]});
  assert.ok(shiftKinds(data.ledger).some(id=>id!==kind && shiftName(data.ledger,id,7)==="Twilight"));
});

test("retiring a built-in type stops its checks from the chosen date and preserves earlier settings", () => {
  const {data,save}=fixture();
  const times=Object.fromEntries(["Early","Late","Night","Long day"].map(k=>[k,templates[k].slice(0,2)]));
  times.Early=[420,840];
  save("shiftTimes",{day:0,times});
  save("target",{day:0,band:"Early",counts:{"Registered nurse":1}});
  const before=staffing(data,0);
  save("deleteShiftType",{id:"Early",day:4});
  assert.deepEqual(staffing(data,0),before.filter(g=>g.day<4));
  assert.equal(targetBands(data.ledger,3).includes("Early"),true);
  assert.equal(targetBands(data.ledger,4).includes("Early"),false);
  assert.throws(()=>save("target",{day:4,band:"Early",counts:{"Registered nurse":1}}),/valid target/);
  save("shiftTimes",{day:7,times:{...times,Early:[430,850]}});
  assert.deepEqual(shiftTemplates(data,7).Early.slice(0,2),[420,840]);
  assert.throws(()=>save("shiftType",{id:"Early",name:"Renamed",day:5}),/existing shift type/);
  assert.throws(()=>save("deleteShiftType",{id:"unknown"}),/active shift type/);
  assert.throws(()=>save("deleteShiftType",{id:"Night",day:null}),/retirement date/);
});

test("named shift targets use the same eligible staff, agency and training intervals in checks and overview", () => {
  const {data,save}=fixture();
  const role="Registered nurse";
  save("shiftType",{name:"Twilight",times:[1080,60]});
  const [kind]=Object.keys(data.ledger.shiftTypes);
  save("target",{day:7,band:kind,counts:{[role]:2},female:{minimum:1,roles:[role]}});
  save("overviewRoles",{rolesByBand:{[kind]:[role]}});
  data.shifts.push({id:"twilight",person:"MH001",day:7,kind,parts:[[1080,60]],credit:420,status:"Confirmed"},
    {id:"late",person:data.people.find(p=>p.id!=="MH001" && p.role===role).id,day:7,kind:"Late",parts:[[1080,1260]],credit:180,status:"Confirmed"});
  data.sessions.push({id:"course",day:7,mode:"timed",start:1140,end:1200,credit:60,people:["MH001"]});
  save("agencyProfile",{action:"save",name:"Trial agency"});
  save("agencyBooking",{day:7,kind,agency:"Trial agency",role,parts:[[1080,60]],status:"Confirmed",female:true});
  const spans=shiftStaffingOverview(data,1)[kind][0].get(role);
  assert.deepEqual(spans.map(s=>[s.start-7*1440,s.end-7*1440,s.have,s.need]),
    [[1080,1140,3,2],[1140,1200,2,2],[1200,1260,3,2],[1260,1500,2,2]]);
  assert.deepEqual(staffing(data,1).filter(g=>g.band===kind && g.day===7 && g.shiftDay==null)
    .map(g=>[g.start,g.end,g.have,g.need]),[]);
  save("publish",{week:1,reason:"Review shortages"});
  const issue=structuredClone(data.ledger.publications.at(-1));
  assert.ok(issue.gaps.filter(g=>g.band===kind).every(g=>g.bandLabel==="Twilight"));
  const targets=structuredClone(data.ledger.targets);
  save("deleteShiftType",{id:kind,day:8});
  assert.equal(shiftStaffingOverview(data,1)[kind][0].get(role).at(-1).end,8*1440);
  assert.ok(staffing(data,1).filter(g=>g.band===kind).every(g=>g.day<8));
  assert.equal(targetFor(data,7,kind,role),2);
  assert.equal(targetFor(data,8,kind,role),0);
  assert.equal(femaleTargetFor(data,8,kind).minimum,0);
  assert.deepEqual(data.ledger.targets,targets);
  assert.deepEqual(data.ledger.publications.at(-1),issue);
  assert.equal(data.ledger.agencyBookings[0].kind,kind);
  assert.equal(data.shifts[0].kind,kind);
  assert.throws(()=>validate(data,{...data.shifts[0],day:8}),/retired/);
  assert.throws(()=>save("agencyBooking",{...data.ledger.agencyBookings[0],day:8}),/retired/);
});

test("alphabetical shift choices follow dated names and keep locked types together", () => {
  const {data,save}=fixture();
  save("shiftType",{name:"Afternoon",times:[780,960]});
  const [kind]=Object.keys(data.ledger.shiftTypes);
  save("shiftType",{id:kind,name:"Twilight",day:7});
  assert.deepEqual(activeShiftKinds(data.ledger,6),[kind,"Early","Late","Long day","Night","Custom","Split"]);
  assert.deepEqual(activeShiftKinds(data.ledger,7),["Early","Late","Long day","Night",kind,"Custom","Split"]);
  assert.deepEqual(targetBands(data.ledger,7),["Early","Late","Long day","Night",kind,"Daily"]);
});

test("a Late nurse alone can meet a new overlapping target only during their available hours", () => {
  const {data,save}=fixture(), role="Registered nurse";
  save("shiftType",{name:"Twilight",times:[990,1110]});
  const [kind]=Object.keys(data.ledger.shiftTypes);
  for (const band of ["Late",kind]) save("target",{day:7,band,counts:{[role]:1}});
  data.shifts.push({id:"late",person:"MH001",day:7,kind:"Late",parts:[[840,1260]],credit:420,status:"Confirmed"});
  data.ledger.actuals.push({id:"late",person:"MH001",day:7,category:"Care worked",minutes:240,intervals:[[7*1440+1020,7*1440+1260]]});
  const spans=shiftStaffingOverview(data,1)[kind][0].get(role);
  assert.deepEqual(spans.map(s=>[s.start%1440,s.end%1440,s.have,s.need]),[[990,1020,0,1],[1020,1110,1,1]]);
  assert.deepEqual(staffing(data,1).filter(g=>g.day===7 && g.band===kind).map(g=>[g.start,g.end]),[[990,1020]]);
});

test("copy week checks each destination date and undated archives preserve prior targets on upgrade", () => {
  const {data,save}=fixture();
  for (const day of [7,8]) data.shifts.push({id:"s"+day,person:"MH001",day,kind:"Early",parts:[[450,870]],credit:420,status:"Confirmed",rev:1});
  save("deleteShiftType",{id:"Early",day:15});
  save("copyWeek",{week:1,to:2});
  assert.deepEqual(data.shifts.map(s=>s.day),[7,8,14]);
  data.ledger.shiftTypes.Night={archived:true};
  data.ledger.targets=[{day:0,band:"Night",counts:{Chef:1}}];
  assert.equal(upgradeLedger(data.ledger,data.shifts,4),true);
  assert.equal(targetFor(data,3,"Night","Chef"),1);
  assert.equal(targetFor(data,4,"Night","Chef"),0);
  assert.equal(upgradeLedger(data.ledger,data.shifts,5),false);
});
