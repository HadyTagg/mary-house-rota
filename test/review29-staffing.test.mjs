import assert from "node:assert/strict";
import test from "node:test";
import {demoRota} from "../seed.mjs";
import {applyDecision,actualGridDay,coverRanges,payReport,validate} from "../public/core.js";
import {publishedWeek} from "../published.mjs";

const person="MH001", sunday=27, monday=28;
function fixture(confirmed,finish) {
  const data=demoRota();
  const shift={id:"sunday-night",rev:1,day:sunday,kind:"Night",person,status:"Confirmed",parts:[[1230,480]],credit:690};
  validate(data,shift);
  data.shifts.push(shift);
  const change=(type,fields)=>applyDecision(data,{type,rev:data.ledger.rev,...fields},"fixture.manager","2026-11-29T12:00:00Z");
  if (confirmed) change("actual",{id:shift.id,actualDay:sunday,category:"Care worked",start:1230,end:480,minutes:690,reason:"Confirmed planned attendance"});
  change("booking",{person,category:"Compassionate leave",rows:[{day:sunday,shift:shift.id,start:1230,end:finish,useDutyTimes:true}]});
  change("publish",{week:3,reason:"Fictional Sunday"});
  change("publish",{week:4,reason:"Fictional Monday"});
  return {data,shift};
}
function cell(data,week,day) {
  return publishedWeek(data,week).groups.flatMap(g=>g.staff).find(p=>p.name==="Orla Fenwick").days[day];
}

test("MHR-155 the first working minute determines the remaining Night duty’s grid date after leave",()=>{
  for (const confirmed of [false,true]) {
    for (const [finish,date] of [[1439,sunday],[0,monday],[1,monday],[120,monday],[479,monday]]) {
      const {data,shift}=fixture(confirmed,finish);
      const record=data.ledger.actuals[0];
      assert.equal(actualGridDay(shift,record),date);
      assert.deepEqual(coverRanges(shift,record),[[date*1440+finish,monday*1440+480]]);
      if (date===monday) {
        assert.equal(cell(data,3,6)[0].kind,"Unavailable");
        assert.equal(cell(data,4,0)[0].kind,"Night");
      } else {
        assert.equal(cell(data,3,6)[0].kind,"Night");
        assert.deepEqual(cell(data,4,0),[]);
      }
      if (finish===120) {
        assert.deepEqual(cell(data,3,6),[{kind:"Unavailable",time:"20:30–02:00 next day"}]);
        assert.deepEqual(cell(data,4,0),[{kind:"Night",time:"02:00–08:00"}]);
        const row=payReport(data,4)[0].total;
        assert.equal(row["Care worked"],360);
        assert.equal(row["Compassionate leave"],330);
        const old=structuredClone(data);
        for (const issue of old.ledger.publications) issue.intervalsVersion=15;
        assert.deepEqual(cell(old,3,6),confirmed ? [{kind:"Unavailable",time:"20:30–02:00"}] : [{kind:"Night",time:"02:00–08:00"}]);
        assert.deepEqual(cell(old,4,0),confirmed ? cell(data,4,0) : []);
      }
    }
  }
});
