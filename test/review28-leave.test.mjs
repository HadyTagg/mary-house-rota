import assert from "node:assert/strict";
import test from "node:test";
import {demoRota} from "../seed.mjs";
import {applyDecision,gridAbsenceRanges,payReport,validate} from "../public/core.js";
import {publishedWeek} from "../published.mjs";

const person="MH001", sunday=27, monday=28;
function fixture() {
  const data=demoRota();
  const shift={id:"sunday-night",rev:1,day:sunday,kind:"Night",person,status:"Confirmed",parts:[[1230,480]],credit:690};
  validate(data,shift);
  data.shifts.push(shift);
  return {data,shift};
}
function decide(data,type,fields) {
  applyDecision(data,{type,...fields,rev:data.ledger.rev},"fixture.manager","2026-11-29T12:00:00Z");
}
function publishedCell(data,week,index) {
  return publishedWeek(data,week).groups.flatMap(group=>group.staff).find(p=>p.name==="Orla Fenwick").days[index];
}

test("MHR-152 dated unavailable time on a rostered Night matches explicitly confirmed attendance",()=>{
  for (const confirmed of [false,true]) {
    for (const [day,start,end] of [[sunday,1439,1],[monday,0,1],[monday,120,240]]) {
      const {data,shift}=fixture();
      if (confirmed) decide(data,"actual",{id:shift.id,actualDay:sunday,category:"Care worked",start:1230,end:480,minutes:690,reason:"Confirm allocated hours"});
      decide(data,"booking",{person,category:"Compassionate leave",rows:[{day,shift:shift.id,start,end,useDutyTimes:true}]});
      const actual=data.ledger.actuals[0];
      const absenceDay=Math.floor(actual.absence.span[0]/1440);
      assert.deepEqual(gridAbsenceRanges(shift,actual),absenceDay===monday ? [actual.absence.span] : []);
      decide(data,"publish",{week:4,reason:"Fictional review"});
      const markers=publishedCell(data,4,0);
      assert.deepEqual(markers,[]);
      decide(data,"publish",{week:3,reason:"Check rostered date"});
      const card=publishedCell(data,3,6)[0];
      assert.match(card.time,/Unavailable/);
      if (start===120) {
        assert.match(card.time,/Mon 28 Dec 02:00–04:00 \(2 h\)/);
        assert.equal(payReport(data,4)[0].total["Care worked"],570);
        assert.equal(payReport(data,4)[0].total["Compassionate leave"],120);
      }
      const old=structuredClone(data);
      old.ledger.publications[0].intervalsVersion=14;
      assert.deepEqual(publishedCell(old,4,0),confirmed && absenceDay===monday ? [{kind:"Unavailable",time:start===0 ? "00:00–00:01" : "02:00–04:00"}] : []);
      decide(data,"booking",{id:data.ledger.bookings[0].id,rows:[]});
      decide(data,"publish",{week:4,reason:"After cancellation"});
      assert.deepEqual(publishedCell(data,4,0),[]);
      assert.equal(payReport(data,4)[0].total["Care worked"],690);
    }
  }
});

test("MHR-152 stored issues retain corrected whole-shift sickness under both entry routes",()=>{
  for (const route of ["Payroll","Planner"]) {
    const {data,shift}=fixture();
    decide(data,"actual",{id:shift.id,actualDay:monday,category:"Care worked",start:660,end:900,minutes:240,reason:"Monday duty"});
    if (route==="Payroll") decide(data,"actual",{id:shift.id,category:"Sick leave",minutes:690,reason:"Whole duty"});
    else decide(data,"booking",{person,category:"Sick leave",rows:[{day:sunday,shift:shift.id,start:null,end:null}]});
    decide(data,"publish",{week:3,reason:"Source week"});
    decide(data,"publish",{week:4,reason:"Duty week"});
    const frozen=structuredClone(data);
    frozen.ledger.publications.forEach(issue=>{issue.intervalsVersion=14;});
    assert.deepEqual(publishedCell(data,3,6),[{kind:"Unavailable",time:"Mon 28 Dec 11:00–15:00 (4 h)"}]);
    assert.deepEqual(publishedCell(data,4,0),[]);
    assert.deepEqual(publishedCell(frozen,3,6),[]);
    assert.deepEqual(publishedCell(frozen,4,0),[{kind:"Unavailable",time:"11:00–15:00"}]);
    assert.equal(payReport(data,4)[0].total["Sick leave"],690);
  }
});
