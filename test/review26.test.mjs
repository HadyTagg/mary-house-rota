import test from "node:test";
import assert from "node:assert/strict";
import {demoRota} from "../seed.mjs";
import {applyDecision,coverRanges,learningActivities,payReport,shiftCredit,trainingToReconcile,validate} from "../public/core.js";

const nurse="MH001", peer="MH002";
function decide(d,type,fields={}) {
  return applyDecision(d,{type,rev:d.ledger.rev,...fields},"fictional.manager","2026-11-28T22:00:00Z");
}
function allocate(d,person,day,kind,parts) {
  const shift={id:crypto.randomUUID(),person,day,kind,parts,credit:shiftCredit(parts),status:"Confirmed",rev:1};
  validate(d,shift);
  d.shifts.push(shift);
  return shift;
}
function correct(d,s,day,parts,more={}) {
  decide(d,"actual",{id:s.id,category:"Care worked",actualDay:day,
    ...(s.kind==="Split" ? {parts} : {start:parts[0][0],end:parts[0][1]}),
    minutes:shiftCredit(parts),reason:"Factual worked times",...more});
}
function course(d,day,settings={}) {
  decide(d,"session",{title:"Fictional workshop",day,mode:"timed",start:540,end:600,people:[nurse],...settings});
  return d.sessions.at(-1).id;
}
function attend(d,session,more={}) {
  decide(d,"attendance",{session,person:nurse,attendanceMode:"full",...more});
}
const nearest=m=>15*Math.floor((m+7)/15);

test("MHR-136 confirmed weekday and configured Friday window determine named-shift premiums",()=>{
  const types=[
    ["Early",[450,870],[0,420,420,0]],["Late",[840,1260],[420,420,420,0]],
    ["Long day",[450,1260],[360,810,810,0]],["Night",[1230,480],[690,690,690,0]]
  ];
  for (const [kind,part,expected] of types) for (let i=0;i<4;i++) {
    const d=demoRota(),day=4+i;
    d.ledger.fridayLong=[{day:4,minutes:360}];
    const s=allocate(d,nurse,day-1,kind,[[1200,0]]);
    correct(d,s,day,[part]);
    allocate(d,peer,day,kind,[part]);
    const report=payReport(d,4);
    for (const person of [nurse,peer]) {
      const row=report.find(p=>p.id===person);
      assert.equal(row.total["Weekend worked"],expected[i],kind+" on day "+day);
      assert.equal(row.rows[Math.floor((person===nurse ? day-1 : day)/7)]["Care worked"],shiftCredit([part]));
    }
  }
  const d=demoRota(),s=allocate(d,nurse,6,"Night",[[1200,0]]);
  correct(d,s,7,[[75,255]]);
  assert.equal(payReport(d,4)[0].total["Weekend worked"],180,"early Monday belongs to the Sunday Night team");
});

test("MHR-137 leave cannot consume minutes relied on by a neighbouring signature",()=>{
  for (const category of ["Compassionate leave","Maternity leave"]) for (const weekly of [true,false]) {
    const d=demoRota();allocate(d,nurse,27,"Custom",[[1380,960]]);
    const sid=course(d,28,{mode:"direct",context:"separate",credit:420});
    attend(d,sid);
    decide(d,"close",{start:0,weeks:4});
    const frozen=structuredClone(d);
    const booking=weekly ? {week:4,weekMinutes:2100} : {rows:[{day:28,leave:240}]};
    if (!weekly) {
      assert.throws(()=>decide(d,"booking",{...booking,category,person:nurse}),/shift is already booked/);
      assert.deepEqual(d,frozen);
      continue;
    }
    assert.throws(()=>decide(d,"booking",{...booking,category,person:nurse}),e=>{
      assert.match(e.message,/27\/12\/2026.*420 minutes attended, 0 minutes available/);
      assert.deepEqual(e.conflictScope.spans,[[27,27],[28,28]]);
      return true;
    });
    assert.deepEqual(d,frozen);
    decide(d,"booking",{...booking,category,person:peer});
    decide(d,"unlock",{weeks:4,version:1,reason:"Reconcile neighbouring training"});
    decide(d,"booking",{...booking,category,person:nurse});
    assert.throws(()=>decide(d,"close",{start:0,weeks:4,resignVersion:1}),/420 minutes attended/);
    attend(d,sid,{attendanceMode:"absent",attended:0});
    decide(d,"close",{start:0,weeks:4,resignVersion:1});
    assert.deepEqual(d.ledger.periods[0],frozen.ledger.closed);
    assert.equal(payReport(d,4,undefined,4)[0].total[category],weekly ? 2100 : 240);
  }
});

test("MHR-138 detached attendance keeps the original occurrence even after the group returns to its slot",()=>{
  const d=demoRota(),sid=course(d,0,{title:"First Ayd",people:[nurse,peer]});
  attend(d,sid);
  course(d,0,{id:sid,title:"First Aid",people:[nurse,peer]});
  course(d,7,{id:sid,title:"Fire Drill",people:[peer]});
  attend(d,sid,{keepDate:true});
  const retained=structuredClone(d.ledger.attendance[sid+"-"+nurse]);
  course(d,0,{id:sid,title:"Fire Drill",people:[peer]});
  assert.deepEqual(d.ledger.attendance[sid+"-"+nurse],retained);
  attend(d,sid,{person:peer,keepDate:false});
  assert.deepEqual(learningActivities(d).map(a=>[a.people[0],a.title,a.status]),
    [[nurse,"First Aid","Attended"],[peer,"Fire Drill","Attended"]]);
  assert.deepEqual(payReport(d,4).slice(0,2).map(p=>p.total["Training paid"]),[60,60]);
});

test("MHR-139 correcting a Split to only its independently dated second duty survives re-edit and sign-off",()=>{
  const d=demoRota(),parts=[[1200,1320],[75,195]],s=allocate(d,nurse,5,"Split",parts);
  correct(d,s,6,parts,{secondDayOffset:1});
  correct(d,s,7,[parts[1]],{singleSecondOffset:1});
  const stored=d.ledger.actuals.find(a=>a.id===s.id);
  assert.deepEqual(coverRanges(s,stored),[[7*1440+75,7*1440+195]]);
  assert.equal(stored.singleSecondOffset,1);
  assert.throws(()=>correct(d,s,8,[parts[1]],{singleSecondOffset:1}),/civil date/);
  assert.throws(()=>correct(d,s,7,[parts[1]]),/civil date/);
  decide(d,"close",{start:0,weeks:4});
  assert.deepEqual(d.ledger.closed.report[0].rows.slice(0,2).map(r=>r["Care worked"]),[120,0]);
});

test("all minute remainders: a Split rounds once and exact training is removed first",()=>{
  for (let first=1;first<=15;first++) for (let second=1;second<=15;second++) {
    const d=demoRota(),parts=[[480,480+first],[600,615+second]];
    const shift=allocate(d,nurse,0,"Split",parts);
    assert.equal(shift.credit,nearest(first+15+second));
    const duration=second;
    const sid=course(d,0,{start:600,end:600+duration,context:"on"});
    attend(d,sid);
    const total=payReport(d,4)[0].total;
    assert.equal(total["Care worked"],nearest(first+15));
    assert.equal(total["Training paid"],nearest(duration));
  }
});

test("separate attendance fits a 60-minute opening; one factual extra minute still needs reconciliation",()=>{
  for (const duration of [60,120]) {
    const d=demoRota();
    for (const [part,category] of [[[0,720],"Sick leave"],[[780,0],"Compassionate leave"]]) {
      const s=allocate(d,nurse,0,"Custom",[part]);
      decide(d,"actual",{id:s.id,category,minutes:s.credit,reason:"Confirmed absence"});
    }
    const sid=course(d,0,{mode:"direct",context:"separate",credit:duration});
    attend(d,sid);
    assert.equal(trainingToReconcile(d,0,4).length,duration===60 ? 0 : 1);
    if (duration===120) {
      attend(d,sid,{attendanceMode:"partial",attendStart:720,attendEnd:781});
      assert.throws(()=>decide(d,"close",{start:0,weeks:4}),/13:00–13:01/);
      attend(d,sid,{attendanceMode:"partial",attendStart:720,attendEnd:780});
    }
    decide(d,"close",{start:0,weeks:4});
    const total=d.ledger.closed.report[0].total;
    assert.deepEqual([total["Sick leave"],total["Compassionate leave"],total["Training paid"]],[720,660,60]);
  }
});

test("a Friday Long day moved from Thursday uses Friday's premium and exact training overlap",()=>{
  const d=demoRota();
  d.ledger.fridayLong=[{day:4,minutes:360}];
  const s=allocate(d,nurse,3,"Long day",[[1200,0]]);
  correct(d,s,4,[[450,1260]]);
  const sid=course(d,4,{start:1013,end:1027,context:"on"});
  attend(d,sid);
  const report=payReport(d,4)[0].total;
  assert.deepEqual([report["Care worked"],report["Training paid"],report["Weekend worked"]],[795,15,345]);
});

test("weekly leave entered before the signature exposes the same capacity conflict at close",()=>{
  const d=demoRota();
  allocate(d,nurse,34,"Night",[[1380,960]]);
  const sid=course(d,35,{mode:"direct",context:"separate",credit:405});
  decide(d,"booking",{week:5,weekMinutes:1800,category:"Maternity leave",person:nurse});
  attend(d,sid);
  assert.throws(()=>decide(d,"close",{start:0,weeks:5}),/405 minutes attended, 0 minutes available/);
  decide(d,"booking",{id:d.ledger.bookings[0].id,rows:[]});
  decide(d,"close",{start:0,weeks:5});
  assert.equal(d.ledger.closed.report[0].total["Care worked"],1020);
  assert.equal(payReport(d,4,undefined,5)[0].total["Training paid"],405);
});

test("a legacy retained attendance can be distinguished by its recorded history when the clock slot returns",()=>{
  const d=demoRota(),sid=course(d,3,{title:"Manual handling",people:[nurse,peer]});
  attend(d,sid);
  const original=d.sessions.at(-1),entry=d.ledger.attendance[sid+"-"+nurse];
  const moved={...original,title:"Kitchen induction",start:720,end:780,people:[peer]};
  entry.history=[{session:structuredClone(original),recordedDay:3},{session:moved,recordedDay:3}];
  Object.assign(original,{title:"Kitchen induction",people:[peer]});
  assert.equal(learningActivities(d).find(a=>a.people.includes(nurse)).title,"Manual handling");
});

test("a corrected second-only Split can be restored to two duties and then just its first",()=>{
  const d=demoRota(),parts=[[1193,1321],[71,199]],s=allocate(d,nurse,3,"Split",parts);
  correct(d,s,5,[parts[1]],{singleSecondOffset:1});
  correct(d,s,4,parts,{secondDayOffset:1});
  correct(d,s,4,[parts[0]]);
  const a=d.ledger.actuals.find(a=>a.id===s.id);
  assert.equal(a.singleSecondOffset,undefined);
  assert.deepEqual(coverRanges(s,a),[[4*1440+1193,4*1440+1321]]);
  assert.equal(payReport(d,4)[0].total["Care worked"],135);
});

test("MHR-023/136 a Sunday Night continued at its scheduled finish retains Sunday's premium",()=>{
  for (const [start,premium] of [[479,60],[480,60],[481,0],[1230,0]]) {
    const d=demoRota(),s=allocate(d,nurse,6,"Night",[[1230,480]]);
    correct(d,s,7,[[start,start+60]]);
    assert.equal(payReport(d,4)[0].total["Weekend worked"],premium);
  }
});
