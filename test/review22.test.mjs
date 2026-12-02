import test from "node:test";
import assert from "node:assert/strict";
import {applyDecision, payReport, shiftCredit, staffing, validate, roleOn} from "../public/core.js";
import {publishedWeek} from "../published.mjs";
import {demoRota} from "../seed.mjs";

const person="MH001", rn="Registered nurse";
function decide(d,type,input) {
  applyDecision(d,{type,...input,rev:d.ledger.rev},"fictional.manager","2026-11-28T15:00:00Z");
}
function duty(day,parts,kind="Custom",id=person) {
  return {id:crypto.randomUUID(),person:id,day,parts,kind,credit:shiftCredit(parts),status:"Confirmed"};
}
function book(d,s) {validate(d,s);d.shifts.push(s);return s;}
function publish(d,week=0) {decide(d,"publish",{week,reason:"Fictional issue"});}
function limit(d,fields) {
  decide(d,"agreement",{person,from:0,to:27,days:[0,1,2,3,4,5,6],kinds:["Custom","Early","Night","Split"],
    firm:true,notes:"",start:null,end:null,limit:null,maxShifts:null,...fields});
}
function report(d,id=person) {return payReport(d,4).find(r=>r.id===id).rows[0];}
function attendance(d,id,mode,fields={}) {decide(d,"attendance",{person,session:id,attendanceMode:mode,...fields});}

test("MHR-112 Split and separately booked duties earn the same Friday premium, including after training",()=>{
  const d=demoRota(),other="MH002",parts=[[1080,1140],[840,1020]];
  book(d,duty(3,parts,"Split"));book(d,duty(3,[parts[0]],"Custom",other));book(d,duty(4,[parts[1]],"Custom",other));
  function compare(care,premium) {
    for(const id of [person,other]) {
      const row=report(d,id);
      assert.deepEqual([row["Care worked"],row["Weekend worked"]],[care,premium]);
    }
  }
  compare(240,180);
  decide(d,"close",{start:0,weeks:4});
  const original=structuredClone(d.ledger.closed);
  decide(d,"unlock",{weeks:4,version:1,reason:"Fictional correction"});
  d.ledger.shiftTimes=[{day:4,times:{Late:[855,1260]}}];
  decide(d,"session",{day:4,mode:"timed",start:870,end:900,people:[person,other],title:"Workshop"});
  for(const id of [person,other]) decide(d,"attendance",{person:id,session:d.sessions[0].id,attendanceMode:"full"});
  compare(210,135);
  decide(d,"close",{start:0,weeks:4,resignVersion:1});
  assert.deepEqual(d.ledger.periods[0],original);
  const interrupted=demoRota(), s=book(interrupted,duty(3,parts,"Split"));
  decide(interrupted,"booking",{person,category:"Sick leave",rows:[
    {shift:s.id,day:3,absenceDay:4,start:900,end:960}]});
  assert.equal(report(interrupted)["Weekend worked"],120);
  assert.equal(interrupted.ledger.actuals[0].weekend,120);
  const night=demoRota();book(night,duty(6,[[1230,480]],"Night"));
  assert.equal(report(night)["Weekend worked"],690);
  const sunday=demoRota();book(sunday,duty(6,[[1230,1410],[60,480]],"Split"));
  assert.equal(report(sunday)["Weekend worked"],600);
});

test("MHR-113 editing a historical profile preserves its archived effective role and future role",()=>{
  const d=demoRota(),p=d.people[0],profile={...d.ledger.profiles[person],name:p.name,person};
  book(d,duty(0,[[450,870]],"Early"));
  decide(d,"target",{day:0,band:"Early",counts:{[rn]:1}});
  decide(d,"profile",{...profile,roleDay:7,role:"Support worker"});
  decide(d,"role",{id:rn,name:rn,archived:true});
  const history=structuredClone(d.ledger.roleDates);
  decide(d,"profile",{...profile,roleDay:0,role:rn,email:"new@example.invalid"});
  assert.equal(p.role,"Support worker");assert.deepEqual(d.ledger.roleDates,history);
  assert.equal(roleOn(d,p,0),rn);assert.equal(roleOn(d,p,7),"Support worker");
  assert.ok(!staffing(d,0).some(g=>g.day===0));
  assert.throws(()=>book(d,duty(1,[[450,870]],"Early")),/archived/);
  assert.throws(()=>decide(d,"profile",{...profile,roleDay:7,role:rn}),/active role/);
  publish(d);assert.equal(d.ledger.publications.at(-1).shiftRoles[d.shifts[0].id],rn);
});

test("MHR-114 factual five-minute attendance requires timing even when paid training rounds to zero",()=>{
  const d=demoRota();
  decide(d,"session",{day:0,mode:"direct",people:[person],credit:5,title:"Five minutes"});
  const id=d.sessions[0].id;
  book(d,duty(0,[[450,880]],"Early"));
  decide(d,"target",{day:0,band:"Early",counts:{[rn]:1}});
  attendance(d,id,"full");assert.throws(()=>decide(d,"close",{start:0,weeks:4}),/attendance start and finish/);
  attendance(d,id,"absent");assert.equal(report(d)["Care worked"],435);
  assert.ok(!staffing(d,0).some(g=>g.day===0));
  attendance(d,id,"partial",{attendStart:600,attendEnd:605});
  assert.deepEqual(staffing(d,0).filter(g=>g.day===0).map(g=>[g.start,g.end]),[[600,605]]);
  decide(d,"close",{start:0,weeks:4});
  const row=d.ledger.closed.report[0].rows[0];
  assert.deepEqual([row["Care worked"],row["Training paid"]],[420,0]);
});

test("MHR-115 saves, moves, copies and publications compare the sum of rounded assignments to weekly caps",()=>{
  for (const [finish,cap,allowed] of [[877,1275,true],[878,1290,false]]) {
    const d=demoRota();limit(d,{limit:cap});const make=day=>duty(day,[[450,finish]],"Early");
    book(d,make(0));book(d,make(1));const third=make(2);
    if (allowed) {
      book(d,third);publish(d);assert.equal(report(d)["Care worked"],1260);
    } else {
      assert.throws(()=>book(d,third),/21.5 hours/);
      const before=structuredClone(d.shifts);
      const source=book(d,make(-5));assert.throws(()=>validate(d,{...source,day:2}),/21.5 hours/);
      assert.throws(()=>decide(d,"copyWeek",{week:-1,to:0}),/21.5 hours/);
      assert.deepEqual(d.shifts,[...before,source]);
      d.shifts.push(third);assert.throws(()=>publish(d),/21.5 hours/);
      limit(d,{id:d.ledger.agreements[0].id,limit:cap,firm:false});publish(d);
      assert.ok(d.ledger.publications.at(-1).warnings.some(w=>!w.firm));
    }
  }
  const d=demoRota(),s=book(d,duty(0,[[450,870]],"Early"));
  decide(d,"actual",{id:s.id,category:"Sick leave",minutes:420,reason:"Whole shift"});
  limit(d,{maxShifts:1});book(d,duty(1,[[1230,480]],"Night"));publish(d);
  assert.throws(()=>book(d,duty(3,[[450,870]],"Early")),/1 shifts/);
  const split=demoRota();limit(split,{limit:15,maxShifts:1});
  book(split,duty(0,[[480,488],[600,608]],"Split"));publish(split);
  assert.equal(report(split)["Care worked"],15);
});

test("MHR-116 each signed-in person sees their own frozen row, even with duplicate names or a later rename",()=>{
  const d=demoRota(),[a,b]=d.people;
  a.name=b.name="Alex Sample";
  book(d,duty(0,[[450,870]],"Early",a.id));book(d,duty(0,[[840,1260]],"Late",b.id));publish(d);
  a.name="Alex Renamed";
  for (const [p,kind] of [[a,"Early"],[b,"Late"]]) {
    const rows=publishedWeek(d,0,undefined,p.id).groups.flatMap(g=>g.staff);
    assert.equal(rows.filter(r=>r.name==="Alex Sample").length,2);
    const own=rows.filter(r=>r.self);assert.equal(own.length,1);assert.equal(own[0].days[0][0].kind,kind);
    assert.ok(rows.every(r=>Object.keys(r).every(k=>["name","days","self"].includes(k))));
  }
});

test("MHR-117 exact course duration survives a title amendment and payroll rounds its attendance once",()=>{
  const d=demoRota(),fields={people:[person],day:0,mode:"direct",credit:20};
  decide(d,"session",{...fields,title:"Legacy course"});const id=d.sessions[0].id;
  attendance(d,id,"full");const records=structuredClone(d.ledger.attendance);
  decide(d,"session",{...fields,id,title:"Updated title"});
  assert.deepEqual(d.ledger.attendance,records);assert.equal(d.sessions[0].credit,20);
  assert.equal(report(d)["Training paid"],15);
});
