import test from "node:test";
import assert from "node:assert/strict";
import {demoRota} from "../seed.mjs";
import * as core from "../public/core.js";
import {publishedWeek} from "../published.mjs";

const people=["MH001","MH002"];
const stamp="2026-11-29T13:00:00Z";
function decide(d,type,fields) {
  return core.applyDecision(d,{type,...fields,rev:d.ledger.rev},"fictional.manager",stamp);
}
function duty(d,person,start,end) {
  const parts=[[start,end]];
  const shift={id:crypto.randomUUID(),person,day:0,kind:"Custom",parts,credit:core.shiftCredit(parts),status:"Confirmed",rev:1};
  core.validate(d,shift);
  d.shifts.push(shift);
}
function totals(report,person) {
  const t=report.find(p=>p.id===person).total;
  return [t["Care worked"],t["Training paid"]];
}

test("history-only and current attendance at a moved course deduct the same original hour before sign-off",()=>{
  const d=demoRota();
  const fields={title:"Team briefing",mode:"timed",context:"auto",people};
  for (const person of people) duty(d,person,480,720);
  decide(d,"session",{...fields,day:0,start:540,end:600});
  const session=d.sessions.at(-1).id;
  const attend=person=>decide(d,"attendance",{session,person,attendanceMode:"full",keepDate:true});
  people.forEach(attend);
  decide(d,"session",{...fields,id:session,day:7,start:900,end:960});
  people.forEach(attend);
  const legacy=d.ledger.attendance[session+"-"+people[0]];
  assert.equal(legacy.history[0].session.start,540);
  delete legacy.event;
  const original=core.dayAssignments(d,0);
  const open=core.payReport(d,4);
  decide(d,"close",{start:0,weeks:4});
  for (const person of people) {
    assert.deepEqual(original.find(s=>s.shift.person===person).available,[[480,540],[600,720]]);
    assert.deepEqual(totals(d.ledger.closed.report,person),[180,60]);
    assert.deepEqual(totals(open,person),[180,60]);
  }
});

test("a five-minute on-duty attendance deducts exact overlap while absence and a paid override preserve cover",()=>{
  const d=demoRota(), person=people[0];
  duty(d,person,450,880);
  decide(d,"session",{title:"Short drill",day:0,mode:"timed",start:600,end:605,people:[person]});
  const session=d.sessions.at(-1).id;
  for (const [input,expected,pay] of [
    [{attendanceMode:"full"},[[450,600],[605,880]],[420,0]],
    [{attendanceMode:"absent"},[[450,880]],[435,0]],
    [{attendanceMode:"absent",paid:30,reason:"Authorised payment"},[[450,880]],[435,30]]
  ]) {
    decide(d,"attendance",{session,person,...input});
    assert.deepEqual(core.dayAssignments(d,0)[0].available,expected);
    assert.deepEqual(totals(core.payReport(d,4),person),pay);
  }
});

test("preview and saved attendance keep exact duration distinct from payment for full, partial and absent outcomes",()=>{
  const d=demoRota(), person=people[0];
  decide(d,"session",{title:"Short briefing",day:0,mode:"timed",start:600,end:622,people:[person]});
  const session=d.sessions.at(-1);
  for (const [input,factual,paid] of [
    [{attendanceMode:"full"},22,15],
    [{attendanceMode:"partial",attendStart:604,attendEnd:609},5,0],
    [{attendanceMode:"absent",paid:30,reason:"Authorised absence"},0,30]
  ]) {
    const prior=d.ledger.attendance[session.id+"-"+person];
    const preview=core.projectTrainingAttendance(session,prior,input);
    decide(d,"attendance",{session:session.id,person,...input});
    const saved=core.attendanceFacts(session,d.ledger.attendance[session.id+"-"+person]);
    for (const f of [preview,saved]) {
      assert.deepEqual([f.minutes,f.paidMinutes,f.day,f.recordedOnly],[factual,paid,0,false]);
      assert.deepEqual(f.interval,factual===22?[600,622]:factual===5?[604,609]:null);
    }
  }
  const legacy=core.attendanceFacts({...session,credit:60,end:660},{attended:30,paid:30});
  assert.deepEqual([legacy.minutes,legacy.interval,legacy.recordedOnly],[30,null,true]);
});

test("sign-off asks for the retained direct course's exact times after its group moves to a timed session",()=>{
  const d=demoRota(), person=people[0];
  decide(d,"session",{title:"Original briefing",day:0,mode:"direct",credit:60,people:[person]});
  const id=d.sessions.at(-1).id;
  duty(d,person,480,720);
  const attend=fields=>decide(d,"attendance",{session:id,person,keepDate:true,...fields});
  attend({attendanceMode:"full"});
  decide(d,"session",{id,title:"New briefing",day:7,mode:"timed",start:900,end:960,people:[person]});
  attend({attendanceMode:"full"});
  delete d.ledger.attendance[id+"-"+person].event;
  assert.equal(core.attendanceNeedsTimes(d,d.sessions.at(-1),person),true);
  assert.deepEqual(core.trainingToReconcile(d,0,4).map(x=>[x.title,x.day]),[["Original briefing",0]]);
  assert.throws(()=>decide(d,"close",{start:0,weeks:4}),/training|attendance/i);
  attend({attendanceMode:"partial",attendStart:540,attendEnd:600});
  decide(d,"close",{start:0,weeks:4});
  assert.deepEqual(totals(d.ledger.closed.report,person),[180,60]);
});

test("the staff issue shows five factual minutes on a free day and keeps earlier issued labels",()=>{
  const d=demoRota(), person=people[0];
  for (const duration of [5,15]) {
    decide(d,"session",{title:"Direct "+duration,day:0,mode:"direct",credit:duration,people:[person]});
    decide(d,"attendance",{session:d.sessions.at(-1).id,person,attendanceMode:"full"});
  }
  decide(d,"publish",{week:0,reason:"Check recorded durations"});
  const staffTimes=data=>publishedWeek(data,0).groups.flatMap(g=>g.staff).flatMap(s=>s.days[0])
    .filter(c=>c.status==="Attended").map(c=>[c.title,c.time]);
  assert.deepEqual(staffTimes(d),[["Direct 5","5 minutes"],["Direct 15","0.25 h"]]);
  const historical=structuredClone(d);
  historical.ledger.publications[0].intervalsVersion=16;
  assert.deepEqual(staffTimes(historical),[["Direct 5","0 h"],["Direct 15","0.25 h"]]);
  delete d.ledger.publications[0].sessions[0].start;
  assert.deepEqual(staffTimes(d),[["Direct 5","5 minutes"],["Direct 15","0.25 h"]]);
  assert.deepEqual(totals(core.payReport(d,4),person),[0,15]);
});

test("retained learning and a pending booking contribute on their respective dates",()=>{
  const d=demoRota(), [retained,removed]=people;
  const course={title:"Team briefing",mode:"timed",people,day:0,start:540,end:600};
  duty(d,retained,480,720);
  decide(d,"session",course);
  const id=d.sessions.at(-1).id;
  for (const person of people)
    decide(d,"attendance",{session:id,person,attendanceMode:"partial",attendStart:545,attendEnd:575,
      paid:60,reason:"Authorised allowance"});
  decide(d,"session",{...course,id,day:7,people:[retained]});
  const original=core.plannerWeekHours(d,0), moved=core.plannerWeekHours(d,1);
  assert.deepEqual([original.get(retained).total,original.get(retained).training],[240,30]);
  assert.deepEqual([original.get(removed).total,original.get(removed).training],[30,30]);
  assert.deepEqual([moved.get(retained).training,moved.get(removed).training],[60,0]);
  assert.deepEqual(totals(core.payReport(d,4),retained),[210,60]);
});
