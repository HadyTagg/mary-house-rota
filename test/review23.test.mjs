import test from "node:test";
import assert from "node:assert/strict";
import {demoRota} from "../seed.mjs";
import {applyDecision, validate, shiftCredit, trainingToReconcile, annualPickup, checkPickup, issueConflicts, coverRanges, payReport, roleOn} from "../public/core.js";

const person="MH001";
function decide(d,type,fields) {
  applyDecision(d,{type,rev:d.ledger.rev,...fields},"fixture.manager","2026-11-28T18:00:00Z");
}
function duty(day,start,end,p=person) {
  const parts=[[start,end]];
  return {id:crypto.randomUUID(),person:p,day,kind:"Custom",parts,credit:shiftCredit(parts),status:"Confirmed"};
}
function book(d,s) {validate(d,s);d.shifts.push(s);return s;}
function report(d,p=person) {return payReport(d,4).find(r=>r.id===p).total;}
const publish=d=>decide(d,"publish",{week:0,reason:"Fictional issue"});

test("MHR-118 separate untimed attendance fits only outside confirmed care and reservations, in either order",()=>{
  for(const shiftFirst of [true,false]) {
    const d=demoRota(),s=duty(0,480,0);
    if (shiftFirst) book(d,s);
    decide(d,"session",{mode:"direct",title:"Independent course",day:0,credit:540,context:"separate",people:[person]});
    const session=d.sessions[0].id;
    decide(d,"attendance",{person,session,attendanceMode:"full"});
    if (!shiftFirst) book(d,s);
    assert.match(trainingToReconcile(d,0,4)[0].reason,/540 minutes attended, 480 minutes available/);
    assert.throws(()=>decide(d,"close",{start:0,weeks:4}),/outside confirmed care/);
    decide(d,"attendance",{person,session,attendanceMode:"partial",attendStart:0,attendEnd:480});
    decide(d,"close",{start:0,weeks:4});
    const original=structuredClone(d.ledger.closed),row=original.report[0].total;
    assert.deepEqual([row["Care worked"],row["Training paid"]],[960,480]);
    decide(d,"unlock",{weeks:4,version:1,reason:"Fictional review"});
    decide(d,"attendance",{person,session,attendanceMode:"absent",paid:540,reason:"Approved independent payment"});
    decide(d,"close",{start:0,weeks:4,resignVersion:1});
    assert.deepEqual(d.ledger.periods[0],original);
    assert.equal(d.ledger.closed.report[0].total["Training attended"],0);
  }
});

test("MHR-118 separate courses share time left after care, sickness and timed training",()=>{
  const d=demoRota();
  book(d,duty(0,480,0));
  const morning=book(d,duty(0,0,120));
  decide(d,"actual",{id:morning.id,category:"Sick leave",minutes:120,reason:"Fictional absence"});
  function attend(title,fields) {
    decide(d,"session",{people:[person],title,day:0,context:"separate",...fields});
    const session=d.sessions.at(-1).id;
    decide(d,"attendance",{person,session,attendanceMode:"full"});
    return session;
  }
  attend("Timed class",{mode:"timed",start:120,end:180});
  attend("Independent class",{mode:"direct",credit:240});
  const short=attend("Additional class",{mode:"direct",credit:75});
  const conflicts=trainingToReconcile(d,0,4);
  assert.equal(conflicts.length,2);
  assert.ok(conflicts.every(c=>c.reason.includes("315 minutes attended, 300 minutes available")));
  decide(d,"attendance",{person,session:short,attendanceMode:"absent",paid:75,reason:"Authorised training payment"});
  assert.deepEqual(trainingToReconcile(d,0,4),[]);
  decide(d,"close",{start:0,weeks:4});
  const row=d.ledger.closed.report[0].total;
  assert.deepEqual([row["Training attended"],row["Training paid"]],[300,375]);
});

test("MHR-119 Custom premium follows the confirmed starting date and its effective Late settings",()=>{
  const d=demoRota(),s=book(d,duty(3,1380,60));
  decide(d,"actual",{id:s.id,category:"Care worked",actualDay:4,start:840,end:1020,minutes:180,reason:"Corrected day"});
  book(d,duty(4,840,1020,"MH002"));
  for (const [late,expected] of [[840,180],[855,165]]) {
    decide(d,"shiftTimes",{day:4,times:{Early:[450,870],Late:[late,1260],Night:[1230,480],"Long day":[450,1260]}});
    for(const p of [person,"MH002"]) assert.deepEqual([report(d,p)["Care worked"],report(d,p)["Weekend worked"]],[180,expected]);
  }
});

test("MHR-120 every working start is considered for weekly limits on save, move, atomic copy and issue",()=>{
  for(const [limit,maxShifts] of [[420,null],[null,1]]) for(const day of [3,4]){
    const d=demoRota();
    const agreement={person,from:4,to:10,days:[0,1,2,3,4,5,6],kinds:["Custom"],limit,maxShifts,firm:true,start:null,end:null,notes:""};
    decide(d,"agreement",agreement);
    book(d,duty(day,450,877));publish(d);
    const missing=7-day, source=book(d,duty(missing-7,450,877));
    const dest=duty(missing,450,877);
    const before=structuredClone(d);
    assert.throws(()=>book(d,dest),/weekly limit/);
    assert.throws(()=>validate(d,{...source,day:missing}),/weekly limit/);
    assert.throws(()=>decide(d,"copyWeek",{week:-1,to:0}),/weekly limit/);
    assert.deepEqual(d,before);
    d.shifts.push(dest);assert.throws(()=>publish(d),/weekly limit/);
    assert.deepEqual(d.ledger.publications,before.ledger.publications);
    decide(d,"agreement",{...agreement,id:d.ledger.agreements[0].id,firm:false});
    publish(d);assert.ok(issueConflicts(d,0).every(x=>!x.firm));
  }
});

test("MHR-121 a saved Monday RN choice preserves the preceding role",()=>{
  const d=demoRota(),p=d.people.find(p=>p.role==="Support worker");
  decide(d,"profile",{...d.ledger.profiles[p.id],name:p.name,person:p.id,roleDay:7,role:"Registered nurse"});
  assert.deepEqual([roleOn(d,p,6),roleOn(d,p,7)],["Support worker","Registered nurse"]);
});

test("MHR-122 pickup consent follows exact annual leave, including zero paid minutes",()=>{
  for (const [start,leave] of [[865,0],[860,15]]) {
    const d=demoRota(),s=book(d,duty(0,450,870)),p=duty(0,start,start+180);
    decide(d,"booking",{person,category:"Annual leave",rows:[{shift:s.id,day:0,start,end:870}]});
    validate(d,p);const before=structuredClone(d);
    assert.throws(()=>checkPickup(d,p),/annual leave/);assert.deepEqual(d,before);
    checkPickup(d,p,annualPickup(d,p));book(d,p);
    assert.deepEqual(coverRanges(s,d.ledger.actuals[0]),[[450,start]]);
    assert.equal(report(d)["Annual leave"],leave);
  }
});
