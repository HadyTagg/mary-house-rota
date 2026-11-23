import test from "node:test";
import assert from "node:assert/strict";
import {emptyRota} from "../seed.mjs";
import {applyDecision,staffing,dayAssignments,periodReport,saveMetadata,validate,annualPickup,checkPickup,activeStaffing,actualGridDay} from "../public/core.js";
import {publishedWeek} from "../published.mjs";

function cmd(d,input) {
  applyDecision(d,{...input,rev:d.ledger.rev},"quinn.manager","2026-11-18T12:00:00Z");
}
function fixture() {
  const d=emptyRota();
  cmd(d,{type:"profile",name:"Bailey Test",sex:"Not recorded",role:"Registered nurse",payRef:"QA01",contract:420});
  return d;
}
function book(d,day=0,kind="Early",parts=[[450,870]],person=d.people[0].id,pickup=false) {
  const s={id:"fixture-"+d.shifts.length,person,day,kind,parts,credit:(parts[0][1]-parts[0][0]+1440)%1440,status:"Confirmed",rev:1};
  validate(d,s);checkPickup(d,s,pickup ? annualPickup(d,s) : undefined);saveMetadata(d,s,null,{}, "quinn.manager");d.shifts.push(s);return s;
}
const actual=(d,s,extra)=>cmd(d,{type:"actual",id:s.id,category:"Care worked",minutes:420,reason:"Fictional correction",...extra});
const pay=(d,w=0)=>periodReport(d,w,w+4)[0].total;
const close=(d,start=0)=>cmd(d,{type:"close",start,weeks:start+4});
const issue=d=>cmd(d,{type:"publish",week:0,reason:"Test issue"});
const leave=(d,s,category,start,end,id)=>cmd(d,{type:"booking",category,person:s.person,id,rows:[{day:s.day,shift:s.id,start,end}]});

test("MHR-013 restored work checks planned and explicit intervals; sign-off identifies both conflicting shifts",()=>{
 const d=fixture(),s=book(d);
 actual(d,s,{category:"Annual leave"});const second=book(d,0,"Early",[[450,870]],s.person,true);
 const previous=structuredClone(d);
 for(const extra of [{},{start:450,end:870}]) {
   assert.throws(()=>actual(d,s,extra),e=>[s.id,second.id].every(id=>e.message.includes(id)));
   assert.deepEqual(d,previous);
 }
 const broken=structuredClone(d);
 broken.ledger.actuals[0].category="Care worked";broken.ledger.actuals[0].wholeShiftAbsent=false;
 assert.throws(()=>close(broken),e=>[s.id,second.id].every(id=>e.message.includes(id)));
 assert.equal(pay(d)["Care worked"],420);assert.equal(pay(d)["Annual leave"],420);
 close(d);assert.equal(d.ledger.closed.report[0].total["Care worked"],420);
});

test("MHR-014 time off preserves the original role-review state at every stage",()=>{
 const d=fixture(),s=book(d);
 cmd(d,{type:"target",band:"Early",day:0,counts:{"Registered nurse":1}});
 cmd(d,{type:"profile",person:s.person,name:"Bailey Test",sex:"Not recorded",roleDay:0,role:"Support worker"});
 function gap(expected=[[450,870]]) {
   const counts=[];const gs=staffing(d,0,r=>counts.push(r)).filter(r=>r.day===0 && r.band==="Early");
   assert.deepEqual(gs.map(g=>[g.start,g.end]),expected);
   assert.ok(counts.filter(r=>r.day===0 && r.have===0).every(r=>r.counted.length===0));
 }
 gap();leave(d,s,"Annual leave",750,870);gap();
 const id=d.ledger.bookings[0].id;leave(d,s,"Annual leave",690,870,id);gap();
 cmd(d,{type:"booking",id,rows:[]});gap();
 leave(d,s,"Annual leave",750,870);close(d);gap();
 cmd(d,{type:"unlock",weeks:4,version:1,reason:"Test subsequent cover"});
 cmd(d,{type:"profile",name:"Ash Test",role:"Registered nurse",sex:"Not recorded",payRef:"QA02",contract:420});
 book(d,0,"Early",[[600,750]],d.people[1].id);gap([[450,600],[750,870]]);
});

test("MHR-015 both sickness routes preserve the worked interval, credit and cancellation",()=>{
 for (const route of ["booking","departure"]) {
   const d=fixture(),s=book(d);
   actual(d,s,{minutes:240,start:630,end:870,extraPaid:60,extraReason:"Agreed credit"});
   const prior=structuredClone(d.ledger.actuals[0]);
   if(route==="booking") leave(d,s,"Sick leave",750,870);
   else for(let i=0;i<2;i++) cmd(d,{type:"departure",id:s.id,finish:750,category:"Sick leave",worked:120,leave:120,reason:"Test"});
   const report=pay(d);
   assert.deepEqual([report["Care worked"],report["Sick leave"],report["Exceptional paid credit"]],[120,120,60]);
   assert.deepEqual(dayAssignments(d,0)[0].available,[[630,750]]);
   issue(d);assert.equal(publishedWeek(d,0).groups[0].staff[0].days[0][0].time,"10:30–12:30");
   cmd(d,route==="booking" ? {type:"booking",id:d.ledger.bookings[0].id,rows:[]} : {type:"clearSickness",id:s.id,reason:"Corrected"});
   assert.deepEqual(d.ledger.actuals[0],prior);
 }
});

test("MHR-016 overnight corrections require a civil date, check conflicts and locks and retain Night payroll week",()=>{
 const d=fixture(),night=book(d,6,"Night",[[1230,480]]);
 const input={minutes:60,start:480,end:540};
 assert.throws(()=>actual(d,night,input),/civil date/);
 const t=book(d,7,"Early",[[480,540]]);
 assert.throws(()=>actual(d,night,{...input,actualDay:7}),/Overlapping work/);
 cmd(d,{type:"withdraw",id:t.id,reason:"Test cancellation"});
 close(d,1);assert.throws(()=>actual(d,night,{...input,actualDay:7}),/locked/i);
 cmd(d,{type:"unlock",weeks:5,version:1,reason:"Test correction"});
 actual(d,night,{...input,actualDay:7});
 assert.deepEqual(dayAssignments(d,6)[0].available,[]);
 assert.deepEqual(dayAssignments(d,7)[0].available,[[7*1440+480,7*1440+540]]);
 assert.equal(actualGridDay(night,d.ledger.actuals[0]),7);
 assert.equal(pay(d)["Care worked"],60);assert.equal(pay(d,1)["Care worked"],0);
});

test("MHR-018 pending separate training blocks, absence releases and partial attendance protects the actual minutes",()=>{
 const d=fixture(),person=d.people[0].id;
 cmd(d,{type:"session",day:0,title:"Test learning",context:"separate",mode:"timed",start:540,end:600,people:[person]});
 const id=d.sessions[0].id;
 assert.throws(()=>book(d),/training/);
 cmd(d,{type:"attendance",session:id,person,attendanceMode:"partial",attendStart:555,attendEnd:585});
 assert.throws(()=>book(d,0,"Early",[[555,570]]),/training/);
 const before=book(d,0,"Early",[[540,555]]);
 cmd(d,{type:"withdraw",id:before.id,reason:"Use full Early"});
 cmd(d,{type:"attendance",session:id,person,attendanceMode:"absent"});book(d);
 assert.deepEqual(dayAssignments(d,0)[0].available,[[450,870]]);
 assert.deepEqual([pay(d)["Care worked"],pay(d)["Training paid"]],[420,0]);
});

test("MHR-020 current-day and cross-week carry-in retain their original Night and the visible interval",()=>{
 for(const day of [2,7]) {
   const d=fixture();cmd(d,{type:"target",day:day-1,band:"Night",counts:{"Registered nurse":1}});
   const gaps=activeStaffing(d,Math.floor(day/7),undefined,day).filter(g=>g.day===day);
   assert.deepEqual(gaps.map(g=>[g.shiftDay??g.day,g.start,g.end]),[[day-1,0,480],[day,1230,1920]]);
 }
});
