import test from "node:test";
import assert from "node:assert/strict";
import {demoRota} from "../seed.mjs";
import {applyDecision, issueConflicts, shiftCredit, validate} from "../public/core.js";

const person = "MH001";
function decide(d, type, fields) {
  applyDecision(d, {type, rev:d.ledger.rev, ...fields}, "fictional.manager", "2026-11-28T12:00:00Z");
}
function agreement(d, fields) {
  decide(d,"agreement",{person,from:0,to:27,days:[0,1,2,3,4,5,6],kinds:["Night","Split"],
    firm:true,start:null,end:null,limit:null,maxShifts:null,notes:"",...fields});
}
function shift(day, kind, parts) {
  return {id:crypto.randomUUID(),person,day,kind,parts,credit:shiftCredit(parts),status:"Confirmed"};
}
const publish = (d,week) => decide(d,"publish",{week,reason:"Fictional issue"});

test("MHR-110 each Split duty uses its starting date for allocation, moving, copying and publication",()=>{
  const d=demoRota(), parts=[[1200,1320],[60,180]];
  const original=shift(-1,"Split",parts), proposed=shift(6,"Split",parts);
  validate(d,original); d.shifts.push(original);
  agreement(d,{from:7,start:540,end:1020});
  const warning=/Mon 7 Dec.*01:00–03:00.*09:00–17:00/;
  assert.throws(()=>validate(d,proposed),warning);
  assert.throws(()=>validate(d,{...original,day:6}),warning);
  assert.throws(()=>decide(d,"copyWeek",{week:-1,to:0}),warning);
  assert.deepEqual(d.shifts,[original]);
  const saved=demoRota(); validate(saved,proposed); saved.shifts.push(proposed);
  for(const w of [0,1]) publish(saved,w);
  const frozen=structuredClone(saved.ledger.publications);
  agreement(saved,{from:7,start:540,end:1020});
  for(const w of [0,1]) assert.throws(()=>publish(saved,w),warning);
  assert.deepEqual(saved.ledger.publications,frozen);
  agreement(saved,{id:saved.ledger.agreements[0].id,from:7,start:540,end:1020,firm:false});
  for(const w of [0,1]){
    publish(saved,w);
    const [advisory]=saved.ledger.publications.at(-1).warnings;
    assert.equal(advisory.firm,false); assert.match(advisory.text,warning);
  }
  const allowed=shift(6,"Split",[[1200,1320],[600,720]]);
  agreement(saved,{id:saved.ledger.agreements[0].id,from:7,start:540,end:1020});
  validate(saved,{...allowed,id:proposed.id}); saved.shifts=[allowed];
  for(const w of [0,1]) {publish(saved,w);assert.deepEqual(issueConflicts(saved,w),[]);}
});

test("MHR-110 agreements apply to duty starts, while an overnight assignment counts once in the starting week",()=>{
  const d=demoRota(), s=shift(6,"Split",[[1200,1320],[60,180]]);
  d.shifts.push(s);
  agreement(d,{days:[6],from:6,to:6,maxShifts:1,limit:240});
  agreement(d,{days:[0],from:7,to:7,maxShifts:0,limit:0});
  for(const w of [0,1]) assert.deepEqual(issueConflicts(d,w),[]);
  const continuous=shift(6,"Night",[[1230,480]]), night=demoRota(); night.shifts.push(continuous);
  agreement(night,{from:7,days:[],start:540,end:1020});
  assert.deepEqual(issueConflicts(night,1),[]);
  decide(night,"booking",{person,category:"Sick leave",rows:[{shift:continuous.id,day:6,absenceDay:7,start:180,end:240}]});
  agreement(night,{from:6,to:6,start:1200});
  for(const w of [0,1]) assert.deepEqual(issueConflicts(night,w),[]);
});

test("MHR-111 independently enforce earliest start and latest finish on save and issue, including midnight",()=>{
  for(const [start,end,times,expected] of [
    [1200,null,[1230,480],null],[null,480,[1230,480],null],[1200,480,[1230,480],null],
    [1200,null,[1199,480],/earliest start is 20:00/],[null,480,[1230,481],/latest finish is 08:00/],
    [null,0,[1200,0],null],[null,0,[1200,1],/latest finish is 00:00/],
    [0,480,[0,480],null],[0,480,[1439,480],/00:00–08:00/],
  ]){
    const d=demoRota(), s=shift(6,"Night",[times]);agreement(d,{start,end});
    if(expected)assert.throws(()=>validate(d,s),expected);else validate(d,s);
    d.shifts.push(s);
    if(expected)assert.throws(()=>publish(d,0),expected);else publish(d,0);
  }
});
