import assert from "node:assert/strict";
import test from "node:test";
import {demoRota} from "../seed.mjs";
import {agencyRequestsForGap,applyDecision,payReport,shiftStaffingOverview,staffing} from "../public/core.js";
import {hasUnpublishedChanges,publishedWeek} from "../public/published-planner.js";

function fixture({withAgency=true}={}) {
  const data=demoRota(), role="Registered nurse";
  const decide=(type,fields)=>applyDecision(data,{...fields,type,rev:data.ledger.rev},"manager","2026-12-01T09:00:00Z");
  if (withAgency) decide("agencyProfile",{action:"save",name:"Trial agency"});
  const book=fields=>{
    decide("agencyBooking",{agency:"Trial agency",role,day:7,kind:"Late",parts:[[840,1260]],status:"Requested",...fields});
    return data.ledger.agencyBookings.find(b=>b.id===fields.id) ?? data.ledger.agencyBookings.at(-1);
  };
  const addWorker=(name,agencyId=data.ledger.agencyDirectory.agencies[0].id)=>{
    decide("agencyWorkerProfile",{action:"save",name,agencyId});
    return data.ledger.agencyDirectory.workers.at(-1).id;
  };
  return {data,role,decide,book,addWorker};
}
test("An agency request, partial confirmation and actual attendance update the same gap, publication and payroll",()=>{
  const {data,role,decide,book,addWorker}=fixture();
  const original=payReport(data,4);
  decide("target",{day:7,band:"Late",counts:{[role]:1},female:{minimum:1,roles:[role]}});
  const gaps=()=>staffing(data,1).filter(g=>g.day===7 && g.band==="Late");
  const initial=book({parts:[[960,1260]]});
  assert.deepEqual(gaps().map(g=>g.have),[0,0]);
  assert.equal(agencyRequestsForGap(data,gaps().find(g=>g.role===role))[0].id,initial.id);
  assert.equal(hasUnpublishedChanges(data,1),false);
  const confirmed=book({...initial,status:"Confirmed"});
  assert.deepEqual(gaps().filter(g=>g.role===role).map(g=>[g.start,g.end]),[[840,960]]);
  assert.deepEqual(gaps().filter(g=>g.check==="female").map(g=>[g.start,g.end]),[[840,1260]]);
  decide("publish",{week:1,reason:"Partial cover"});
  const snapshot=publishedWeek(data,1);
  assert.match(JSON.stringify(snapshot),/Agency · Name pending/);
  assert.doesNotMatch(JSON.stringify(snapshot),/Trial agency/);
  const named=book({...confirmed,workerId:addWorker("Casey Field"),female:true});
  assert.equal(data.ledger.agencyBookings.length,1);
  assert.deepEqual(publishedWeek(data,1),snapshot);
  assert.equal(hasUnpublishedChanges(data,1),true);
  const attended=book({...named,status:"Attended",intervals:[[7*1440+990,7*1440+1170]]});
  assert.deepEqual(gaps().filter(g=>g.role===role).map(g=>[g.start,g.end]),[[840,990],[1170,1260]]);
  assert.deepEqual(shiftStaffingOverview(data,1).Late[0].get(role).map(s=>s.have),[0,1,0]);
  assert.deepEqual(payReport(data,4),original);
  decide("close",{start:0,weeks:4});
  assert.deepEqual(data.ledger.closed.agencyBookings,[attended]);
  assert.throws(()=>book({...attended,status:"No-show"}),/locked/);
});
test("Returning workers count once on Daily cover and cannot be double booked across roles or providers",()=>{
  const {data,role,decide,book,addWorker}=fixture();
  decide("target",{day:7,band:"Daily",counts:{[role]:2}});
  const workerId=addWorker("Casey Field");
  const early=book({workerId,kind:"Early",parts:[[450,720]],status:"Confirmed",name:"Casey Field"});
  const later=book({workerId,kind:"Split",parts:[[750,780],[840,960]],status:"Confirmed",name:"casey field"});
  assert.equal(later.workerId,early.workerId);
  assert.equal(staffing(data,1).find(g=>g.day===7 && g.band==="Daily").have,1);
  decide("agencyProfile",{action:"save",name:"Another agency"});
  const throughOtherAgency={workerId,agency:"Another agency",role:"Chef",status:"Confirmed"};
  assert.throws(()=>book(throughOtherAgency),/from this agency/);
  decide("agencyWorkerProfile",{action:"save",id:workerId,name:early.name,agencyId:data.ledger.agencyDirectory.agencies[1].id});
  assert.throws(()=>book(throughOtherAgency),/already covering/);
  assert.throws(()=>book({...later,parts:[[800,900],[850,960]]}),/second interval/);
  book({...early,status:"Cancelled"});
  book({...later,status:"No-show"});
  assert.equal(staffing(data,1).find(g=>g.day===7 && g.band==="Daily").have,0);
});
test("Sunday night confirmations count on Monday and an after-midnight departure restores only the lost cover",()=>{
  const {data,role,book,decide}=fixture();
  decide("target",{band:"Night",day:14,counts:{[role]:1}});
  const night=book({day:13,kind:"Night",parts:[[1230,480]],status:"Confirmed"});
  const carry=()=>staffing(data,2).filter(g=>g.day===14 && g.shiftDay===13 && g.role===role);
  assert.deepEqual(carry(),[]);
  book({...night,status:"Attended",intervals:[[13*1440+1230,14*1440+300]]});
  assert.deepEqual(carry().map(g=>[g.start,g.end]),[[300,480]]);
});
test("Every shift type can fill a configured role, including a role with no permanent staff",()=>{
  const {data,book,decide}=fixture();
  decide("role",{name:"Visiting specialist"});
  const role=data.ledger.roleList.find(r=>r.name==="Visiting Specialist").id;
  const examples=[
    ["Early",[[450,870]]],["Late",[[840,1260]]],["Long day",[[450,1260]]],
    ["Night",[[1230,480]]],["Custom",[[965,1103]]],["Split",[[480,660],[900,1080]]],
  ];
  for (const [i,[kind,parts]] of examples.entries()) book({day:7+i,kind,parts,role,status:"Confirmed"});
  decide("publish",{week:1});
  const group=publishedWeek(data,1).groups.find(g=>g.role==="Visiting Specialist");
  assert.deepEqual(group.staff.flatMap(p=>p.days.flat().map(d=>d.kind)),examples.map(([kind])=>kind));
  assert.equal(group.staff.length,6);
  decide("role",{id:role,name:"Visiting specialist",archived:true});
  assert.throws(()=>book({role}),/available role/);
  book({...data.ledger.agencyBookings[0],status:"Cancelled"});
});

test("Deleting an agency booking removes only that booking and its cover, keeping the issued week until republication",()=>{
  const {data,role,decide,book,addWorker}=fixture();
  decide("target",{day:7,band:"Late",counts:{[role]:1}});
  const workerId=addWorker("Casey Field");
  const keep=book({day:8,status:"Confirmed",workerId});
  for (const status of ["Requested","Confirmed","Attended","No-show","Cancelled"]) {
    const booking=book({workerId,status,intervals:[[7*1440+900,7*1440+1170]]});
    const fields={id:booking.id};
    decide("publish",{week:1,reason:"Review cover"});
    const issued=publishedWeek(data,1);
    assert.throws(()=>applyDecision(data,{type:"deleteAgencyBooking",...fields,rev:data.ledger.rev-1},"manager","2026-12-01T09:00:00Z"),{code:"STALE"});
    decide("deleteAgencyBooking",fields);
    assert.deepEqual(data.ledger.agencyBookings,[keep]);
    assert.deepEqual(publishedWeek(data,1),issued);
    assert.equal(hasUnpublishedChanges(data,1),["Attended","Confirmed"].includes(status));
    assert.deepEqual(staffing(data,1).filter(g=>g.day===7 && g.role===role && g.band==="Late").map(g=>[g.start,g.end,g.have]),[[840,1260,0]]);
    assert.throws(()=>decide("deleteAgencyBooking",fields),/no longer exists/);
  }
});
test("An agency booking that crosses into signed payroll is protected from deletion",()=>{
  const {data,book,decide}=fixture();
  const night=book({day:6,kind:"Night",parts:[[1230,480]],status:"Confirmed"});
  decide("payrollWindow",{start:1,length:4});
  decide("close",{start:1,weeks:5});
  const before=structuredClone(data.ledger);
  assert.throws(()=>decide("deleteAgencyBooking",{id:night.id}),/locked/);
  assert.deepEqual(data.ledger,before);
});

test("Managed workers transfer without changing bookings, issued rotas, or signed hours",()=>{
  const {data,decide,book}=fixture({withAgency:false});
  const profile=(type,fields)=>decide(type,{action:"save",...fields});
  const dir=()=>data.ledger.agencyDirectory;
  profile("agencyProfile",{name:"Acorn",email:"cover@example.org",phone:"+44 1234",notes:"Manager contact"});
  profile("agencyProfile",{name:"Beech"});
  const [a,b]=dir().agencies;
  profile("agencyWorkerProfile",{name:"Alex Fox",agencyId:a.id});
  const worker=dir().workers[0];
  const first=book({agency:a.name,agencyId:a.id,name:worker.name,workerId:worker.id,status:"Attended",intervals:[[7*1440+840,7*1440+1260]]});
  decide("publish",{week:1});
  const issued=publishedWeek(data,1);
  decide("close",{start:0,weeks:4});
  profile("agencyWorkerProfile",{id:worker.id,name:"Alex Reed",agencyId:b.id,notes:"Private worker note"});
  profile("agencyProfile",{id:a.id,name:"Acorn Care"});
  assert.deepEqual(data.ledger.closed.agencyBookings,[first]);
  assert.deepEqual(publishedWeek(data,1),issued);
  assert.equal(hasUnpublishedChanges(data,1),false);
  assert.doesNotMatch(JSON.stringify(issued),/example.org|Private worker note|Manager contact/);
  const next=book({agencyId:b.id,agency:b.name,workerId:worker.id,name:"Alex Reed",day:35,status:"Confirmed"});
  assert.equal(next.workerId,first.workerId);
  decide("agencyWorkerProfile",{id:worker.id,action:"archive"});
  assert.throws(()=>book({agencyId:b.id,agency:b.name,workerId:worker.id,name:"Alex Reed",day:36}),/active worker/);
  assert.throws(()=>book({agencyId:b.id,agency:b.name,name:"Alex Reed",day:36}),/active worker/);
  decide("agencyWorkerProfile",{id:worker.id,action:"restore"});
  decide("agencyProfile",{id:b.id,action:"archive"});
  assert.throws(()=>book({agencyId:b.id,agency:b.name,day:36}),/archived/);
  decide("agencyProfile",{id:b.id,action:"restore"});
  decide("agencyProfile",{id:b.id,action:"delete"});
  assert.equal(dir().workers.length,0);
  assert.equal(dir().agencies.length,1);
  book({...next,status:"No-show"});
  assert.equal(dir().workers.length,0);
  assert.equal(dir().agencies.length,1);
  assert.deepEqual(data.ledger.closed.agencyBookings,[first]);
});

test("Legacy directory survives booking deletion and does not recreate deleted profiles",()=>{
  const {data,book,decide,addWorker}=fixture();
  const saved=book({workerId:addWorker("Taylor Dunn")});
  delete saved.agencyId;
  delete data.ledger.agencyDirectory;
  decide("deleteAgencyBooking",{id:saved.id});
  const dir=()=>data.ledger.agencyDirectory;
  assert.equal(dir().agencies[0].name,"Trial agency");
  assert.equal(dir().workers[0].id,saved.workerId);
  const restored=book({name:saved.name,workerId:saved.workerId});
  decide("agencyWorkerProfile",{id:saved.workerId,action:"delete"});
  assert.equal(dir().workers.length,0);
  book({...restored,status:"Confirmed"});
  assert.equal(dir().workers.length,0);
  assert.throws(()=>book({name:saved.name,workerId:saved.workerId,day:8}),/active worker/);
  assert.throws(()=>decide("agencyProfile",{action:"save",name:" trial AGENCY "}),/already exists/);
  assert.throws(()=>decide("agencyProfile",{action:"save",name:"New agency",email:"wrong"}),/email/);
});

test("Only directory agencies can be booked, and old bookings retain the agency recorded at the time",()=>{
  const {data,decide,book}=fixture({withAgency:false});
  const untouched=structuredClone(data.ledger);
  assert.throws(()=>book({agency:"Unlisted agency",name:"Robin Dane"}),/Staff → Agencies/);
  assert.deepEqual(data.ledger,untouched);
  decide("agencyProfile",{action:"save",name:"Meadow"});
  const [provider]=data.ledger.agencyDirectory.agencies;
  const booking=book({agency:"meadow"});
  assert.equal(booking.agency,"Meadow");
  assert.equal(booking.agencyId,provider.id);
  assert.throws(()=>book({agency:"Meadow",agencyId:"missing"}),/existing agency/);
  decide("agencyProfile",{id:provider.id,action:"save",name:"Meadow Care"});
  assert.throws(()=>book({agency:"Meadow"}),/existing agency/);
  decide("agencyProfile",{id:provider.id,action:"archive"});
  assert.throws(()=>book({agency:"Meadow Care",agencyId:provider.id}),/archived/);
  assert.equal(book({...booking,status:"Confirmed"}).agency,"Meadow");
  decide("agencyProfile",{id:provider.id,action:"delete"});
  decide("agencyProfile",{action:"save",name:"Meadow"});
  assert.equal(book({...booking,status:"No-show"}).agencyId,provider.id);
  assert.notEqual(book({agency:"Meadow"}).agencyId,provider.id);
  assert.equal(data.ledger.agencyDirectory.agencies.length,1);
});

test("Worker selection is scoped to the agency, supports namesakes, and never creates directory entries",()=>{
  const {data,book,decide,addWorker}=fixture();
  const first=addWorker("Alex Morgan"), second=addWorker("Alex Morgan");
  decide("agencyProfile",{action:"save",name:"Other agency"});
  const other=addWorker("Alex Morgan",data.ledger.agencyDirectory.agencies[1].id);
  const before=structuredClone(data.ledger);
  for (const fields of [{name:"New name"},{name:"Alex Morgan"},{workerId:other},{workerId:"missing"},
    {name:"Alex Morgan",newWorker:true},{workerId:first,name:"Someone else"}])
    assert.throws(()=>book(fields),/worker/i);
  assert.deepEqual(data.ledger,before);
  const original=book({workerId:second});
  assert.equal(original.workerId,second);
  assert.equal(original.name,"Alex Morgan");
  const pending=book({id:original.id,agency:"Other agency"});
  assert.equal(pending.name,"");
  assert.equal(pending.workerId,undefined);
  assert.equal(data.ledger.agencyBookings.length,1);
  const named=book({...pending,workerId:other});
  assert.equal(named.name,"Alex Morgan");
  assert.equal(named.workerId,other);
  assert.deepEqual(data.ledger.agencyDirectory,before.agencyDirectory);
});

test("A historical worker recorded by name alone can be retained or cleared on their booking",()=>{
  const {data,book}=fixture();
  const original=book({});
  original.name="Historic worker";
  assert.equal(book({...original,status:"Confirmed"}).name,original.name);
  assert.throws(()=>book({name:original.name}),/from this agency/);
  assert.equal(book({id:original.id}).name,"");
  assert.deepEqual(data.ledger.agencyDirectory.workers,[]);
});
