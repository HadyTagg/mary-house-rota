import test from "node:test";
import assert from "node:assert/strict";
import {demoRota} from "../seed.mjs";
import {applyDecision,projectedShift,checkStaffingReview,trainingToReconcile,canRecordAttendance} from "../public/core.js";
import {publishedWeek} from "../published.mjs";

const person="MH001",rn="Registered nurse";
const decide=(d,type,fields)=>applyDecision(d,{type,...fields,rev:d.ledger.rev},"fictional.manager","2026-11-20T12:00:00Z");
function allocate(d,id,pid,day,parts,credit,kind="Early") {
  const s={id,person:pid,day,parts,kind,credit,status:"Confirmed",rev:1};
  d.shifts.push(s);
  return s;
}
function course(d,day,start,end) {
  decide(d,"session",{day,people:[person],title:"Fictional workshop",mode:"timed",start,end});
  return d.sessions.at(-1);
}
function attend(d,s,mode,fields={}) {
  decide(d,"attendance",{session:s.id,person,attendanceMode:mode,...fields});
}
function entries(d,day) {
  const week=Math.floor(day/7);
  decide(d,"publish",{week,reason:"Review"});
  return publishedWeek(d,week).groups.flatMap(g=>g.staff).find(p=>p.name===d.people[0].name).days[day%7];
}

test("MHR-094 individual and weekly time off needs reconciliation regardless of entry order",()=>{
  for (const category of ["Compassionate leave","Maternity leave"]) for (const weekly of [false,true])
    for (const first of [false,true]) {
      const d=demoRota(),session=course(d,2,540,600);
      if (first) attend(d,session,"full");
      decide(d,"booking",{category,person,...(weekly ? {week:0,weekMinutes:2100} : {rows:[{day:2,leave:240}]})});
      if (!first) attend(d,session,"full");
      const conflict=trainingToReconcile(d,0,4);
      assert.equal(conflict.length,1);
      assert.deepEqual([conflict[0].person,conflict[0].day],[d.people[0].name,2]);
      assert.ok(conflict[0].reason.includes(category+" 09:00–10:00"));
      assert.throws(()=>decide(d,"close",{start:0,weeks:4}),/09:00–10:00/);
      assert.deepEqual(entries(d,2).map(x=>x.kind).sort(),["Training","Unavailable"]);
      attend(d,session,"absent");
      assert.deepEqual(entries(d,2),[{kind:"Unavailable",time:""}]);
      const free=course(d,weekly ? 7 : 3,540,600);
      attend(d,free,"full");decide(d,"close",{start:0,weeks:4});
      const rows=d.ledger.closed.report.find(p=>p.id===person).rows;
      assert.equal(rows[0][category],weekly ? 2100 : 240);
      assert.equal(rows[0]["Training paid"],weekly ? 0 : 60);
      if (weekly) assert.equal(rows[1]["Training paid"],60);
    }
});
test("MHR-094 standalone annual credit is independent of training attendance",()=>{
  const d=demoRota(),s=course(d,1,540,600);
  decide(d,"booking",{category:"Annual leave",person,rows:[{day:1,leave:240}]});attend(d,s,"full");
  const second=course(d,2,540,600);
  decide(d,"booking",{category:"Maternity leave",person,rows:[{day:2,leave:240}]});
  assert.throws(()=>attend(d,second,"absent",{paid:60}),/calculated from attendance/);
  attend(d,second,"absent");
  decide(d,"close",{start:0,weeks:4});const row=d.ledger.closed.report[0].rows[0];
  assert.deepEqual([row["Training attended"],row["Training paid"],row["Annual leave"],row["Maternity leave"]],[60,60,240,240]);
});
test("MHR-095 a smaller but still present deficit must be reviewed when the displayed result changes",t=>{
  t.mock.method(Date, "now", () => Date.parse("2026-11-30T12:00:00Z"));
  const d=demoRota();decide(d,"target",{day:0,band:"Early",counts:{[rn]:2}});
  const a=allocate(d,"A",person,0,[[450,720]],270), b=allocate(d,"B","MH002",0,[[450,870]],420);
  const proposal={...a,parts:[[450,870]],credit:420};
  const prior=projectedShift(d,a,proposal);assert.deepEqual(prior.relevant,[]);
  allocate(d,"C","MH003",1,[[450,720]],270);
  checkStaffingReview(d,a,proposal,prior.review);
  b.parts=[[450,720]];b.credit=270;
  const next=projectedShift(d,a,proposal);
  assert.deepEqual(next.deficits,[]);
  assert.deepEqual(next.relevant.map(g=>[g.start,g.end,g.have,g.need]),[[720,870,1,2]]);
  assert.throws(()=>checkStaffingReview(d,a,proposal,prior.review),{code:"STALE"});
  checkStaffingReview(d,a,proposal,next.review);
});
test("MHR-096 allocation and reopening read the target on both sides of Sunday midnight",t=>{
  t.mock.method(Date, "now", () => Date.parse("2026-11-30T12:00:00Z"));
  const d=demoRota();decide(d,"target",{day:6,band:"Early",counts:{[rn]:0}});
  decide(d,"target",{day:7,band:"Early",counts:{[rn]:2}});
  const s={id:"s",person,day:6,kind:"Split",parts:[[1080,1200],[450,870]],credit:540,status:"Confirmed"};
  for (const prior of [null,s]) {
    if (prior) d.shifts.push(prior);
    const outcome=projectedShift(d,prior,s);assert.deepEqual(outcome.targetDays,[7]);
    assert.deepEqual(outcome.relevant.map(g=>[g.day,g.start,g.end,g.have,g.need]),[[7,450,870,1,2]]);
  }
  allocate(d,"b","MH002",7,[[450,870]],420);assert.deepEqual(projectedShift(d,s,s).relevant,[]);
});
test("MHR-097 a signed neighbour protects factual old and new intervals, including rounded partials",()=>{
  const d=demoRota(),s=allocate(d,"s",person,27,[[1230,0]],210,"Night");
  decide(d,"actual",{id:s.id,actualDay:28,start:480,end:720,minutes:240,category:"Care worked",reason:"Confirmed"});
  decide(d,"actual",{id:s.id,category:"Sick leave",minutes:210,reason:"Absent"});
  const c=course(d,28,600,840);attend(d,c,"absent");
  decide(d,"close",{start:0,weeks:4});const signed=structuredClone(d.ledger.closed);
  assert.ok(canRecordAttendance(d,c,person));
  attend(d,c,"partial",{attendStart:780,attendEnd:840});
  const saved=structuredClone(d);
  for (const args of [["partial",{attendStart:660,attendEnd:720}],["full",{}],["partial",{attendStart:719,attendEnd:721}]])
    assert.throws(()=>attend(d,c,...args),/Unlock this signed period/);
  assert.deepEqual(d,saved);
  decide(d,"close",{start:4,weeks:8});
  assert.deepEqual(d.ledger.periods[0],signed);assert.equal(signed.report[0].rows[3]["Sick leave"],210);
  assert.equal(d.ledger.closed.report[0].rows[0]["Training paid"],60);
});

test("The shift preview distinguishes filling the last applicable gap from cover that was already sufficient",t=>{
  t.mock.method(Date,"now",()=>Date.parse("2026-11-30T12:00:00Z"));
  const d=demoRota();
  const shift={id:"draft",person,day:0,kind:"Early",parts:[[450,870]],credit:420,status:"Confirmed"};
  const preview=()=>projectedShift(d,null,shift);
  decide(d,"target",{day:0,band:"Daily",counts:{Chef:1}});
  assert.equal(preview().clearedGaps,0);
  decide(d,"target",{day:0,band:"Early",counts:{[rn]:1}});
  assert.equal(preview().clearedGaps,1);
  decide(d,"target",{day:0,band:"Daily",counts:{Chef:1,[rn]:1}});
  const result=preview();
  assert.equal(result.clearedGaps,2);
  assert.deepEqual(result.relevant,[]);
  const partial=projectedShift(d,null,{...shift,parts:[[450,720]],credit:270});
  assert.equal(partial.clearedGaps,0);
  assert.ok(partial.relevant.length);
  allocate(d,"another","MH002",0,[[450,870]],420);
  assert.equal(preview().clearedGaps,0);
  assert.throws(()=>checkStaffingReview(d,null,shift,result.review),{code:"STALE"});
});
