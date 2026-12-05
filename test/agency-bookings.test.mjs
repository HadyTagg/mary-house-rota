import assert from "node:assert/strict";
import test from "node:test";
import {demoRota} from "../seed.mjs";
import {agencyRequestsForGap,applyDecision,payReport,shiftStaffingOverview,staffing} from "../public/core.js";
import {hasUnpublishedChanges,publishedWeek} from "../public/published-planner.js";

function fixture() {
  const data=demoRota(), role="Registered nurse";
  const decide=(type,fields)=>applyDecision(data,{...fields,type,rev:data.ledger.rev},"manager","2026-12-01T09:00:00Z");
  const book=fields=>{
    decide("agencyBooking",{agency:"Trial agency",role,day:7,kind:"Late",parts:[[840,1260]],status:"Requested",...fields});
    return data.ledger.agencyBookings.find(b=>b.id===fields.id) ?? data.ledger.agencyBookings.at(-1);
  };
  return {data,role,decide,book};
}
test("An agency request, partial confirmation and actual attendance update the same gap, publication and payroll",()=>{
  const {data,role,decide,book}=fixture();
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
  const named=book({...confirmed,name:"Casey Field",female:true});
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
  const {data,role,decide,book}=fixture();
  decide("target",{day:7,band:"Daily",counts:{[role]:2}});
  const early=book({kind:"Early",parts:[[450,720]],status:"Confirmed",name:"Casey Field"});
  const later=book({kind:"Split",parts:[[750,780],[840,960]],status:"Confirmed",name:"casey field"});
  assert.equal(later.workerId,early.workerId);
  assert.equal(staffing(data,1).find(g=>g.day===7 && g.band==="Daily").have,1);
  assert.throws(()=>book({name:early.name,workerId:early.workerId,agency:"Another agency",role:"Chef",status:"Confirmed"}),/already covering/);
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
