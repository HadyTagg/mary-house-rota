import test from "node:test";
import assert from "node:assert/strict";
import {rejectedPayrollScope} from "../public/audit-model.js";

test("MHR-156 rejected handovers use the attempted period's inclusive civil dates",()=>{
  const ledger={periods:[{start:-2,weeks:2,version:1},{start:2,weeks:7,version:2}]};
  for (const change of [
    {type:"unlock",weeks:2,version:1},
    {type:"close",start:-2,weeks:2},
    {type:"payrollWindow",start:-2,length:4}
  ]) {
    assert.deepEqual(rejectedPayrollScope(ledger,change).spans,[[-14,13]]);
  }
  assert.deepEqual(rejectedPayrollScope(ledger,{type:"unlock",weeks:7,version:2}).spans,[[14,48]]);
  assert.deepEqual(rejectedPayrollScope(ledger,{type:"unlock",weeks:7,version:1}),{});
  assert.deepEqual(rejectedPayrollScope(ledger,{type:"payrollWindow",start:null,length:5}),{});
});
