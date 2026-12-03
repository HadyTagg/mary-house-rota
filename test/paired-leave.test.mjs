import test from "node:test";
import assert from "node:assert/strict";
import {demoRota} from "../seed.mjs";
import {applyDecision,coverRanges,absentRanges,payReport,plannerWeekHours,workingPublication,alignLeaveAttendance} from "../public/core.js";
import {datedLeaveRows,leaveDutyOn} from "../public/workforce.js";
import {publishedWeek} from "../public/published-planner.js";

function scenario(parts=[[450,1260]],day=0) {
  const d=demoRota(), person="MH001", id="mixed";
  const s={id,person,day,kind:"Long day",parts,credit:parts.reduce((n,[a,b])=>n+(b-a+1440)%1440,0),rev:1,status:"Confirmed"};
  d.shifts.push(s);
  const change=(type,fields)=>applyDecision(d,{type,...fields,rev:d.ledger.rev},"manager","2026-11-30T21:00:00Z");
  const book=(category,start,end,fields={})=>change("booking",{person,category,rows:[{day,shift:id,start,end,useDutyTimes:true}],...fields});
  const record=()=>d.ledger.actuals.find(a=>a.id===id);
  const booking=category=>d.ledger.bookings.find(b=>b.category===category);
  return {d,s,person,id,change,book,record,booking};
}

for (const order of ["sickness first","annual first","payroll sickness first"]) {
  test("08:00 annual leave, training and 14:15 sickness · "+order,()=>{
    const {d,s,person,id,change,book,record,booking}=scenario();
    change("session",{people:[person],day:0,title:"Suctioning",mode:"timed",context:"auto",start:540,end:720});
    change("attendance",{session:d.sessions.at(-1).id,person,attendanceMode:"missed",attendStart:570,attendEnd:720});
    const annual=()=>book("Annual leave",480,510);
    const sick=()=>book("Sick leave",855,1260,{absenceReason:"Private reason"});
    if (order==="annual first") {annual(); sick();}
    else {
      if (order==="payroll sickness first") change("departure",{id,finish:855,worked:405,leave:405,category:"Sick leave",reason:"Recorded departure",absenceReason:"Private reason"});
      else sick();
      assert.equal(leaveDutyOn(s,record(),0)[0][0],450);
      annual();
    }
    assert.deepEqual(coverRanges(s,record()),[[450,480],[510,855]]);
    assert.deepEqual(absentRanges(s,record()),[[480,510],[855,1260]]);
    const week=payReport(d,1).find(p=>p.id===person).rows[0];
    assert.deepEqual(["Care worked","Training paid","Sick leave","Annual leave","Hours towards contract"].map(k=>week[k]),[195,150,405,30,345]);
    assert.equal(plannerWeekHours(d,0).get(person).total,780);
    assert.equal(alignLeaveAttendance(d.ledger,d.shifts),0);
    const snapshot=workingPublication(d,0);d.ledger.publications.push({...snapshot,version:1});
    const published=JSON.stringify(publishedWeek(d,0,undefined,null,true));
    for (const privateLabel of ["Private reason","Annual leave","Sick leave"]) assert.ok(!published.includes(privateLabel));
    for (const time of ["08:00–08:30","14:15–21:00"]) assert.ok(published.includes(time),time);
    const aid=booking("Annual leave").id;
    const before=structuredClone(d);
    assert.throws(()=>book("Annual leave",840,870,{id:aid}),/overlaps sick leave/);
    assert.deepEqual(d,before);
    book("Annual leave",480,525,{id:aid});
    assert.equal(payReport(d,1).find(p=>p.id===person).rows[0]["Annual leave"],45);
    if (order==="sickness first") {
      book("Annual leave",null,null,{id:aid,rows:[]});
      assert.deepEqual(coverRanges(s,record()),[[450,855]]);
      assert.equal(record().absence.minutes,405);
    } else {
      if (order==="annual first") book("Sick leave",null,null,{id:booking("Sick leave").id,rows:[]});
      else change("clearSickness",{id,reason:"Corrected"});
      assert.deepEqual(coverRanges(s,record()),[[450,480],[525,1260]]);
      assert.equal(record().absence.category,"Annual leave");
    }
  });
}
test("annual hours only keep cover and sickness; timed overnight leave uses the civil date",()=>{
  const {d,s,id,person,change,record,book}=scenario([[1200,480]],6);
  book("Sick leave",360,480,{rows:[{day:6,shift:id,absenceDay:7,start:360,end:480,departure:true}]});
  const old=structuredClone(record());
  change("booking",{person,category:"Annual leave",rows:[{day:7,creditShift:id,leave:30}]});
  assert.deepEqual(record(),old);
  const credit=d.ledger.bookings.find(b=>b.category==="Annual leave");
  change("booking",{id:credit.id,rows:[{day:7,shift:id,start:60,end:90,useDutyTimes:true}]});
  const base=7*1440;
  assert.deepEqual(absentRanges(s,record()),[[base+60,base+90],[base+360,base+480]]);
  assert.equal(datedLeaveRows(d.ledger.bookings.at(-1),new Map([[id,record()]]))[0].day,7);
  assert.deepEqual(payReport(d,2).find(p=>p.id===person).rows.map(w=>w["Annual leave"]),[30,0]);
});

test("touching intervals round once and cancelling either booking restores its own credit",()=>{
  for (const cancelAnnual of [true,false]) {
    const {d,s,person,id,change,book,record,booking}=scenario();
    change("actual",{id,category:"Care worked",start:485,end:1260,minutes:780,extraPaid:15,extraReason:"Handover",reason:"Later arrival"});
    book("Sick leave",851,1260,{rows:[{day:0,shift:id,absenceDay:0,start:851,end:1260}]});
    assert.throws(()=>book("Annual leave",480,500),/within the selected duty/);
    book("Annual leave",843,851);
    assert.deepEqual(coverRanges(s,record()),[[485,843]]);
    const week=payReport(d,1).find(p=>p.id===person).rows[0];
    assert.equal(week["Care worked"]+week["Sick leave"]+week["Annual leave"],780);
    assert.equal(week["Exceptional paid credit"],15);
    const cat=cancelAnnual ? "Annual leave" : "Sick leave";
    book(cat,null,null,{id:booking(cat).id,rows:[]});
    assert.deepEqual(coverRanges(s,record()),cancelAnnual ? [[485,851]] : [[485,843],[851,1260]]);
    assert.equal(record().extraPaid,15);
  }
});

test("locked and withdrawn shifts retain the history of both bookings",()=>{
  const {d,id,change,book,booking}=scenario();
  book("Annual leave",480,510);book("Sick leave",855,1260);
  change("close",{start:0,weeks:4});
  const locked=structuredClone(d);
  assert.throws(()=>book("Annual leave",null,null,{id:booking("Annual leave").id,rows:[]}),/locked/i);
  assert.deepEqual(d,locked);
  change("unlock",{weeks:4,version:1,reason:"Correct rota"});
  change("withdraw",{id,shiftRev:1,reason:"Remove test duty"});
  assert.equal(d.ledger.bookings.length,0);
  assert.deepEqual(d.ledger.withdrawn[id].bookings.map(b=>b.category).sort(),["Annual leave","Sick leave"]);
});
