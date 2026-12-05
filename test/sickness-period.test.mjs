import test from "node:test";
import assert from "node:assert/strict";
import {demoRota} from "../seed.mjs";
import {applyDecision,validate,periodReport,plannerWeekHours,workingPublication} from "../public/core.js";
import {publishedWeek} from "../published.mjs";
import {bookingRejection} from "../public/audit-model.js";
import {sicknessWeeks} from "../public/workforce.js";

const person="MH001";
function change(d,fields) {
  applyDecision(d,{...fields,rev:d.ledger.rev},"manager","2026-12-05T10:00:00Z");
}
function period(from,to,minutes,extra={}) {
  return {type:"booking",category:"Sick leave",person,...extra,
    sicknessPeriod:{from,to,credits:sicknessWeeks(from,to).map(({week},i)=>({week,minutes:minutes[i]}))}};
}
function shift(day,parts) {
  return {id:"test-duty",person,day,kind:"Custom",parts,credit:420,status:"Confirmed",rev:1};
}
function totals(d,start=0) {
  return periodReport(d,start,start+4,person).find(p=>p.id===person);
}

test("Unrostered sickness is credited once per week, reserves zero-hour dates and publishes privately",()=>{
  const d=demoRota();
  change(d,period(2,15,[420,2100,0],{absenceReason:"Private example"}));
  const bookings=d.ledger.bookings;
  assert.equal(new Set(bookings.map(b=>b.id)).size,3);
  assert.deepEqual(bookings.map(b=>[b.rows[0].day,b.rows.at(-1).day]),[[2,6],[7,13],[14,15]]);
  assert.deepEqual(totals(d).rows.map(r=>[r["Sick leave"],r["Care worked"]]),[[420,0],[2100,0],[0,0],[0,0]]);
  assert.deepEqual(totals(d).entries.map(r=>r.minutes),[420,2100,0]);
  assert.equal(plannerWeekHours(d,1).get(person).total,2100);
  change(d,{type:"publish",week:0,reason:"Availability"});
  const issued=publishedWeek(d,0),staff=issued.groups.flatMap(g=>g.staff).find(p=>p.name===d.people.find(p=>p.id===person).name);
  assert.deepEqual(staff.days.map(day=>day.map(c=>c.kind)),[[],[],...Array.from({length:5},()=>["Unavailable"])]);
  assert.doesNotMatch(JSON.stringify(issued),/Sick leave|Private example/);
  assert.throws(()=>validate(d,shift(13,[[1230,210]])),/Sick leave/);
  assert.throws(()=>validate(d,shift(15,[[450,870]])),/Sick leave/);
  assert.doesNotThrow(()=>validate(d,shift(16,[[450,870]])));
  assert.throws(()=>change(d,{type:"session",title:"Test",people:[person],day:14,mode:"direct",credit:60}),/off sick/);
  assert.throws(()=>change(d,{type:"booking",person,category:"Annual leave",rows:[{day:15,leave:120}]}),/sickness/i);
  change(d,{type:"booking",id:bookings[1].id,rows:[]});
  assert.equal(totals(d).total["Sick leave"],420);
  assert.equal(workingPublication(d,1).bookings.length,0);
});

test("Sickness periods reject overlaps and invalid hours without saving part of the request",()=>{
  const d=demoRota(),save=()=>change(d,period(7,18,[2100,450]));
  d.shifts.push(shift(6,[[1230,210]]));
  assert.throws(save,/confirmed shift/);
  d.shifts=[];
  change(d,{type:"session",title:"Medication",people:[person],day:16,mode:"timed",start:600,end:660});
  assert.throws(save,/Training on/);
  change(d,{type:"booking",category:"Annual leave",person,rows:[{day:12,leave:60}]});
  assert.throws(()=>change(d,period(4,13,[300,300])),/Leave is already/);
  assert.throws(()=>change(d,period(0,0,[1441])),/quarter hours/);
  assert.throws(()=>change(d,period(0,0,[12])),/quarter hours/);
  assert.throws(()=>change(d,period(0,366,[])),/366/);
  assert.equal(d.ledger.bookings.length,1);
  assert.deepEqual(bookingRejection(d,period(7,18,[2100,450])).spans,[[7,18]]);
});

test("Signing an earlier week preserves that snapshot while later sickness remains editable",()=>{
  const d=demoRota();
  change(d,period(26,32,[240,900]));
  const [first,second]=d.ledger.bookings;
  change(d,{type:"close",start:0,weeks:4});
  const snapshot=structuredClone(d.ledger.periods);
  assert.throws(()=>change(d,{type:"booking",id:first.id,rows:[]}),/locked|signed/i);
  assert.throws(()=>change(d,period(27,33,[60,240],{id:second.id})),/locked|signed/i);
  change(d,period(28,31,[600],{id:second.id}));
  assert.equal(totals(d,4).total["Sick leave"],600);
  assert.deepEqual(d.ledger.periods,snapshot);
  change(d,{type:"booking",id:second.id,rows:[]});
  assert.equal(totals(d,4).total["Sick leave"],0);
});
