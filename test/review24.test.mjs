import test from "node:test";
import assert from "node:assert/strict";
import {contractAt,contractPatternAt} from "../public/workforce.js";
import {demoRota} from "../seed.mjs";
import {applyDecision,coverRanges,learningActivities,partialTrainingMinutes,shiftCredit,staffing,trainingImpactDays,trainingToReconcile,validate} from "../public/core.js";

const rn="MH001", next="MH002";
function decide(d,type,fields={}) {
  return applyDecision(d,{type,rev:d.ledger.rev,...fields},"fictional.manager","2026-11-28T21:00:00Z");
}
function shift(d,day,parts,kind="Custom") {
  const s={id:crypto.randomUUID(),person:rn,day,kind,parts,credit:shiftCredit(parts),status:"Confirmed",rev:1};
  validate(d,s);d.shifts.push(s);return s;
}
function course(d,fields) {
  decide(d,"session",{title:"Fictional course",mode:"timed",day:0,people:[rn],...fields});
  return d.sessions.at(-1);
}
function attend(d,s,person,mode,fields={}) {
  decide(d,"attendance",{session:s.id,person,attendanceMode:mode,...fields});
}
function sign(d,start=0) {decide(d,"close",{start,weeks:start+4});}

test("MHR-123 untouched contract defaults follow the destination week and repeating cycle",()=>{
  const d=demoRota();
  decide(d,"contract",{person:rn,week:1,pattern:[1800,2160],once:false});
  decide(d,"contract",{person:rn,week:2,pattern:[1920],once:true});
  assert.deepEqual(contractPatternAt(d,rn,0),[2100]);
  assert.deepEqual(contractPatternAt(d,rn,1),[1800,2160]);
  assert.deepEqual(contractPatternAt(d,rn,2),[2160,1800]);
  assert.equal(contractAt(d,rn,2),1920);
});

test("MHR-124 membership changes only review the people whose booking changed",()=>{
  const d=demoRota(), workers=[rn,next,"MH003"];
  shift(d,0,[[450,870]],"Early");
  decide(d,"target",{band:"Early",day:0,counts:{"Registered nurse":1}});
  const s=course(d,{start:540,end:600,people:workers.slice(0,2)});
  attend(d,s,rn,"absent");
  attend(d,s,next,"full");
  d.ledger.attendance[s.id+"-"+next].paid=75; // Previously recorded allowance.
  const existing=structuredClone(d.ledger.attendance);
  course(d,{...s,people:workers});
  assert.deepEqual(d.ledger.attendance,existing);
  assert.deepEqual(trainingToReconcile(d,0,4).map(r=>r.person),[d.people.find(p=>p.id===workers[2]).name]);
  attend(d,s,workers[2],"full");
  assert.deepEqual(learningActivities(d).map(a=>[a.people[0],a.status]),[[next,"Attended"],[workers[2],"Attended"]]);
  assert.ok(!staffing(d,0).some(g=>g.role==="Registered nurse" && g.day===0));
  course(d,{...s,day:1,people:workers});
  assert.ok(Object.values(d.ledger.attendance).every(a=>a.review));
});

test("MHR-125 separate attendance cannot introduce a capacity conflict into a signed duty's period",()=>{
  for (const dutyFirst of [true,false]) {
    const d=demoRota();
    if (dutyFirst) shift(d,27,[[1380,960]]);
    const s=course(d,{day:28,context:"separate",mode:"direct",credit:540});
    attend(d,s,rn,"full");
    if (!dutyFirst) shift(d,27,[[1380,960]]);
    assert.throws(()=>sign(d),/540 minutes attended, 480 minutes available/);
    attend(d,s,rn,"absent");sign(d);
    const snapshot=structuredClone(d.ledger.closed), before=structuredClone(d.ledger.attendance);
    assert.equal(snapshot.report[0].total["Care worked"],1020);
    assert.ok(trainingImpactDays(d,s,rn,{attendanceMode:"full"}).has(27));
    assert.throws(()=>attend(d,s,rn,"full"),/Payroll is locked.*27\/12/);
    assert.deepEqual(d.ledger.attendance,before);
    attend(d,s,rn,"partial",{attendStart:1020,attendEnd:1140});
    sign(d,4);
    assert.equal(d.ledger.closed.report[0].total["Training paid"],120);
    assert.deepEqual(d.ledger.periods[0],snapshot);
  }
});

test("MHR-125 a second course cannot use up the time needed for separate attendance across a lock",()=>{
  const d=demoRota();shift(d,27,[[1380,960]]);
  const independent=course(d,{day:28,context:"separate",mode:"direct",credit:480});
  const timed=course(d,{day:28,context:"separate",start:1020,end:1140});
  attend(d,independent,rn,"full");attend(d,timed,rn,"absent");sign(d);
  assert.throws(()=>attend(d,timed,rn,"full"),/Payroll is locked/);
  attend(d,independent,rn,"absent");
  attend(d,timed,rn,"full");sign(d,4);
  assert.equal(d.ledger.closed.report[0].total["Training paid"],120);
});

test("MHR-126 planned and explicitly timed five-minute work retain cover at zero paid hours",()=>{
  for (const entry of [{noWork:false},{start:450,end:455},{noWork:true},{}]) {
    const d=demoRota(),s=shift(d,0,[[450,455]]);
    decide(d,"actual",{id:s.id,category:"Care worked",minutes:0,reason:"Checked actual work",...entry});
    const work=entry.noWork===false || entry.start===450;
    assert.deepEqual(coverRanges(s,d.ledger.actuals[0]),work ? [[450,455]] : []);
    sign(d);assert.equal(d.ledger.closed.report[0].total["Care worked"],0);
    decide(d,"unlock",{weeks:4,version:1,reason:"Check roster"});
    assert.deepEqual(coverRanges(s,d.ledger.actuals[0]),work ? [[450,455]] : []);
  }
});

test("MHR-127 midnight finishes normalize to minute 1440 on booking, editing and partial attendance",()=>{
  const d=demoRota();shift(d,0,[[1230,480]],"Night");
  const s=course(d,{start:1380,end:0});
  assert.deepEqual([s.start,s.end,s.credit],[1380,1440,60]);
  course(d,{...s,end:0});
  attend(d,s,rn,"partial",{attendStart:1380,attendEnd:0});
  assert.deepEqual(d.ledger.attendance[s.id+"-"+rn].attendedInterval,[1380,1440]);
  assert.equal(partialTrainingMinutes({credit:60},1380,0),60);
  assert.throws(()=>course(d,{start:0,end:0}),/valid duration/);
  assert.throws(()=>partialTrainingMinutes({credit:60},0,0),/attendance start/);
  assert.equal(course(d,{day:1,people:[next],start:0,end:60}).credit,60);
  attend(d,d.sessions.at(-1),next,"full");sign(d);
  const row=d.ledger.closed.report[0].total;
  assert.deepEqual([row["Care worked"],row["Training paid"]],[630,60]);
});
