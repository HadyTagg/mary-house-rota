import test from "node:test";
import assert from "node:assert/strict";
import {demoRota} from "../seed.mjs";
import {auditSnapshot,auditChanges,auditCsv} from "../public/audit-model.js";
import {applyDecision} from "../public/core.js";

test("Audit projections retain the subject, diff, and group without copying private notes or secrets",()=>{
 const d=demoRota(),p=d.people[0].id;
 d.ledger.agreements=[{id:"F1",person:p,from:0,to:10,notes:"Private original",firm:false}];
 const old=auditSnapshot(d);
 Object.assign(d.ledger.agreements[0],{notes:"Private update",firm:true,password:"secret"});
 const events=auditChanges(old,auditSnapshot(d),"agreement","group");
 assert.equal(events.length,1);
 assert.deepEqual(events[0].changes,{firm:{before:false,after:true},notes:{changed:true}});
 assert.deepEqual(events[0].people,[p]);
 assert.ok(!JSON.stringify(events).includes("Private"));
 assert.ok(!auditCsv(events).includes("secret"));
});
test("Week copy preflights the destination, leaves an atomic result, and groups each copied person",()=>{
 const d=demoRota();
 d.shifts=d.people.slice(0,2).map((p,i)=>({id:"s"+i,person:p.id,day:0,kind:"Early",parts:[[450,870]],credit:420,status:"Confirmed",reason:"",rev:1}));
 const decision={type:"copyWeek",week:0,to:1,rev:d.ledger.rev};
 const before=auditSnapshot(d);
 applyDecision(d,decision,"fictional","2026-11-18T12:00:00Z");
 const events=auditChanges(before,auditSnapshot(d),"copyWeek","test-op");
 assert.deepEqual(events.map(e=>e.people[0]),d.people.slice(0,2).map(p=>p.id));
 assert.ok(events.every(e=>e.first===7&&e.operation==="test-op"));
 const snapshot=structuredClone(d);
 assert.throws(()=>applyDecision(d,{...decision,rev:d.ledger.rev},"fictional","2026-11-18T12:00:03Z"));
 assert.deepEqual(d,snapshot);
});
