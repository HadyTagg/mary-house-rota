import test from "node:test";
import assert from "node:assert/strict";
import {demoRota} from "../seed.mjs";
import {
  applyDecision, handoverRow, initialLedger, payReport, plannerWeekHours,
  projectActualAttendance, shiftCredit, upgradeLedger, workedEntries,
} from "../public/core.js";
import {datedLeaveRows} from "../public/workforce.js";

function decide(data, type, fields) {
  applyDecision(data, {type, ...fields, rev:data.ledger.rev}, "fixture.manager", "2026-12-01T12:00:00Z");
}

test("Friday weekend credit agrees from the initial ledger through review, upgrade and sign-off", () => {
  for (const [kind, parts, weekend] of [
    ["Long day", [[450, 1260]], 420],
    ["Custom", [[825, 856]], 15],
    ["Split", [[830, 845], [900, 904]], 15],
    ["Early", [[450, 870]], 0],
  ]) {
    const data = demoRota();
    const shift = {id:"anc-friday", person:"MH001", day:4, kind, parts,
      credit:shiftCredit(parts), rev:1, status:"Confirmed"};
    data.shifts.push(shift);
    data.ledger = initialLedger(data);
    const record = data.ledger.actuals[0];
    assert.equal(record.weekend, weekend);
    data.ledger.payRules = 1;
    record.weekend = -1;
    upgradeLedger(data.ledger, data.shifts);
    assert.equal(record.weekend, weekend);
    data.ledger.actuals = [];
    assert.equal(workedEntries(data).get(shift.id).weekend, weekend);
    const attendance = {id:shift.id, category:"Care worked", minutes:shift.credit, reason:"Confirmed duty"};
    assert.equal(projectActualAttendance(data, shift, null, attendance).weekend, weekend);
    decide(data, "actual", attendance);
    assert.equal(data.ledger.actuals[0].weekend, weekend);
    const expected = handoverRow(payReport(data, 4)[0].rows[0]);
    assert.equal(expected["Weekend hours"], weekend);
    assert.equal(plannerWeekHours(data, 0).get(shift.person).total, expected["Total hours"]);
    decide(data, "close", {start:0, weeks:4});
    assert.deepEqual(handoverRow(data.ledger.closed.report[0].rows[0]), expected);
  }
});

test("older linked leave shows the same rounded balance in the Leave list, planner and payroll", () => {
  const data = demoRota();
  const person = "MH001";
  const shift = {id:"older", person, day:0, kind:"Early", parts:[[421,848]], credit:427, rev:1, status:"Confirmed"};
  const booking = {id:"leave", person, category:"Annual leave", rows:[{shift:shift.id, day:0, leave:209}]};
  const record = {id:shift.id, person, day:0, booking:booking.id, category:"Care worked", minutes:218,
    absence:{category:booking.category, minutes:209, span:[639,848]}};
  data.shifts.push(shift);
  data.ledger.bookings = [booking];
  data.ledger.actuals = [record];
  const entries = workedEntries(data);
  const row = handoverRow(payReport(data, 1, entries)[0].total);
  assert.equal(row["Care hours"], 225);
  assert.equal(row["Annual leave"], 195);
  assert.equal(datedLeaveRows(booking, entries)[0].leave, row["Annual leave"]);
  assert.equal(plannerWeekHours(data, 0, entries).get(person).total, 420);
  assert.equal(booking.rows[0].leave, 209);
});

test("duration-only training on Monday uses the same payroll week and weekend credit in either shift order", () => {
  const data = demoRota();
  const person = "MH001";
  const shift = (id, day, kind, parts) => ({id, day, person, kind, parts,
    credit:shiftCredit(parts), status:"Confirmed", rev:1});
  const sunday = shift("sunday", 6, "Night", [[1200,480]]);
  const monday = shift("monday", 7, "Early", [[480,540]]);
  const course = {id:"old", title:"Briefing", day:7, start:420, end:540, credit:120, people:[person], context:"on"};
  data.sessions.push(course);
  data.ledger.attendance["old-"+person] = {attended:30, paid:30, day:7};
  for (const shifts of [[monday,sunday], [sunday,monday]]) {
    data.shifts = shifts;
    const weeks = payReport(data,2)[0].rows.map(handoverRow);
    assert.deepEqual(weeks.map(r => [r["Care hours"],r["Weekend hours"],r["Training hours"]]),
      [[690,690,0],[60,0,30]]);
    for (const [week,row] of weeks.entries()) {
      assert.equal(plannerWeekHours(data,week).get(person).total, row["Total hours"]);
      assert.deepEqual(handoverRow(payReport(data,1,undefined,week)[0].total), row);
    }
  }
});

test("a duration-only record uses its recorded credit when rounded full and partial attendance look alike", () => {
  const data = demoRota();
  const person = "MH001";
  data.shifts = [{id:"duty", day:4, kind:"Late", person, parts:[[840,863]], credit:30, status:"Confirmed", rev:1}];
  data.sessions = [{id:"old", day:4, title:"Briefing", start:840, end:862, credit:22, people:[person], context:"on"}];
  data.ledger.attendance["old-"+person] = {attended:15, paid:15};
  const row = handoverRow(payReport(data,1)[0].total);
  assert.deepEqual([row["Care hours"],row["Weekend hours"],row["Training hours"]],[15,15,15]);
  assert.equal(plannerWeekHours(data,0).get(person).total, 30);
});

test("London civil dates, navigation and exclusive midnight agree before the epoch and across DST", async () => {
  const {londonDay, dayFromDateInput, isoDay, weekOfDay, dayOfWeek, lastDutyDay, weekFromQuery, currentWeek} =
    await import("../public/rota-time.js");
  for (const [stamp, day] of [
    ["2026-11-29T23:59:59Z",-1], ["2026-11-30T00:00:00Z",0],
    ["2027-07-04T22:59:59Z",216], ["2027-07-04T23:00:00Z",217],
  ]) {
    assert.equal(londonDay(stamp),day);
    assert.equal(dayFromDateInput(Date.parse(isoDay(day))),day);
  }
  assert.deepEqual([-1,0,216,217].map(weekOfDay),[-1,0,30,31]);
  assert.deepEqual([-1,0,216,217].map(dayOfWeek),[6,0,6,0]);
  assert.deepEqual([-1440,0,1440,1441].map(lastDutyDay),[-2,-1,0,1]);
  assert.equal(weekFromQuery("-1"),-1);
  assert.equal(weekFromQuery("9999999999999"),currentWeek());
});

test("legacy timed training and explicit separate training protect the same payroll dates", async () => {
  const {trainingBookingDays, trainingLockedPeriods} = await import("../public/core.js");
  const person = "MH001";
  for (const context of [undefined,"separate","auto"]) {
    const data = demoRota();
    data.shifts = [{id:"night", day:27, person, kind:"Night", parts:[[1200,480]], credit:720, status:"Confirmed", rev:1}];
    data.ledger.reservedLocks = [{start:0,weeks:4}];
    const session = {id:"course", title:"Briefing", day:28, start:420, end:480, credit:60, people:[person], context};
    data.sessions = [session];
    assert.deepEqual([...trainingBookingDays(data,session)].sort((a,b)=>a-b),context==="auto" ? [27,28] : [28]);
    assert.equal(trainingLockedPeriods(data,session,person,{attendanceMode:"full"}).length,context==="auto" ? 1 : 0);
  }
});

test("a same-date amendment wins for staffing rules, shift times, Friday premiums and contracts", async () => {
  const {femaleTargetFor, fridayLongMinutes, roleOn, shiftTemplates, targetFor} = await import("../public/core.js");
  const {contractAt} = await import("../public/workforce.js");
  const d = demoRota(), person = d.people[0];
  const role = person.role;
  for (const [day, value] of [[7,30], [0,60], [0,90]]) {
    const week = day / 7;
    const {ledger} = d;
    (ledger.fridayLong ??= []).push({day,minutes:value});
    (ledger.shiftTimes ??= []).push({day,times:{Early:[450,450+value]}});
    ledger.targets.push({day,band:"Early",counts:{[role]:value},female:{minimum:value,roles:[role]}});
    ((ledger.roleDates ??= {})[person.id] ??= []).push({day,role:"role-"+value});
    (ledger.contractChanges ??= []).push({week,person:person.id,pattern:[value],once:false});
  }
  for (const [day,value] of [[0,90],[6,90],[7,30]]) {
    assert.equal(shiftTemplates(d,day).Early[2],value);
    assert.equal(fridayLongMinutes(d,day),value);
    assert.equal(targetFor(d,day,"Early",role),value);
    assert.equal(femaleTargetFor(d,day,"Early").minimum,value);
    assert.equal(roleOn(d,person,day),"role-"+value);
    assert.equal(contractAt(d,person.id,Math.floor(day/7)),value);
  }
});

test("effective staffing targets in older ledgers count in checks and publication without seeded minima", async () => {
  const {staffing,targetFor} = await import("../public/core.js");
  const d=demoRota();
  assert.deepEqual(d.minima,[]);
  decide(d,"target",{day:0,band:"Early",nurse:2,senior:1,support:3});
  decide(d,"target",{day:0,band:"Daily",chef:1});
  decide(d,"target",{day:1,band:"Early",counts:{"Registered nurse":0}});
  const gaps=staffing(d,0);
  for (const [band,role] of [["Early","Registered nurse"],["Early","Senior support"],["Early","Support worker"],["Daily","Chef"]]) {
    for (const day of [0,1]) {
      const need=targetFor(d,day,band,role);
      assert.equal(gaps.find(g=>g.band===band && g.role===role && g.day===day)?.need ?? 0,need);
    }
  }
  applyDecision(d,{type:"publish",week:0,reason:"Review legacy targets",rev:d.ledger.rev},"manager","2026-11-30T00:00:00Z");
  assert.deepEqual(d.ledger.publications.at(-1).gaps,gaps);
});

test("recovered payroll week reservations agree between the date picker and sign-off", async () => {
  const {payrollOverlap,nextPayrollStart} = await import("../public/core.js");
  const d=demoRota();
  const lock={start:0,weeks:4,missingReport:true};
  d.ledger.reservedLocks=[lock];
  assert.equal(nextPayrollStart(d.ledger,-3,4),4);
  assert.equal(nextPayrollStart(d.ledger,-4,4),-4);
  assert.equal(payrollOverlap(d.ledger,0,4,true),lock);
  assert.throws(()=>decide(d,"payrollWindow",{start:-1,length:4}),/overlaps/);
  assert.throws(()=>decide(d,"close",{start:0,weeks:4}),/overlaps/);
});

test("an existing allocation and publication check the same confirmed hours and weekly cap", async () => {
  const {agreementConflicts} = await import("../public/workforce.js");
  const {issueConflicts} = await import("../public/core.js");
  const d=demoRota(), person=d.people[0].id;
  const shift={id:"early",person,day:0,kind:"Early",parts:[[450,870]],credit:420,status:"Confirmed",rev:1};
  d.shifts=[shift];
  d.ledger.agreements=[{person,from:0,to:6,days:[0],kinds:["Early"],limit:180,firm:true}];
  decide(d,"actual",{id:shift.id,category:"Care worked",start:450,end:600,minutes:150,reason:"Confirmed earlier finish"});
  assert.deepEqual(agreementConflicts(d,{...shift}),[]);
  assert.deepEqual(issueConflicts(d,0),[]);
  assert.match(agreementConflicts(d,{...shift,parts:[[450,750]],credit:300})[0].text,/weekly limit/);
  d.ledger.agreements[0].limit=120;
  assert.ok(issueConflicts(d,0)[0].text.endsWith(agreementConflicts(d,{...shift})[0].text));
});

test("multi-record and unchanged shift audit entries keep exactly their occupied dates", async () => {
  const {operationAuditEvent,savedShiftEvents,auditSpans} = await import("../public/audit-model.js");
  const summary=operationAuditEvent("copyWeek","copy",[{spans:[[6,7]]},{spans:[[14,14]]}]);
  assert.deepEqual([summary.count,summary.first,summary.last,summary.spans],[2,6,14,[[6,7],[14,14]]]);
  for (const [end,last] of [[0,6],[480,7]]) {
    const shift={id:"overnight",person:"MH001",day:6,parts:[[1230,end]]};
    const [event]=savedShiftEvents(new Map(),new Map(),shift,shift,"save");
    assert.deepEqual(auditSpans(event),[[6,last]]);
  }
});

test("exact floor minutes, planner credit and payroll agree with independently calculated boundary cases", async () => {
  const {dayAssignments,shiftTemplates} = await import("../public/core.js");
  for (const week of [-1,0]) for (let weekday=0;weekday<7;weekday++) for (const duration of [7,8,15,22,23,68]) {
    const d=demoRota();
    d.people=d.people.slice(0,1);
    const person=d.people[0].id, day=week*7+weekday;
    d.ledger.contracts[person]=15;
    const start=shiftTemplates(d,day).Late[0]-4, end=start+duration;
    const shift={id:"boundary",person,day,parts:[[start,end]],kind:"Custom",credit:shiftCredit([[start,end]]),status:"Confirmed",rev:1};
    d.shifts=[shift];
    decide(d,"actual",{id:shift.id,category:"Care worked",minutes:shift.credit,noWork:false,reason:"Confirmed duty",
      extraPaid:15,extraReason:"Approved allowance"});
    decide(d,"session",{title:"Briefing",day,mode:"timed",start,end:start+3,context:"on",people:[person]});
    decide(d,"attendance",{session:d.sessions[0].id,person,attendanceMode:"full",paid:15,reason:"Approved training payment"});
    const round=m=>15*Math.floor((m+7)/15);
    const care=round(duration-3);
    const premium=weekday===4 ? round(duration-4) : weekday>=5 ? care : 0;
    const row=handoverRow(payReport(d,1,undefined,week)[0].total);
    assert.deepEqual(dayAssignments(d,day)[0].available,[[day*1440+start+3,day*1440+end]]);
    assert.deepEqual([row["Care hours"],row["Weekend hours"],row["Training hours"],row["Exceptional hours"],
      row["Total hours"],row["Overtime hours"],row.Variance],[care,premium,15,15,care+30,care,care+15]);
    const planner=plannerWeekHours(d,week).get(person);
    assert.deepEqual([planner.total,planner.training],[care+15,0]);
    decide(d,"close",{start:week,weeks:week+4});
    assert.deepEqual(handoverRow(d.ledger.closed.report[0].rows[0]),row);
  }
});

test("audit date inputs round-trip London rota dates, reject impossible dates and keep open bounds", async () => {
  const {auditDateBounds}=await import("../public/audit-model.js");
  const {isoDay}=await import("../public/rota-time.js");
  assert.deepEqual(auditDateBounds({first:"2026-11-29"}),{first:-1,last:null});
  assert.deepEqual(auditDateBounds({last:"2026-11-30"}),{first:null,last:0});
  for (const civil of ["2028-02-29","10000-01-01"]) assert.equal(isoDay(auditDateBounds({first:civil}).first),civil);
  assert.throws(()=>auditDateBounds({first:"2027-02-29"}),/valid rota/);
  assert.throws(()=>auditDateBounds({first:"2027-02-02",last:"2027-02-01"}),/end date/);
});

test("the payroll entry list and signed weekly totals apply the same training deductions to each duty", async () => {
  const {periodReport}=await import("../public/core.js");
  const data=demoRota(), person=data.people[0].id;
  data.shifts=[{id:"sun",person,day:6,kind:"Night",parts:[[1200,480]],credit:720,status:"Confirmed",rev:1}];
  decide(data,"actual",{id:"sun",minutes:720,category:"Care worked",extraPaid:30,extraReason:"Approved",
    reason:"Confirmed work"});
  decide(data,"session",{title:"Shift handover",day:7,mode:"timed",start:420,end:480,people:[person]});
  decide(data,"attendance",{session:data.sessions[0].id,person,attendanceMode:"partial",attendStart:422,attendEnd:455});
  const report=periodReport(data,0,4,person)[0], [entry]=report.entries;
  assert.deepEqual([entry.minutes,entry.weekend,entry.exceptional,entry.trainingDeduction],[690,690,30,30]);
  assert.deepEqual([report.rows[0]["Care worked"],report.rows[0]["Weekend worked"],report.rows[0]["Exceptional paid credit"]],
    [entry.minutes,entry.weekend,entry.exceptional]);
  assert.equal(report.rows[1]["Training paid"],30);
  assert.equal(workedEntries(data).get("sun").minutes,720);
  decide(data,"close",{start:0,weeks:4});
  assert.deepEqual(data.ledger.closed.report[0].rows,report.rows);
  assert.equal(Object.hasOwn(data.ledger.closed.report[0],"entries"),false);
});

test("day and weekly staffing use the same eligibility while retaining worked duty in payroll", async () => {
  const {dayAssignments,staffing,saveMetadata}=await import("../public/core.js");
  for (const reason of ["Staff member ineligible for cover","Role needs review · excluded from cover"]) {
    const data=demoRota(), person=data.people[0], role=person.role;
    const shift={id:"early",person:person.id,day:0,kind:"Early",parts:[[450,870]],credit:420,status:"Confirmed",rev:1};
    saveMetadata(data,shift,null,{},"manager");
    data.shifts.push(shift);
    if (reason.startsWith("Role")) data.ledger.roleDates={[person.id]:[{day:0,role:"Support worker"}]};
    else person.eligible=false;
    decide(data,"target",{day:0,band:"Early",counts:{[role]:1}});
    const [entry]=dayAssignments(data,0);
    assert.deepEqual(entry.work,[[450,870]]);
    assert.deepEqual([entry.exclusion,entry.available],[reason,[]]);
    assert.equal(staffing(data,0).find(g=>g.day===0 && g.role===role).have,0);
    assert.equal(handoverRow(payReport(data,1)[0].total)["Care hours"],420);
  }
});

test("converting an older shift credit retains the corrected worked and absent intervals", async () => {
  const {alignLeaveAttendance,alignShiftCredits,dayAssignments}=await import("../public/core.js");
  for (const category of ["Annual leave","Compassionate leave","Sick leave"]) {
    const data=demoRota(), person=data.people[0].id;
    const shift={id:"duty",person,day:0,kind:"Early",parts:[[480,720]],credit:240,status:"Confirmed",rev:1};
    data.shifts.push(shift);
    decide(data,"actual",{id:shift.id,start:480,end:600,category:"Care worked",minutes:120,reason:"Observed earlier finish"});
    decide(data,"booking",{person,category,rows:[{day:0,shift:shift.id,start:540,end:570,useDutyTimes:true,absenceDay:0}]});
    const booking=data.ledger.bookings[0], record=data.ledger.actuals[0];
    const expected=handoverRow(payReport(data,1)[0].total);
    assert.deepEqual([expected["Care hours"],expected[category]],[90,30]);
    shift.credit=210;
    assert.equal(alignShiftCredits(data.ledger,data.shifts).length,1);
    assert.deepEqual(handoverRow(payReport(data,1)[0].total),expected);
    assert.deepEqual([booking.rows[0].worked,record.minutes],[90,90]);
    // A previous upgrade may already have changed the planned credit and left the pay row out of sync.
    booking.rows[0].worked=record.minutes=210;
    assert.equal(alignLeaveAttendance(data.ledger,data.shifts),1);
    assert.equal(alignLeaveAttendance(data.ledger,data.shifts),0);
    assert.deepEqual(dayAssignments(data,0)[0].work,[[480,540],[570,600]]);
    assert.deepEqual(handoverRow(payReport(data,1)[0].total),expected);
  }
});

test("the training deletion preview counts exactly the paid training currently in payroll", async () => {
  const {trainingRemovalCredit}=await import("../public/core.js");
  const data=demoRota(), people=data.people.slice(0,2).map(p=>p.id);
  decide(data,"session",{title:"Briefing",day:0,mode:"direct",credit:45,people});
  const session=data.sessions[0];
  for (const person of people) decide(data,"attendance",{session:session.id,person,attendanceMode:"full"});
  data.shifts=[{id:"overlap",person:people[0],day:0,kind:"Early",parts:[[450,870]],credit:420,status:"Confirmed",rev:1}];
  const paid=()=>payReport(data,1).reduce((n,p)=>n+p.total["Training paid"],0);
  assert.deepEqual(trainingRemovalCredit(data,session),{count:2,paid:45});
  assert.equal(paid(),45);
  decide(data,"attendance",{session:session.id,person:people[0],attendanceMode:"partial",attendStart:450,attendEnd:495});
  assert.deepEqual(trainingRemovalCredit(data,session),{count:2,paid:90});
  assert.equal(paid(),90);
  decide(data,"deleteTraining",{id:session.id});
  assert.equal(paid(),0);
});

test("departure suggestions stay inside a working interval on the chosen civil date", async () => {
  const {departureSuggestion}=await import("../public/workforce.js");
  const shift={day:-1,parts:[[900,930],[180,240]],kind:"Split",credit:90};
  assert.deepEqual(departureSuggestion(shift),{dates:[-1,0],day:null,minute:210});
  assert.deepEqual(departureSuggestion(shift,null,-1),{dates:[-1,0],day:-1,minute:915});
  const night={day:0,parts:[[1200,60]],credit:300};
  const corrected={minutes:180,intervals:[[1440+1320,2880+60]]};
  assert.deepEqual(departureSuggestion(night,corrected),{dates:[0,1,2],day:2,minute:30});
});

test("dated overnight card portions show exact elapsed minutes across midnight",async()=>{
  const {cardTime}=await import("../public/core.js");
  const midnight=7*1440;
  assert.equal(cardTime([[midnight-5,midnight+5]],6,true),
    "Sun 6 Dec 23:55–00:00 (5 min) / Mon 7 Dec 00:00–00:05 (5 min)");
  assert.equal(cardTime([[midnight-5,midnight]],6,true),"23:55–00:00 (5 min)");
  assert.equal(shiftCredit([[1435,5]]),15);
});

test("the same saved Night and Monday duty retain their distinct cards across issue versions",async()=>{
  const {publishedWeek}=await import("../published.mjs");
  const d=demoRota(), person=d.people[0].id;
  d.shifts.push({id:"night",day:6,person,kind:"Night",parts:[[1230,480]],credit:690,status:"Confirmed",rev:1},
    {id:"monday",day:7,person,kind:"Late",parts:[[840,1260]],credit:420,status:"Confirmed",rev:1});
  decide(d,"booking",{person,category:"Sick leave",rows:[{day:6,shift:"night",absenceDay:7,start:240,end:480,departure:true}]});
  for (const week of [0,1]) decide(d,"publish",{week,reason:"Verify cover"});
  const cells=(data,week)=>publishedWeek(data,week).groups.flatMap(g=>g.staff).find(p=>p.name===d.people[0].name).days;
  const monday={kind:"Late",time:"14:00–21:00"};
  assert.deepEqual(cells(d,1)[0],[monday]);
  assert.equal(cells(d,0)[6].length,1);
  assert.match(cells(d,0)[6][0].time,/Unavailable Mon 7 Dec 04:00–08:00 \(4 h\)/);
  assert.doesNotMatch(JSON.stringify(cells(d,0)),/sick/i);
  const old=structuredClone(d);
  for (const snapshot of old.ledger.publications) snapshot.intervalsVersion=17;
  assert.deepEqual(cells(old,1)[0],[{kind:"Unavailable",time:"04:00–08:00"},monday]);
});
