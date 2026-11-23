import test from "node:test";
import assert from "node:assert/strict";
import {demoRota} from "../seed.mjs";
import {applyDecision,coverRanges,dayAssignments,handoverRow,payReport,ranges,shiftCredit,validate} from "../public/core.js";
import {visibleInWeek} from "../public/workforce.js";
import {rejectedShiftScope} from "../public/audit-model.js";

const person="MH001";
function change(data,type,fields) {
  applyDecision(data,{type,...fields,rev:data.ledger.rev},"fixture.manager","2026-11-19T10:00:00Z");
}
function shift(data,day,kind,parts,extra={}) {
  const s={id:crypto.randomUUID(),person,status:"Confirmed",rev:1,day,kind,parts,credit:shiftCredit(parts),...extra};
  validate(data,s);
  data.shifts.push(s);
  return s;
}
function total(data,week=0) {
  return handoverRow(payReport(data,1,undefined,week).find(p=>p.id===person).total);
}

test("MHR-048 new leave replaces every minute of a corrected Split, including care after midnight",()=>{
  const d=demoRota(),s=shift(d,6,"Split",[[1230,1410],[60,480]]);
  change(d,"actual",{id:s.id,actualDay:6,parts:[[1200,1410],[60,510]],minutes:660,
    category:"Care worked",extraPaid:60,extraReason:"Allowance",reason:"Extended work"});
  const original=structuredClone(d.ledger.actuals[0]);
  change(d,"booking",{week:0,weekMinutes:2100,category:"Compassionate leave",person});
  assert.deepEqual(dayAssignments(d,7)[0].available,[]);
  assert.equal(total(d)["Total hours"],2160);
  change(d,"booking",{id:d.ledger.bookings[0].id,rows:[]});
  assert.deepEqual(d.ledger.actuals[0],original);
  assert.equal(total(d)["Total hours"],720);
});

test("MHR-049 an allowance first approved during sickness survives cancellation when prior work was assumed",()=>{
  const d=demoRota(),s=shift(d,0,"Early",[[450,870]]);
  change(d,"actual",{id:s.id,category:"Sick leave",minutes:420,reason:"Shift sick"});
  change(d,"actual",{id:s.id,category:"Sick leave",minutes:420,extraPaid:30,extraReason:"Latest allowance",reason:"Pay review"});
  change(d,"clearSickness",{id:s.id,reason:"Attendance corrected"});
  assert.deepEqual(coverRanges(s,d.ledger.actuals[0]),[[450,870]]);
  assert.equal(d.ledger.actuals[0].extraReason,"Latest allowance");
  assert.equal(total(d)["Total hours"],450);
});

test("MHR-050 the selected second date must fit the clock times, order and 24-hour assignment span",()=>{
  const d=demoRota();
  for (const [parts,offset] of [
    [[[1230,1410],[60,480]],0], [[[450,630],[600,690]],0], [[[1230,1410],[60,1250]],1],
    [[[450,630],[840,990]],1], [[[1230,30],[15,480]],1]
  ]) assert.throws(()=>shift(d,6,"Split",parts,{secondDayOffset:offset}),/second interval/);
  const s=shift(d,6,"Split",[[1230,1410],[60,480]],{secondDayOffset:1});
  assert.deepEqual(ranges(s),[[9870,10050],[10140,10560]]);
  assert.deepEqual([total(d)["Care hours"],total(d,1)["Care hours"]],[600,0]);
  assert.throws(()=>change(d,"actual",{id:s.id,actualDay:6,parts:s.parts,secondDayOffset:0,
    minutes:600,category:"Care worked",reason:"Incorrect date"}),/second interval/);
  assert.doesNotThrow(()=>shift(d,0,"Split",[[450,630],[840,990]],{secondDayOffset:0}));
});

test("MHR-051 archived staff retain the corrected civil week without becoming available in later empty weeks",()=>{
  const d=demoRota(),s=shift(d,6,"Night",[[1230,0]]);
  change(d,"actual",{id:s.id,actualDay:7,start:480,end:540,minutes:60,category:"Care worked",reason:"Monday attendance"});
  change(d,"archiveStaff",{person,archived:true});
  const p=d.people.find(p=>p.id===person);
  assert.equal(visibleInWeek(d,p,1),true);
  assert.equal(visibleInWeek(d,p,2),false);
  assert.throws(()=>shift(d,8,"Early",[[450,870]]),/archived/);
  assert.deepEqual([total(d)["Care hours"],total(d,1)["Care hours"]],[60,0]);
});

test("MHR-052 attempted shifts retain original attendance dates and exclude intervening weeks and private text",()=>{
  const d=demoRota(),s=shift(d,34,"Night",[[1230,0]]);
  change(d,"actual",{id:s.id,actualDay:35,start:60,end:120,minutes:60,category:"Care worked",reason:"Private history"});
  const scope=rejectedShiftScope(d,"shift",{id:s.id,person:"MH002",day:76,parts:[[1230,1410],[60,480]],reason:"Private proposal"});
  assert.deepEqual(scope.spans,[[34,35],[76,77]]);
  assert.deepEqual(scope.people,[person,"MH002"]);
  assert.equal(scope.scope.proposed.person,"MH002");
  assert.ok(!JSON.stringify(scope).includes("Private"));
  assert.doesNotThrow(()=>rejectedShiftScope(d,"shift",{id:s.id,parts:[null]}));
});
