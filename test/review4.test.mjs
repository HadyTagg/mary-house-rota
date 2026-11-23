import test from "node:test";
import assert from "node:assert/strict";
import {emptyRota} from "../seed.mjs";
import {applyDecision,validate,saveMetadata,existingOperation,periodReport,handoverRow,staffing,
  dayAssignments,learningActivities,trainingToReconcile,shiftCredit} from "../public/core.js";
import {publishedWeek} from "../published.mjs";
import {auditSnapshot,auditChanges,auditSpans,rejectedBookingScope,auditCsv} from "../public/audit-model.js";

const pid="MH-2", role="Registered nurse", actor="quinn.manager";
function decide(d,type,fields) {applyDecision(d,{...fields,type,rev:d.ledger.rev},actor,"2026-11-19T10:00:00Z");}
function fixture() {
  const d=emptyRota();
  decide(d,"profile",{name:"Robin Example",role,sex:"Not recorded",payRef:"FICT01",contract:420});
  return d;
}
function shift(d,day,kind,parts) {
  const a={id:crypto.randomUUID(),person:pid,status:"Confirmed",kind,parts,day,credit:shiftCredit(parts),rev:1};
  validate(d,a);saveMetadata(d,a,null,{},actor);d.shifts.push(a);return a;
}
function actual(d,a,start,end,extra={}) {
  decide(d,"actual",{id:a.id,start,end,minutes:(end-start+1440)%1440,category:"Care worked",reason:"Fictional correction",...extra});
}
function session(d,day,fields={}) {
  decide(d,"session",{day,mode:"direct",title:"Example workshop",credit:120,people:[pid],...fields});
  return d.sessions.at(-1).id;
}
function attend(d,id,mode,fields={}) {decide(d,"attendance",{session:id,person:pid,attendanceMode:mode,...fields});}
function figures(d) {
  const row=handoverRow(periodReport(d,0,4)[0].total);
  return ["Care hours","Training hours","Total hours","Weekend hours"].map(k=>row[k]);
}

test("MHR-030 actual overnight extensions require direct training times; separate learning earns its full duration",()=>{
  for(const outside of [false,true]) {
    const d=fixture(),s=shift(d,6,"Custom",[[1200,1380]]);
    const id=session(d,7);attend(d,id,"full");actual(d,s,1200,120);
    assert.equal(trainingToReconcile(d,0,4)[0].session,id);
    assert.throws(()=>decide(d,"close",{start:0,weeks:4}),/times/);
    assert.throws(()=>session(d,7),/start and finish/);
    attend(d,id,"partial",{attendStart:outside?180:0,attendEnd:outside?300:120});
    assert.deepEqual(figures(d),outside?[360,120,480,360]:[240,120,360,240]);
    decide(d,"close",{start:0,weeks:4});
    assert.deepEqual(handoverRow(d.ledger.closed.report[0].total),handoverRow(periodReport(d,0,4)[0].total));
  }
});

test("MHR-031 absent direct training releases care independently of its approved payment",()=>{
  for (const paid of [0,60]) {
    const d=fixture(),id=session(d,0,{credit:60});
    attend(d,id,"absent",{paid,reason:paid?"Approved payment":""});
    shift(d,0,"Early",[[450,870]]);
    assert.deepEqual(dayAssignments(d,0)[0].available,[[450,870]]);
    assert.deepEqual(figures(d),[420,paid,420+paid,0]);
    decide(d,"close",{start:0,weeks:4});
    assert.equal(d.ledger.closed.report[0].total["Training attended"],0);
    assert.equal(d.ledger.closed.report[0].total["Training paid"],paid);
  }
});

test("MHR-032 Monday shortfall and Saturday payroll use effective and originating dates respectively",()=>{
  const d=fixture(),s=shift(d,5,"Night",[[1230,480]]);
  decide(d,"target",{day:6,band:"Night",counts:{[role]:1}});
  for(const end of [480,360]) {
    actual(d,s,1230,end,{actualDay:6});
    for(const week of [0,1]) {
      const gaps=staffing(d,week).filter(g=>g.band==="Night" && (g.shiftDay??g.day)===6);
      assert.deepEqual(gaps.map(g=>[g.day,g.start,g.end]),end===480?[]:[[7,360,480]]);
    }
    assert.deepEqual(dayAssignments(d,7)[0].available,[[10080,10080+end]]);
    const [w0,w1]=periodReport(d,0,4)[0].rows;
    assert.equal(w0["Care worked"],210+end);assert.equal(w1["Care worked"],0);
  }
});

test("MHR-033 Friday Custom and Split premium follows actual times; named Early keeps its rule",()=>{
  for(const kind of ["Custom","Split","Early"]) {
    const d=fixture(),s=shift(d,4,kind,kind==="Split"?[[480,600],[615,720]]:[[480,720]]);
    for(const [start,end,weekend] of [[900,1140,240],[780,960,120],[480,720,0]]) {
      actual(d,s,start,end);
      assert.equal(figures(d)[3],kind==="Early"?0:weekend);
      assert.equal(d.ledger.actuals[0].weekend,kind==="Early"?0:weekend);
    }
  }
  const d=fixture();
  decide(d,"shiftTimes",{day:4,times:{Early:[450,870],Late:[900,1260],"Long day":[450,1260],Night:[1230,480]}});
  shift(d,4,"Split",[[840,930],[960,1020]]);
  assert.deepEqual(figures(d),[150,0,150,90]);
});

test("MHR-034 an edit receipt binds the assignment, revision, actor and payload",()=>{
  const d=fixture(),s=shift(d,0,"Early",[[450,870]]);
  const input={...s,parts:[[450,900]],operation:crypto.randomUUID()};
  saveMetadata(d,{...input,rev:2},s,input,actor);
  assert.deepEqual(existingOperation(d.ledger,input,actor),{id:s.id,rev:2});
  for(const change of [{id:"another"},{rev:2},{parts:[[450,930]]}])
    assert.throws(()=>existingOperation(d.ledger,{...input,...change},actor),/different booking/);
  assert.throws(()=>existingOperation(d.ledger,input,"another.manager"),/different booking/);
});

test("MHR-035 issued training titles freeze while retained original-date attendance follows the current title",()=>{
  const d=fixture(),opts={mode:"timed",start:540,end:600,context:"separate"};
  const id=session(d,0,opts);attend(d,id,"full",{paid:90,reason:"Fictional allowance"});
  const issue=()=>decide(d,"publish",{week:0,reason:"Fictional issue"});
  issue();const first=structuredClone(d.ledger.publications[0]);
  session(d,0,{...opts,id,title:"Corrected workshop"});issue();
  assert.equal(publishedWeek(d,0).groups[0].staff[0].days[0][0].title,"Corrected workshop");
  session(d,2,{...opts,id,title:"Moved workshop"});
  attend(d,id,"full",{keepDate:true,paid:90,reason:"Fictional allowance"});
  const a=learningActivities(d)[0],record=d.ledger.attendance[id+"-"+pid];
  assert.deepEqual([a.title,a.day,a.context,a.start,a.end],["Moved workshop",0,"separate",540,600]);
  assert.deepEqual([record.event.title,record.day,record.paid,record.history.length],["Example workshop",0,90,1]);
  issue();assert.deepEqual(d.ledger.publications[0],first);assert.equal(first.sessions[0].title,"Example workshop");
});

test("MHR-036 blocked booking scope uses actual civil dates and only public references",()=>{
  const s={id:"night-ref",day:6,parts:[[1230,480]]};
  const scope=rejectedBookingScope([{shift:s.id,day:6,start:240,end:480,notes:"private"}],[s]);
  assert.deepEqual(scope,{record:s.id,scope:{shifts:[s.id]},spans:[[7,7]],first:7,last:7});
});

test("MHR-037 new and historical single-week contract changes cover exactly Monday through Sunday",()=>{
  const d=fixture();const before=auditSnapshot(d);
  decide(d,"contract",{person:pid,week:0,once:true,pattern:[600]});
  const [e]=auditChanges(before,auditSnapshot(d),"contract","example");
  assert.deepEqual([e.first,e.last,e.spans],[0,6,[[0,6]]]);
  const old={...e,last:0,spans:[[0,0]],changes:{pattern:{before:[550],after:[600]}}};
  assert.deepEqual(auditSpans(old),[[0,6]]);assert.deepEqual(old.spans,[[0,0]]);
  assert.deepEqual(auditSpans({...old,record:pid+"/0/false"}),[[0,0]]);
});

test("MHR-038 a private exceptional-credit reason change has its own staff-linked outcome",()=>{
  const d=fixture(),s=shift(d,0,"Early",[[450,870]]);
  actual(d,s,450,870,{extraPaid:60,extraReason:"Private A"});const before=auditSnapshot(d);
  actual(d,s,450,870,{extraPaid:60,extraReason:"Private B"});
  const events=auditChanges(before,auditSnapshot(d),"actual","example");
  assert.equal(events.length,1);
  assert.deepEqual([events[0].type,events[0].record,events[0].people,events[0].changes],["outcome",s.id,[pid],{extraReason:{changed:true}}]);
  assert.doesNotMatch(auditCsv(events),/Private [AB]/);
  assert.equal(figures(d)[2],480);
});

test("MHR-039 CSV retains stable person IDs, multiple names and empty legacy attribution",()=>{
  const csv=auditCsv([{people:["MH006","MH007"],names:['Morgan "Test"',"Morgan Test"]},{action:"Legacy",names:["Morgan Test"]}]);
  const [header,group,legacy]=csv.split("\r\n");
  assert.match(header,/"people","names"/);assert.match(group,/MH006.*MH007/);
  assert.match(group,/"",/);assert.doesNotMatch(legacy,/MH00[67]/);assert.match(legacy,/Morgan Test/);
});
