import test from "node:test";
import assert from "node:assert/strict";
import {demoRota} from "../seed.mjs";
import {publishedWeek} from "../published.mjs";
import {applyDecision, trainingToReconcile} from "../public/core.js";

function decide(data,type,fields) {
  applyDecision(data,{type,...fields,rev:data.ledger.rev},"fictional.manager","2026-11-21T12:00:00Z");
}
function duty(id,day,parts) {
  const credit=parts.reduce((sum,[s,e])=>sum+(e-s+1440)%1440,0);
  return {id,person:"MH013",kind:"Custom",status:"Confirmed",parts,day,credit,rev:1};
}

test("MHR-104 adjacent reservations originating in different periods protect both signatures",()=>{
  const data=demoRota();
  const person="MH013";
  const first=duty("sunday",27,[[1320,720]]);
  const second=duty("monday",28,[[720,0]]);
  decide(data,"session",{people:[person],day:28,mode:"direct",credit:60,title:"Training"});
  const session=data.sessions.at(-1).id;
  decide(data,"attendance",{person,session,attendanceMode:"full"});
  data.shifts.push(first,second);
  for (const [shift,category] of [[first,"Sick leave"],[second,"Compassionate leave"]])
    decide(data,"actual",{id:shift.id,minutes:shift.credit,category,reason:"Fictional time off"});
  for (const [start,end] of [[0,4],[4,8]]) {
    const issues=trainingToReconcile(data,start,end);
    assert.equal(issues.length,1);
    assert.equal(issues[0].day,28);
    assert.match(issues[0].reason,/sickness/);
    assert.match(issues[0].reason,/Compassionate leave/);
    assert.throws(()=>decide(data,"close",{start,weeks:end}),/reserved date/);
  }
  assert.deepEqual(trainingToReconcile(data,8,12),[]);
});

test("MHR-105 earlier issues keep the directory grouping and role wording originally issued",()=>{
  const data=demoRota();
  const id="MH013", name=data.people.find(p=>p.id===id).name;
  const mon=duty("monday",0,[[450,870]]),thu=duty("thursday",3,[[450,870]]);
  data.shifts.push(mon,thu);
  data.ledger.shiftRoles={monday:"Support worker",thursday:"Registered nurse"};
  decide(data,"publish",{week:0});
  const issue=data.ledger.publications.at(-1);
  issue.intervalsVersion=13;
  const original=publishedWeek(data,0);
  const member=(view,role)=>view.groups.find(g=>g.role===role)?.staff.find(p=>p.name===name);
  assert.deepEqual(member(original,"Support Worker").days[3],[{kind:"Custom",time:"07:30–14:30 · Registered Nurse"}]);
  assert.equal(member(original,"Registered Nurse"),undefined);
  decide(data,"publish",{week:0});
  const current=publishedWeek(data,0);
  assert.equal(member(current,"Support Worker").days[0].length,1);
  assert.deepEqual(member(current,"Support Worker").days[3],[]);
  assert.equal(member(current,"Registered Nurse").days[3].length,1);
  data.ledger.publications.pop();
  assert.deepEqual(publishedWeek(data,0),original);
});
