import assert from "node:assert/strict";
import test from "node:test";
import {demoRota} from "../seed.mjs";
import {applyDecision,dayAssignments,occupiedRanges,shiftLockedPeriod} from "../public/core.js";
import {rejectedShiftScope,recoverPayrollDuties} from "../public/audit-model.js";
import {publishedWeek} from "../published.mjs";

test("MHR-076 corrected whole absence reserves the recorded Night through a later payroll lock",()=>{
  for (const category of ["Sick leave","Compassionate leave"]) {
    const data=demoRota();
    const shift={id:"night",person:"MH001",kind:"Night",parts:[[1230,480]],day:61,credit:690,status:"Confirmed",rev:1};
    data.shifts.push(shift);
    const decide=(type,fields)=>applyDecision(data,{type,rev:data.ledger.rev,...fields},"demo.manager","2026-11-20T12:00:00Z");
    decide("actual",{id:shift.id,category:"Care worked",actualDay:62,start:1230,end:480,minutes:690,reason:"Observed duty"});
    const actual=data.ledger.actuals.find(a=>a.id===shift.id);
    const duty=structuredClone(actual.intervals);
    decide("actual",{id:shift.id,category,minutes:690,reason:"Fictional absence"});
    assert.deepEqual(actual.duties,duty);
    if (category==="Sick leave") delete actual.duties; // Reviewed payroll records have only beforeDeparture.
    assert.deepEqual(occupiedRanges(shift,actual).at(-1),duty[0]);
    assert.deepEqual(dayAssignments(data,63)[0].available,[]);
    decide("close",{start:9,weeks:13});
    assert.equal(shiftLockedPeriod(data,shift).start,9);
    const input={id:shift.id,reason:"Withdrawal"};
    assert.throws(()=>decide("withdraw",input),/locked/);
    assert.deepEqual(rejectedShiftScope(data,"decision",{...input,type:"withdraw"}).spans,[[61,63]]);
  }
});

test("MHR-076 historical audit recovery follows the current absence and stops at a broken chain",()=>{
  const intervals=[[7*1440+660,7*1440+900]];
  const old={id:"night",category:"Compassionate leave",wholeShiftAbsent:true};
  const ledger={actuals:[old]};
  const change=(before,after)=>({record:"night",type:"outcome",action:"actual",outcome:"completed",
    changes:{category:{before,after},intervals:{before:intervals,after:null}}});
  assert.equal(recoverPayrollDuties(ledger,[change("Care worked","Sick leave")]),0);
  const history=[change("Sick leave","Compassionate leave"),change("Care worked","Sick leave")];
  assert.equal(recoverPayrollDuties(ledger,history),1);
  assert.deepEqual(old.duties,intervals);
  assert.equal(recoverPayrollDuties(ledger,history),0);
});

test("MHR-077 revised issues date corrected whole sickness while a v11 issue retains its original cells",()=>{
  const data=demoRota(),person="MH001";
  const shift={id:"night",person,kind:"Night",parts:[[1230,480]],day:6,credit:690,status:"Confirmed",rev:1};
  data.shifts.push(shift);
  const decide=(type,fields)=>applyDecision(data,{type,rev:data.ledger.rev,...fields},"demo.manager","2026-11-20T12:00:00Z");
  decide("actual",{id:shift.id,category:"Care worked",actualDay:7,start:660,end:900,minutes:240,reason:"Observed duty"});
  decide("booking",{person,category:"Sick leave",rows:[{day:6,shift:shift.id,start:null,end:null}]});
  for (const week of [0,1]) decide("publish",{week,reason:"Fictional issue"});
  const name=data.people.find(p=>p.id===person).name;
  const cell=(week,day)=>publishedWeek(data,week).groups.flatMap(g=>g.staff).find(p=>p.name===name).days[day];
  assert.deepEqual(cell(0,6),[{kind:"Unavailable",time:"Mon 7 Dec 11:00–15:00 (4 h)"}]);
  assert.deepEqual(cell(1,0),[]);
  for (const issue of data.ledger.publications) issue.intervalsVersion=11;
  assert.deepEqual(cell(0,6),[{kind:"Unavailable",time:""}]);
  assert.deepEqual(cell(1,0),[]);
});
