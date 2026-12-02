import test from "node:test";
import assert from "node:assert/strict";
import {demoRota} from "../seed.mjs";
import {applyDecision,dayAssignments,shiftCredit,staffing} from "../public/core.js";
import {publishedWeek} from "../published.mjs";
import {rejectedShiftScope} from "../public/audit-model.js";

const person="MH001";
function change(d,type,fields) {
  applyDecision(d,{type,...fields,rev:d.ledger.rev},"fictional.manager","2026-11-19T12:00:00Z");
}
function shift(d,day,parts,kind="Split") {
  const s={id:"fictional-shift",person,day,parts,kind,status:"Confirmed",credit:shiftCredit(parts),rev:1};
  d.shifts.push(s);return s;
}
test("MHR-071 daily headcount follows the start of confirmed work while Night cover crosses weeks",()=>{
  const d=demoRota(),s=shift(d,6,[[1230,480]],"Night");
  change(d,"target",{day:0,band:"Daily",counts:{"Registered nurse":1}});
  function daily(day) {
    const detail=[];staffing(d,Math.floor(day/7),g=>detail.push(g));
    return detail.find(g=>g.day===day && g.band==="Daily").counted;
  }
  assert.deepEqual([daily(6),daily(7)],[[person],[]]);
  change(d,"actual",{id:s.id,category:"Care worked",actualDay:7,start:60,end:480,minutes:420,reason:"Corrected attendance"});
  assert.deepEqual([daily(6),daily(7)],[[],[person]]);
  assert.deepEqual(dayAssignments(d,7)[0].available,[[10140,10560]]);
  change(d,"publish",{week:1,reason:"Fictional issue"});
  assert.equal(d.ledger.publications[0].dailyMet.find(g=>g.day===7).have,1);
});
test("MHR-072 issue the dated Split on its rostered date and preserve earlier interval formats",()=>{
  const d=demoRota(),s=shift(d,6,[[1230,60],[180,480]]);
  const name=d.people.find(p=>p.id===person).name;
  const cell=(week,day)=>publishedWeek(d,week).groups.flatMap(g=>g.staff).find(p=>p.name===name).days[day];
  for(const week of [0,1]) change(d,"publish",{week,reason:"Fictional issue"});
  assert.deepEqual(cell(0,6),[{kind:"Split",time:"Sun 6 Dec 20:30–00:00 / Mon 7 Dec 00:00–01:00 / Mon 7 Dec 03:00–08:00"}]);
  assert.deepEqual(cell(1,0),[]);
  assert.deepEqual(dayAssignments(d,7)[0].available,[[10080,10140],[10260,10560]]);
  assert.equal(s.credit,570);
  for(const p of d.ledger.publications)p.intervalsVersion=10;
  assert.deepEqual(cell(0,6),[{kind:"Split",time:"20:30–01:00 / 03:00–08:00"}]);
  assert.deepEqual(cell(1,0),[]);
});
test("MHR-074 blocked departure scope projects stored and proposed dates without the private reason",()=>{
  const d=demoRota(),s=shift(d,61,[[1230,1410],[60,480]]);
  change(d,"actual",{id:s.id,category:"Care worked",actualDay:62,parts:s.parts,minutes:600,reason:"Observed hours"});
  change(d,"close",{start:9,weeks:13});
  const request={type:"departure",id:s.id,absenceDay:63,finish:240,category:"Sick leave",worked:360,leave:240,reason:"Private details"};
  const before=structuredClone(d);
  assert.throws(()=>change(d,"departure",request),/locked/);
  assert.deepEqual(d,before);
  const scope=rejectedShiftScope(d,"decision",request);
  assert.deepEqual(scope.spans,[[61,63]]);
  assert.deepEqual(scope.scope.proposed.spans,[[63,63]]);
  assert.deepEqual(scope.people,[person]);assert.equal(scope.record,s.id);
  assert.doesNotMatch(JSON.stringify(scope),/Private details/);
});
