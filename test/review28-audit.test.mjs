import test from "node:test";
import assert from "node:assert/strict";
import {demoRota} from "../seed.mjs";
import {rejectedWorkforceScope} from "../public/audit-model.js";

test("MHR-151 a refused one-week contract covers the whole civil week, including weeks before the epoch",()=>{
  const d=demoRota();
  for (const week of [-1,0,1]) {
    const fields={type:"contract",person:"MH001",week};
    assert.deepEqual(rejectedWorkforceScope(d,{...fields,once:true}).spans,[[week*7,week*7+6]]);
    assert.deepEqual(rejectedWorkforceScope(d,{...fields,once:false}).spans,[[week*7,week*7]]);
  }
  assert.deepEqual(rejectedWorkforceScope(d,{type:"contract",week:null}),{});
});

test("MHR-151 a refused agreement move indexes original and proposed dates and excludes untouched dates",()=>{
  const d=demoRota();
  d.ledger.agreements=[{id:"A1",person:"MH001",from:35,to:38}];
  const change={type:"agreement",id:"A1",person:"MH001",from:7,to:9};
  assert.deepEqual(rejectedWorkforceScope(d,change),{type:"agreement",record:"A1",spans:[[7,9],[35,38]],first:7,last:38});
  assert.deepEqual(rejectedWorkforceScope(d,{...change,person:"MH002"}).spans,[[7,9]]);
  assert.deepEqual(rejectedWorkforceScope(d,{...change,from:32,to:35}).spans,[[32,38]]);
});
