import test from "node:test";
import assert from "node:assert/strict";
import { emptyRota } from "../seed.mjs";
import { alignShiftCredits, shiftCredit, applyDecision, dayAssignments, durationOf, payrollLocked, periodReport,
  plannerWeekHours, trainingToReconcile, handoverColumns, handoverRow, activeStaffing as currentGaps, gapShiftDay, annualPickup, checkPickup, partialTrainingMinutes, migrateShiftKinds, femaleTargetFor, validate, shiftTemplates, staffing, weekendShift } from "../public/core.js";
import { roleList } from "../public/workforce.js";

function change(d, input) {
  applyDecision(d, {...input, rev:d.ledger.rev}, "test.manager", "2026-11-18T12:00:00Z");
}

function nurseFixture() {
  const d = emptyRota();
  change(d, {type:"profile", name:"Linden Test", role:"Registered nurse",
    sex:"Not recorded", contract:420, payRef:"T-001"});
  for (const band of ["Early","Late","Night"])
    change(d,{type:"target",day:-100,band,counts:{"Registered nurse":1}});
  return d;
}

function allocate(d, day, kind, credit) {
  const [s,e,automatic] = shiftTemplates(d,day)[kind];
  const shift = {id:"s"+d.shifts.length, person:d.people[0].id, day, kind, parts:[[s,e]],
    credit:credit ?? automatic, status:"Confirmed", rev:1};
  d.shifts.push(shift);
  return shift;
}

test("The Monday midnight target changes immediately, independently of Sunday Night and payroll week", () => {
  const d = nurseFixture(), counts = Object.fromEntries(roleList(d).map((r) => [r.id,0]));
  for (const band of ["Night","Early","Late","Daily"]) change(d,{type:"target",day:0,band,counts});
  assert.deepEqual(staffing(d,0),[]);
  assert.ok(staffing(d,-1).length);
  const night = allocate(d,-1,"Night");
  assert.ok(dayAssignments(d,0).some((x) => x.shift.id === night.id));
  change(d,{type:"target",day:0,band:"Early",counts:{"Registered nurse":1}});
  const gaps = staffing(d,0).filter((x) => x.day === 0);
  assert.deepEqual(gaps.map((x) => [x.start, x.end, x.need, x.have]),[[480,870,1,0]]);
});

test("Dated defaults set new shift duration and staffing boundaries while preserving past and existing shifts", () => {
  const d = nurseFixture(), later = allocate(d,81,"Early");
  const times={Early:[495,975],Late:[900,1320],"Long day":[495,1320],Night:[1260,435]};
  change(d,{type:"shiftTimes",day:74,times});
  assert.deepEqual(later.parts,[[450,870]]);
  assert.deepEqual(shiftTemplates(d,74).Night,[1260,435,615]);
  assert.deepEqual(shiftTemplates(d,73).Night,[1230,480,690]);
  assert.equal(durationOf([[450,630],[750,900]]),330);
  const gaps = staffing(d,11).filter((g) => g.day===77 && g.role==="Registered nurse");
  assert.deepEqual(gaps.map((g)=>[g.band,g.start,g.end]),[
    ["Night",0,435],["Early",495,975],["Late",900,1320],["Night",1260,1875]]);
  assert.equal(weekendShift(81,{kind:"Custom",parts:[[870,960]]},d),true);
});

test("Independent four- and five-week handovers lock only their dates and preserve correction versions", () => {
  const d = nurseFixture();
  const first = allocate(d,-70,"Early"), far = allocate(d,350,"Night",600);
  allocate(d,0,"Late");
  change(d,{type:"close",start:-10,weeks:-6});
  assert.equal(d.ledger.closed.report[0].total["Total worked"],420);
  change(d,{type:"close",start:50,weeks:55});
  assert.equal(d.ledger.closed.report[0].total["Total worked"],600);
  assert.equal(payrollLocked(d.ledger,far.day),true);
  assert.equal(payrollLocked(d.ledger,-43),true);
  for (const day of [-71,-42,0,349,385]) assert.equal(payrollLocked(d.ledger,day),false);
  assert.throws(()=>change(d,{type:"close",start:49,weeks:53}), /overlaps/);
  assert.equal(periodReport(d,0,4)[0].total["Total worked"],420);
  change(d,{type:"unlock",weeks:-6,version:1,reason:"Sickness reported"});
  assert.equal(payrollLocked(d.ledger,350),true);
  change(d,{type:"actual",id:first.id,category:"Sick leave",minutes:420,reason:"Sick for shift"});
  change(d,{type:"close",start:-10,weeks:-6,resignVersion:1});
  assert.deepEqual(d.ledger.periods.map((p)=>[p.start,p.version,p.report[0].total["Total worked"]]),
    [[-10,1,420],[50,1,600],[-10,2,0]]);
});

test("On-duty training over a payroll boundary deducts the same care minutes in either report", () => {
  const d = nurseFixture(), person = d.people[0].id;
  allocate(d,-1,"Night");
  change(d,{type:"session",title:"Fictional learning",day:0,mode:"timed",context:"on",start:360,end:420,unpaid:0,credit:60,people:[person]});
  change(d,{type:"attendance",session:d.sessions[0].id,person,attended:60,paid:60});
  assert.equal(periodReport(d,-4,0)[0].total["Care worked"],630);
  assert.equal(periodReport(d,0,4)[0].total["Training attended"],60);
});

test("A group session reconciles each attendee's overlap and independent training once", () => {
  const d = nurseFixture();
  change(d,{type:"profile",name:"Brook Test",role:"Chef",sex:"Not recorded",contract:420,payRef:"T-002"});
  const people = d.people.map(p=>p.id);
  allocate(d,0,"Early");
  change(d,{type:"session",day:0,mode:"timed",start:810,end:990,title:"Group induction",people});
  const session = d.sessions[0];
  assert.equal(session.credit,180);
  assert.equal(session.individual,false);
  for (const person of people) change(d,{type:"attendance",session:session.id,person,attended:180,paid:180});
  const totals = periodReport(d,0,4).map(p=>p.total);
  assert.deepEqual(totals.map(p=>[p["Care worked"],p["Training paid"],p["Total worked"]]),[[360,180,540],[0,180,180]]);
  assert.throws(()=>change(d,{type:"session",day:0,mode:"direct",title:"Unknown time",people,credit:60}),/start and finish/);
});

test("Archive keeps payroll, bookings and history and prevents new allocations until restored", () => {
  const d=nurseFixture(), shift=allocate(d,0,"Early"), before=periodReport(d,0,4);
  change(d,{type:"archiveStaff",person:shift.person,archived:true});
  assert.deepEqual(periodReport(d,0,4),before);
  const another={...shift,id:"new",day:2};
  assert.throws(()=>validate(d,another),/archived/);
  assert.throws(()=>change(d,{type:"session",title:"Other",day:2,mode:"direct",people:[shift.person],credit:60}),/archived/);
  change(d,{type:"archiveStaff",person:shift.person,archived:false});
  validate(d,another);
});

test("Individual payroll includes the final Sunday and excludes the next Monday in 28- and 35-day periods", () => {
  const d = nurseFixture();
  // Day zero is Monday 30 November. Include the night starting the last Sunday
  // of each period; its Monday morning belongs to the Sunday assignment.
  for (const day of [0,27,28,34,35]) allocate(d,day,day===27||day===34?"Night":"Early");
  for (const [weeks,worked] of [[4,1110],[5,2220]]) {
    const report = periodReport(d,0,weeks)[0];
    assert.equal(report.rows.length,weeks);
    assert.equal(report.total["Total worked"],worked);
    assert.equal(report.rows.reduce((sum,w)=>sum+w["Total worked"],0),worked);
  }
});

test("Incoming and outgoing seniors share morning cover until the Night finishes", () => {
  const d = emptyRota();
  for (const name of ["Linden Test","Brook Test"])
    change(d,{type:"profile",name,role:"Senior support",sex:"Not recorded",contract:420});
  change(d,{type:"target",day:0,band:"Early",counts:{"Senior support":2}});
  const [early,night]=d.people;
  allocate(d,0,"Early");
  allocate(d,-1,"Night").person=night.id;
  const details=[];
  const earlyGaps=staffing(d,0,s=>details.push(s)).filter(g=>g.day===0 && g.role===early.role && g.band==="Early");
  assert.deepEqual(earlyGaps.map(g=>[g.start,g.end,g.have,g.need]),[[480,870,1,2]]);
  assert.deepEqual(details.find(s=>s.start===480&&s.band==="Early"&&s.role===early.role&&s.day===0).counted,[early.id]);
  change(d,{type:"target",band:"Early",day:0,counts:{[early.role]:1}});
  assert.ok(!staffing(d,0).some(g=>g.day===0 && g.role===early.role && g.band==="Early"));
});

test("Partial attendance derives minutes from the exact interval and rounds once after validating the booked times", () => {
  const event={start:540,end:625,credit:85};
  for (const [start,end,expected] of [[541,548,0],[541,549,15],[547,599,45],[547,600,60],[541,624,90]])
    assert.equal(partialTrainingMinutes(event,start,end),expected);
  for (const [start,end] of [[539,600],[550,626],[600,600],[600,599],[null,600]])
    assert.throws(()=>partialTrainingMinutes(event,start,end),/attendance/);
});

test("Rounded on-duty training preserves shift total and exact cover; deleting restores shift time", () => {
  const d=nurseFixture(),person=d.people[0].id;
  allocate(d,0,"Early");
  change(d,{type:"session",title:"Fictional exercise",day:0,mode:"timed",start:540,end:720,people:[person]});
  const session=d.sessions[0].id;
  const input={type:"attendance",session,person,attendanceMode:"partial",attendStart:547,attendEnd:600};
  change(d,input);
  change(d,input);
  const row=()=>periodReport(d,0,4)[0].rows[0];
  assert.deepEqual([row()["Care worked"],row()["Training paid"],handoverRow(row())["Total hours"]],[360,60,420]);
  assert.deepEqual(dayAssignments(d,0)[0].available,[[450,547],[600,870]]);
  assert.throws(()=>change(d,{...input,paid:90}),/calculated from attendance/);
  assert.throws(()=>change(d,{...input,paid:90,reason:"Approved test credit"}),/calculated from attendance/);
  assert.equal(handoverRow(row())["Total hours"],420);
  change(d,{...input,attendEnd:553});
  assert.equal(row()["Training paid"],0);
  assert.deepEqual(dayAssignments(d,0)[0].available,[[450,547],[553,870]]);
  change(d,{type:"deleteTraining",id:session});
  assert.deepEqual(dayAssignments(d,0)[0].available,[[450,870]]);
  assert.equal(row()["Care worked"],420);
  assert.equal(d.ledger.attendance[session+"-"+person],undefined);
});

test("Handover lists paid and unpaid leave separately, with overtime and weekend as subtotals", () => {
  const row={"Care worked":420,"Training attended":110,"Training paid":120,"Exceptional paid credit":15,
    Contract:840,Overtime:90,"Annual leave":420,"Maternity leave":120,"Compassionate leave":60,"Sick leave":210,"Weekend worked":420,"Dependants’ leave (unpaid)":150,"Unpaid leave":180};
  const shown=handoverRow(row);
  assert.deepEqual(handoverColumns.map(key=>shown[key]),[840,1365,525,90,420,120,420,60,120,210,420,15,150,180]);
  assert.ok(handoverColumns.includes("Exceptional hours"));
  const historical = handoverRow({Contract:420,"Care worked":240,"Training attended":60});
  assert.equal(historical["Exceptional hours"],0);
  assert.equal(historical.Variance,-120);
  assert.equal(historical["Unpaid leave"],0);
});

test("Deleting training across a period boundary versions both signed periods and preserves the issued planner", () => {
  const d=nurseFixture(),person=d.people[0].id;
  allocate(d,27,"Night");
  change(d,{type:"session",title:"Fictional group",day:28,mode:"timed",start:360,end:420,people:[person]});
  const session=d.sessions[0].id;
  change(d,{type:"attendance",session,person,attendanceMode:"full"});
  change(d,{type:"publish",week:4,reason:"Fictional release"});
  const published=structuredClone(d.ledger.publications[0]);
  for (const start of [0,4]) change(d,{type:"close",start,weeks:start+4});
  const originals=structuredClone(d.ledger.periods);
  assert.throws(()=>change(d,{type:"deleteTraining",id:session}),/Unlock/);
  assert.equal(d.sessions.length,1);
  change(d,{type:"unlock",weeks:4,version:1,reason:"Duplicate training"});
  assert.throws(()=>change(d,{type:"deleteTraining",id:session}),/Unlock/);
  change(d,{type:"unlock",weeks:8,version:1,reason:"Duplicate training"});
  change(d,{type:"deleteTraining",id:session});
  for (const start of [0,4]) change(d,{type:"close",start,weeks:start+4,resignVersion:1});
  assert.deepEqual(d.ledger.periods.slice(0,2),originals);
  assert.deepEqual(d.ledger.periods.map(p=>handoverRow(p.report[0].total)["Total hours"]),[630,60,690,0]);
  assert.equal(d.ledger.closed.version,2);
  assert.deepEqual(d.ledger.publications[0],published);
});

test("Pay totals add independent leave in either booking order; a new shift can replace a booked-off interval", () => {
  const d=nurseFixture(), person=d.people[0].id;
  const credit=()=>change(d,{type:"booking",person,category:"Annual leave",rows:[{day:0,shift:null,creditShift:d.shifts[0]?.id,leave:421}]});
  credit();
  const early=allocate(d,0,"Early");
  validate(d,early);
  const totals=()=>handoverRow(periodReport(d,0,4)[0].rows[0]);
  assert.equal(totals()["Total hours"],840);
  assert.equal(totals()["Overtime hours"],420);
  change(d,{type:"booking",id:d.ledger.bookings[0].id,rows:[]});
  credit();
  assert.equal(totals()["Total hours"],840);
  change(d,{type:"booking",id:d.ledger.bookings[0].id,rows:[{day:0,shift:early.id,start:null,end:null}]});
  assert.equal(totals()["Total hours"],420);
  const second={...early,id:"replacement"};
  validate(d,second); d.shifts.push(second);
  assert.equal(totals()["Total hours"],840);
  assert.throws(()=>change(d,{type:"booking",id:d.ledger.bookings[0].id,rows:[]}),/overlap/);
});

test("Partial sickness keeps exact cover while payroll rounds and counts all sick hours towards overtime", () => {
  const d=nurseFixture(),person=d.people[0].id;
  allocate(d,0,"Early");
  const night=allocate(d,1,"Night");
  change(d,{type:"booking",person,category:"Sick leave",rows:[{day:1,shift:night.id,start:128,end:480}]});
  const row=periodReport(d,0,4)[0].rows[0];
  assert.deepEqual([row["Care worked"],row["Sick leave"],row.Overtime],[420+345,345,690]);
  assert.deepEqual(dayAssignments(d,2).find(s=>s.shift.id===night.id).available,[[2880,3008]]);
  change(d,{type:"booking",id:d.ledger.bookings[0].id,rows:[{day:1,shift:night.id,start:1230,end:1235}]});
  assert.equal(periodReport(d,0,4)[0].rows[0]["Sick leave"],0);
});

test("Weekend premium follows the worked Friday Long day portion, the dated setting, training and Sunday Night", () => {
  const d=nurseFixture(),person=d.people[0].id, friday=allocate(d,4,"Long day");
  allocate(d,6,"Night");
  const row=()=>periodReport(d,0,4)[0].rows[0];
  assert.equal(row()["Weekend worked"],1110);
  change(d,{type:"fridayLong",day:4,minutes:362});
  assert.equal(row()["Weekend worked"],1050);
  change(d,{type:"session",title:"Afternoon learning",day:4,mode:"timed",start:960,end:1020,people:[person]});
  change(d,{type:"attendance",session:d.sessions[0].id,person,attendanceMode:"full"});
  assert.equal(row()["Weekend worked"],990);
  change(d,{type:"booking",category:"Sick leave",person,rows:[{shift:friday.id,day:4,start:1096,end:1260}]});
  assert.equal(row()["Weekend worked"],825);
  assert.equal(row()["Sick leave"],165);
  assert.equal(handoverRow(row())["Total hours"],1500);
});

test("Operational staffing clips carry-in at London midnight and keeps today's earlier shifts", async () => {
  const {activeStaffing,londonDay}=await import("../public/core.js");
  const d=nurseFixture();
  const gaps=activeStaffing(d,0,undefined,1);
  assert.ok(gaps.every(g=>g.day>=1));
  assert.ok(gaps.some(g=>g.day===1 && g.band==="Night" && g.start===0 && g.end===480));
  assert.ok(gaps.some(g=>g.day===1 && g.band==="Early" && g.start===450));
  assert.deepEqual(activeStaffing(d,0,undefined,8),[]);
  assert.equal(londonDay("2027-07-01T23:01:00Z")-londonDay("2027-07-01T22:59:00Z"),1);
});

test("Older split records balance to the rounded shift, and a legacy sickness exclusion cannot suppress overtime", () => {
  const d=nurseFixture(), s=allocate(d,0,"Early",427);
  s.parts=[[421,848]];
  d.ledger.actuals.push({id:s.id,person:s.person,day:0,category:"Care worked",minutes:218,
    absence:{category:"Sick leave",minutes:209,countForOvertime:false,span:[639,848]}});
  const row=periodReport(d,0,4)[0].rows[0];
  assert.deepEqual([row["Care worked"],row["Sick leave"],row["Overtime qualifying"]],[225,195,420]);
});

test("A legacy partial Sunday Night keeps its weekend hours as an ordinary Night booking", () => {
  const d=nurseFixture(), shift=allocate(d,7,"Custom",120);
  shift.parts=[[120,240]];
  shift.reason = "Relief for registered nurse gap on Monday";
  d.ledger.reliefTeams={[shift.id]:"Night"};
  const before = structuredClone(shift.parts);
  assert.deepEqual(migrateShiftKinds(d.ledger,d.shifts),[shift]);
  assert.deepEqual([shift.kind,shift.reason,shift.parts],["Night","",before]);
  assert.ok(!d.ledger.reliefTeams);
  assert.deepEqual(migrateShiftKinds(d.ledger,d.shifts),[]);
  assert.equal(periodReport(d,1,5)[0].rows[0]["Weekend worked"],120);
});

const nurseRole = "Registered nurse";
function setFemale(d, band, day, minimum, roles) {
  change(d,{type:"target",day,band,counts:{[nurseRole]:1},female:{minimum,roles}});
}
test("Female minimum counts distinct available staff in selected roles across both teams during handover", () => {
  const d=emptyRota();
  const roster = [
    ["Female",nurseRole,"Early"],["Female","Senior support","Late"],["Female","Chef","Early"],
    ["Not recorded",nurseRole,"Early"],["Male",nurseRole,"Early"],["Female","Senior support","Early"]
  ];
  for (const [sex,role,kind] of roster) {
    change(d,{type:"profile",name:"Test "+d.people.length,sex,role,contract:420});
    const shift=allocate(d,0,kind);
    shift.person=d.people.at(-1).id;
  }
  const nurse=d.people[0].id, senior=d.people.at(-1).id;
  d.shifts.push({...d.shifts[0],id:"duplicate-legacy"});
  const monday=()=>staffing(d,0).filter(g=>g.check==="female" && g.day===0);
  assert.deepEqual(monday(),[]);
  setFemale(d,"Early",0,2,[nurseRole,"Senior support"]);
  assert.deepEqual(monday(),[]);
  change(d,{type:"role",id:nurseRole,name:"Registered Nursing"});
  change(d,{type:"session",day:0,mode:"timed",start:540,end:600,title:"Learning",people:[nurse]});
  d.ledger.actuals.push({id:d.shifts[5].id,person:senior,day:0,minutes:390,
    category:"Care worked",intervals:[[450,840]],absence:{category:"Sick leave",minutes:30,span:[840,870]}});
  assert.deepEqual(monday().map(g=>[g.start,g.end,g.have,g.need]),[[540,600,1,2]]);
  const backup=d.people[1];
  d.shifts[1].parts=[[840,870]];
  d.shifts[1].kind="Early";
  assert.deepEqual(monday().map(g=>[g.start,g.end,g.have]),[[540,600,1]]);
  assert.equal(d.shifts[1].person,backup.id);
  setFemale(d,"Early",0,0,[]);
  assert.deepEqual(monday(),[]);
});
test("Female cover details split only for roles selected on the effective date",()=>{
  const d=emptyRota();
  function duty(name,role,parts,kind) {
    change(d,{type:"profile",name,sex:"Female",role,contract:420});
    const person=d.people.at(-1).id;
    d.shifts.push({id:"shift-"+person,person,kind,parts,day:5,status:"Confirmed",credit:420});
    return person;
  }
  const worker=duty("Saskia","Support worker",[[450,870]],"Early");
  const senior=duty("Ellery","Senior support",[[450,870]],"Early");
  const chef=duty("Sadie","Chef",[[600,1080]],"Custom");
  setFemale(d,"Early",5,4,["Senior support","Support worker"]);
  function breakdown() {
    const rows=[];
    staffing(d,0,g=>{
      if (g.check==="female" && g.day===5 && g.band==="Early")
        rows.push([g.start,g.end,g.counted,g.training]);
    });
    return rows;
  }
  const continuous=[[450,870,[worker,senior],[]]];
  assert.deepEqual(breakdown(),continuous);
  change(d,{type:"session",day:5,mode:"timed",start:630,end:660,title:"Kitchen workshop",people:[chef]});
  assert.deepEqual(breakdown(),continuous);
  setFemale(d,"Early",5,4,["Senior support","Support worker","Chef"]);
  assert.deepEqual(breakdown(),[[450,600,[worker,senior],[]],[600,630,[worker,senior,chef],[]],
    [630,660,[worker,senior],[chef]],[660,870,[worker,senior,chef],[]]]);
  setFemale(d,"Early",5,4,["Senior support","Support worker"]);
  const third=duty("Additional worker","Support worker",[[600,870]],"Custom");
  assert.deepEqual(breakdown(),[[450,600,[worker,senior],[]],[600,870,[worker,senior,third],[]]]);
});
test("Female night targets use the effective roles and headcount at midnight, independently of days", () => {
  const d=nurseFixture(), s=allocate(d,-1,"Night");
  d.ledger.profiles[s.person].sex="Female";
  setFemale(d,"Night",-1,1,[nurseRole]);
  setFemale(d,"Night",0,2,["Senior support"]);
  assert.deepEqual(femaleTargetFor(d,-1,"Night"),{minimum:1,roles:[nurseRole]});
  assert.deepEqual(staffing(d,0).filter(g=>g.check==="female" && g.day===0 && g.start===0)
    .map(g=>[g.band,g.end,g.have,g.need]),[["Night",480,0,2]]);
  assert.deepEqual(femaleTargetFor(d,0,"Late"),{minimum:0,roles:[]});
  for (const [n,roles] of [[-1,[nurseRole]],[1,[]],[1,["made-up"]],[1.5,[nurseRole]]])
    assert.throws(()=>setFemale(d,"Night",0,n,roles));
});

test("Wednesday has one Wednesday Night shortfall; the morning belongs to Tuesday Night", () => {
  const d=nurseFixture(), nurse="Registered nurse";
  const gaps=currentGaps(d,0,undefined,2).filter(g=>g.band==="Night" && g.role===nurse);
  assert.deepEqual(gaps.filter(g=>g.day===2).map(g=>[gapShiftDay(g),g.start,g.end]),[[1,0,480],[2,1230,1920]]);
  assert.equal(gaps.filter(g=>gapShiftDay(g)===2).length,1);
});
test("Leave on an allocated shift requires a decision, and a pickup must acknowledge current annual leave", () => {
  const d=nurseFixture(), s=allocate(d,0,"Early"), person=s.person;
  const book = rows=>change(d,{type:"booking",category:"Annual leave",person,qualify:false,rows});
  assert.throws(()=>book([{day:0,leave:420}]),/choose how/);
  book([{day:0,shift:s.id,start:null,end:null}]);
  const pickup={...s,id:null};
  validate(d,pickup);
  assert.throws(()=>checkPickup(d,pickup),/annual leave/);
  const key=annualPickup(d,pickup);checkPickup(d,pickup,key);
  const id=d.ledger.bookings[0].id;
  change(d,{type:"booking",id,rows:[{day:0,shift:s.id,start:660,end:870}]});
  assert.throws(()=>checkPickup(d,pickup,key),/annual leave/);
  change(d,{type:"booking",id,rows:[{day:0,creditShift:s.id,leave:420}],qualify:false});
  assert.throws(()=>book([{day:0,shift:s.id,start:null,end:null}]),/already exists/);
  const row=handoverRow(periodReport(d,0,4)[0].rows[0]);
  assert.deepEqual([row["Total hours"],row["Overtime hours"],row["Annual leave"]],[840,420,420]);
});
test("Compassionate and maternity bookings remove cover, keep separate payroll totals and cancel cleanly",()=>{
  for(const category of ["Compassionate leave","Maternity leave"]){
    const d=nurseFixture(), s=allocate(d,0,"Early");
    change(d,{type:"booking",person:s.person,category,rows:[{day:0,shift:s.id,start:660,end:870},{day:1,leave:420}]});
    assert.deepEqual(dayAssignments(d,0)[0].available,[[450,660]]);
    const row=periodReport(d,0,4)[0].rows[0];
    assert.deepEqual([row["Care worked"],row[category],row["Overtime qualifying"]],[210,630,840]);
    assert.throws(()=>validate(d,{...s,id:null,day:1}),/Amend the booked leave/);
    change(d,{type:"booking",id:d.ledger.bookings[0].id,rows:[]});
    assert.equal(periodReport(d,0,4)[0].rows[0][category],0);
    assert.deepEqual(dayAssignments(d,0)[0].available,[[450,870]]);
  }
});
test("Unlock applies once to the latest signed period; roster edits recalculate on the next sign-off",()=>{
  const d=nurseFixture(),s=allocate(d,0,"Early");
  change(d,{type:"close",start:0,weeks:4});
  const original=structuredClone(d.ledger.closed);
  assert.throws(()=>change(d,{type:"unlock",weeks:4,version:1,reason:" "}),/reason/);
  change(d,{type:"unlock",weeks:4,version:1,reason:"Check times"});
  assert.throws(()=>change(d,{type:"unlock",weeks:4,version:1,reason:"Again"}),/latest/);
  assert.throws(()=>change(d,{type:"close",start:0,weeks:5}),/overlaps/);
  const revised={...s,parts:[[450,810]],credit:360};
  validate(d,revised);Object.assign(s,revised);
  change(d,{type:"close",start:0,weeks:4,resignVersion:1});
  assert.equal(d.ledger.closed.report[0].total["Care worked"],360);
  assert.deepEqual(d.ledger.periods[0],original);
  assert.throws(()=>change(d,{type:"unlock",weeks:4,version:1,reason:"Stale version"}),/latest/);
  assert.throws(()=>validate(d,s),/locked/);
});

test("Settings rejects every intersection with signed dates and permits both adjacent periods",()=>{
  const d=nurseFixture(); change(d,{type:"close",start:4,weeks:8});
  const window=(start,length)=>change(d,{type:"payrollWindow",start,length});
  window(0,4);
  const original=structuredClone(d.ledger);
  for (const [start,length] of [[0,5],[4,4],[3,5],[5,4],[7,5]]) {
    assert.throws(()=>window(start,length),/overlaps a signed handover/);
    assert.deepEqual(d.ledger,original);
  }
  window(8,5);
  change(d,{type:"unlock",weeks:8,version:1,reason:"Test update"});
  assert.throws(()=>window(4,4),/overlaps/);
  assert.throws(()=>change(d,{type:"close",start:3,weeks:8}),/overlaps/);
  change(d,{type:"close",start:4,weeks:8,resignVersion:1});
  assert.equal(d.ledger.closed.version,2);
  assert.deepEqual(d.ledger.payrollWindow,{start:8,length:5});
});

test("Empty rota starts with zero role, daily and female targets on every shift",async()=>{
  const {targetFor}=await import("../public/core.js");
  const d=emptyRota();
  for (const band of ["Early","Late","Night","Daily"]) {
    for (const role of roleList(d)) assert.equal(targetFor(d,0,band,role.id),0);
    assert.equal(femaleTargetFor(d,0,band).minimum,0);
  }
  assert.deepEqual(staffing(d,0),[]);
});
test("Role titles preserve stable IDs and abbreviations through creation and renaming",()=>{
  const d=emptyRota();
  change(d,{type:"role",name:"night-time RN liaison"});
  const role=roleList(d).find(r=>r.name==="Night-Time RN Liaison");
  change(d,{type:"target",day:0,band:"Late",counts:{[role.id]:2}});
  change(d,{type:"profile",name:"Test Worker",role:role.id,sex:"Not recorded",contract:420});
  change(d,{type:"role",id:role.id,name:"RN team leader"});
  assert.equal(roleList(d).find(r=>r.id===role.id).name,"RN Team Leader");
  assert.equal(d.people[0].role,role.id);
  assert.ok(staffing(d,0).some(g=>g.role===role.id && g.need===2));
});
test("A signed snapshot missing from an older version list still reserves every date",()=>{
  const d=nurseFixture();
  change(d,{type:"close",start:0,weeks:4});
  d.ledger.periods=[];
  assert.throws(()=>change(d,{type:"payrollWindow",start:3,length:5}),/overlaps/);
  assert.throws(()=>change(d,{type:"close",start:-4,weeks:1}),/overlaps/);
  change(d,{type:"unlock",weeks:4,version:1,reason:"Test change"});
  assert.throws(()=>change(d,{type:"close",start:0,weeks:4}),/overlaps/);
  change(d,{type:"close",start:0,weeks:4,resignVersion:1});
  assert.deepEqual(d.ledger.periods.map(p=>p.version),[1,2]);
});

test("Every leave category counts once through booking, amendment and cancellation, even with a legacy exclusion", () => {
  for (const category of ["Annual leave", "Compassionate leave", "Maternity leave", "Sick leave"]) {
    const d = nurseFixture();
    allocate(d, 0, "Early");
    const shift = allocate(d, 1, "Early");
    const row = () => periodReport(d, 0, 4)[0].rows[0];
    const book = (id, rows) => change(d, {type:"booking", id, person:shift.person, category, qualify:false, rows});
    book(undefined, [{day:1, shift:shift.id, start:null, end:null}]);
    const id = d.ledger.bookings[0].id;
    assert.equal(Object.hasOwn(d.ledger.bookings[0], "qualify"), false);
    const record = d.ledger.actuals.find(a => a.booking === id);
    assert.equal(Object.hasOwn(record.absence, "countForOvertime"), false);
    record.absence.countForOvertime = false;
    assert.deepEqual([row()["Care worked"], row()[category], row()["Overtime qualifying"], row().Overtime],
      [420, 420, 840, 420]);
    book(id, [{day:1, shift:shift.id, start:660, end:870}]);
    assert.deepEqual([row()["Care worked"], row()[category], row()["Overtime qualifying"], row().Overtime],
      [630, 210, 840, 420]);
    book(id, []);
    assert.deepEqual([row()["Care worked"], row()[category], row()["Overtime qualifying"]], [840, 0, 840]);
  }
});
test("Re-signing uses all leave while preserving the historical signed figures", () => {
  const d = nurseFixture();
  const shift = allocate(d, 0, "Early");
  change(d, {type:"booking", person:shift.person, category:"Maternity leave", rows:[{day:1, leave:420}]});
  change(d, {type:"close", start:0, weeks:4});
  // Model a saved pre-1.11 report where the seven maternity hours were excluded.
  for (const snapshot of [d.ledger.closed, d.ledger.periods[0]]) {
    snapshot.payRules = 3;
    const report = snapshot.report[0];
    for (const row of [report.rows[0], report.total]) {
      row["Overtime qualifying"] = 420;
      row.Overtime = 0;
    }
  }
  d.ledger.actuals.find(a => a.absence).absence.countForOvertime = false;
  const original = structuredClone(d.ledger.closed);
  change(d, {type:"unlock", weeks:4, version:1, reason:"Recalculate leave"});
  change(d, {type:"close", start:0, weeks:4, resignVersion:1});
  const result = d.ledger.closed.report[0].total;
  assert.equal(d.ledger.closed.version, 2);
  assert.deepEqual([result["Overtime qualifying"], result.Overtime], [840, 420]);
  assert.deepEqual(d.ledger.periods[0], original);
});

test("Shift credits use total interval duration with one quarter-hour rounding", () => {
  assert.equal(shiftCredit([[450,870]]),420);
  assert.equal(shiftCredit([[1230,480]]),690);
  assert.equal(shiftCredit([[450,607],[660,818]]),315);
  assert.equal(shiftCredit([[450,877]]),420);
  assert.equal(shiftCredit([[450,878]]),435);
  for (const parts of [[], null, [[450,450]], [[-1,870]], [[1230,null]]])
    assert.throws(()=>shiftCredit(parts),/start and finish/);
});
test("Old assignment credits update on open shifts and on unlock, including timed sickness", () => {
  const d=nurseFixture(), first=allocate(d,0,"Early",360), next=allocate(d,28,"Night",600);
  change(d,{type:"booking",person:next.person,category:"Sick leave",rows:[{day:28,shift:next.id,start:120,end:480}]});
  change(d,{type:"close",start:0,weeks:4});
  const original=structuredClone(d.ledger.closed);
  assert.deepEqual(alignShiftCredits(d.ledger,d.shifts).map(s=>s.id),[next.id]);
  assert.equal(next.credit,690);
  const row=periodReport(d,4,8)[0].rows[0];
  assert.deepEqual([row["Care worked"],row["Sick leave"]],[330,360]);
  assert.equal(first.credit,360);
  assert.deepEqual(alignShiftCredits(d.ledger,d.shifts),[]);
  change(d,{type:"unlock",weeks:4,version:1,reason:"Review times"});
  alignShiftCredits(d.ledger,d.shifts);
  assert.equal(first.credit,420);
  assert.deepEqual(d.ledger.closed,original);
});

test("Whole-week annual leave credits one editable total, removes cover and preserves later pickups", () => {
  const d = nurseFixture(), shift = allocate(d,0,"Early"), person = shift.person;
  const save = (minutes, more={}) => change(d,{type:"booking",person,category:"Annual leave",
    id:d.ledger.bookings?.[0]?.id,week:0,weekMinutes:minutes,...more});
  const row = () => periodReport(d,0,4)[0].rows[0];
  save(1800);
  assert.equal(d.ledger.bookings[0].rows.filter(r=>r.weekMarker).length,7);
  assert.deepEqual(dayAssignments(d,0)[0].available,[]);
  assert.deepEqual([row()["Annual leave"],row()["Care worked"]],[1800,0]);
  const pickup = {...shift,id:null,day:3};
  validate(d,pickup);
  assert.throws(()=>checkPickup(d,pickup),/annual leave/);
  checkPickup(d,pickup,annualPickup(d,pickup));
  allocate(d,3,"Early");
  save(1920);
  assert.deepEqual([row()["Annual leave"],row()["Care worked"],row().Overtime],[1920,420,1920]);
  assert.throws(()=>change(d,{type:"booking",person,category:"Annual leave",week:0,weekMinutes:420}),/already contains/);
  change(d,{type:"close",start:0,weeks:4});
  assert.equal(d.ledger.closed.report[0].total["Annual leave"],1920);
  assert.throws(()=>save(2100),/locked/);
  change(d,{type:"unlock",weeks:4,version:1,reason:"Test amendment"});
  save(1800,{keepShifts:true});
  assert.equal(row()["Care worked"],840);
  change(d,{type:"booking",id:d.ledger.bookings[0].id,rows:[]});
  assert.deepEqual([row()["Care worked"],row()["Annual leave"]],[840,0]);
  assert.equal(d.ledger.closed.report[0].total["Annual leave"],1920);
});
test("Unrostered whole-week leave can move between weeks and never doubles daily leave", () => {
  const d=nurseFixture(), person=d.people[0].id;
  const book={type:"booking",person,category:"Annual leave",week:-1,weekMinutes:0};
  change(d,book);
  assert.ok(annualPickup(d,{person,day:-1,parts:[[1230,480]]}));
  const id=d.ledger.bookings[0].id;
  change(d,{...book,id,week:0,weekMinutes:2025});
  assert.equal(periodReport(d,-1,3)[0].rows[0]["Annual leave"],0);
  assert.equal(periodReport(d,-1,3)[0].rows[1]["Annual leave"],2025);
  assert.throws(()=>change(d,{type:"booking",person,category:"Annual leave",rows:[{day:2,leave:60}]}),/whole-week/);
});

test("Signed Sunday work protects training on the open Monday up to the overnight finish", () => {
  const d=nurseFixture(), night=allocate(d,27,"Night"), person=night.person;
  const session={type:"session",title:"Morning learning",day:28,mode:"timed",start:360,end:420,people:[person]};
  change(d,session);
  const id=d.sessions[0].id, attend={type:"attendance",session:id,person,attended:60,paid:60};
  assert.throws(()=>change(d,{type:"close",start:0,weeks:4}),/attendance/);
  change(d,attend);
  change(d,{type:"close",start:0,weeks:4});
  const original=structuredClone(d.ledger.closed);
  for (const input of [{...session,start:420,end:480}, {...session,id,day:29}, attend, {type:"deleteTraining",id}]) {
    const before=structuredClone(d);
    assert.throws(()=>change(d,input),/locked|Unlock/);
    assert.deepEqual(d,before);
  }
  change(d,{...session,start:480,end:540});
  change(d,{type:"unlock",weeks:4,version:1,reason:"Amend training"});
  change(d,{type:"deleteTraining",id});
  change(d,{type:"close",start:0,weeks:4,resignVersion:1});
  assert.deepEqual(d.ledger.periods[0],original);
  assert.throws(()=>change(d,session),/locked/);
});

test("A signed period rejects amendments in either direction and a mixed leave range is atomic", () => {
  const d=nurseFixture(), incoming=allocate(d,-1,"Night"), person=incoming.person;
  change(d,{type:"booking",person,category:"Annual leave",rows:[{day:1,leave:120}]});
  const old=d.ledger.bookings[0].id;
  change(d,{type:"booking",person,category:"Annual leave",rows:[{day:30,leave:60}]});
  const future=d.ledger.bookings[1].id;
  change(d,{type:"close",start:0,weeks:4});
  // A migrated ledger can have signed history even without the last-report pointer.
  d.ledger.closed=null;
  const before=structuredClone(d);
  for (const decision of [
    {type:"booking",id:old,rows:[]},
    {type:"booking",id:old,rows:[{day:32,leave:120}]},
    {type:"booking",id:future,rows:[{day:29,leave:120},{day:2,leave:120}]},
    {type:"booking",person,category:"Maternity leave",week:1,weekMinutes:420},
    {type:"booking",person,category:"Sick leave",rows:[{day:-1,shift:incoming.id,start:120,end:480}]},
    {type:"withdraw",id:incoming.id,reason:"Withdraw"},
    {type:"contract",person,week:-1,pattern:[600]},
    {type:"fridayLong",day:-1,minutes:120},
    {type:"publish",week:2,reason:"Test"},
  ]) {
    assert.throws(()=>change(d,decision),/locked/,decision.type);
    assert.deepEqual(d,before);
  }
  assert.throws(()=>validate(d,{...incoming,day:30}),/locked/);
  assert.throws(()=>validate(d,{...incoming,id:null,day:-1}),/locked/);
  change(d,{type:"contract",person,week:-1,pattern:[600],once:true});
  change(d,{type:"booking",id:future,rows:[{day:29,leave:120}]});
  assert.deepEqual(d.ledger.periods,before.ledger.periods);
});

test("Booking leave never creates a shift, including when an existing shift is kept", () => {
  const d=nurseFixture(), person=d.people[0].id;
  change(d,{type:"booking",person,category:"Annual leave",week:0,weekMinutes:420,keepShifts:true});
  assert.equal(d.shifts.length,0);
  const shift=allocate(d,7,"Early"), plan=structuredClone(d.shifts);
  change(d,{type:"booking",person,category:"Annual leave",rows:[{day:7,creditShift:shift.id,leave:120}]});
  assert.deepEqual(d.shifts,plan);
  const r=periodReport(d,1,5)[0].rows[0];
  assert.deepEqual([r["Care worked"],r["Annual leave"],r.Overtime],[420,120,120]);
});

test("Planner uses pending bookings and then attended training, and payroll uses the recorded attendance", () => {
  const d=nurseFixture(), person=allocate(d,0,"Early").person;
  change(d,{type:"session",title:"On shift",day:0,mode:"timed",start:540,end:720,people:[person]});
  change(d,{type:"session",title:"Separate learning",day:1,mode:"direct",credit:120,people:[person]});
  const [onShift,separate]=d.sessions;
  const planned=()=>plannerWeekHours(d,0).get(person);
  const pay=()=>handoverRow(periodReport(d,0,4)[0].rows[0]);
  const assertPlan=(total,training)=>assert.deepEqual(planned(),{total,training,timingReview:0});
  assertPlan(540,300);
  assert.equal(trainingToReconcile(d,0,4).length,2);
  assert.deepEqual([pay()["Care hours"],pay()["Training hours"],pay()["Total hours"]],[420,0,420]);
  change(d,{type:"attendance",session:separate.id,person,attendanceMode:"absent"});
  assertPlan(420,180);
  assert.throws(()=>change(d,{type:"close",start:0,weeks:4}),/attendance/);
  change(d,{type:"attendance",session:onShift.id,person,attendanceMode:"partial",attendStart:555,attendEnd:615});
  assertPlan(420,60);
  assert.equal(trainingToReconcile(d,0,4).length,0);
  assert.deepEqual([pay()["Care hours"],pay()["Training hours"],pay()["Total hours"]],[360,60,420]);
  change(d,{type:"close",start:0,weeks:4});
  assertPlan(420,60);
  assert.deepEqual(handoverRow(d.ledger.closed.report[0].rows[0]),pay());
  assert.equal(handoverColumns[handoverColumns.indexOf("Overtime hours")+1],"Care hours");
});

test("Planner counts retained attendance on the original date after removal from a moved group", () => {
  const d=nurseFixture(), person=d.people[0].id;
  change(d,{type:"profile",name:"Fictional colleague",role:"Chef",sex:"Not recorded",contract:420,payRef:"T-2"});
  const other=d.people[1].id;
  const booking={type:"session",title:"Induction",day:6,mode:"timed",start:540,end:600,people:[person,other]};
  change(d,booking);
  const id=d.sessions[0].id;
  change(d,{type:"attendance",session:id,person,attendanceMode:"full"});
  change(d,{...booking,id,day:28,people:[other]});
  assert.equal(plannerWeekHours(d,0).get(person).total,60);
  assert.equal(plannerWeekHours(d,4).get(person).training,0);
  assert.equal(plannerWeekHours(d,4).get(other).total,60);
  assert.equal(trainingToReconcile(d,0,4).length,1);
  assert.throws(()=>change(d,{type:"close",start:0,weeks:4}),/attendance/);
  change(d,{type:"attendance",session:id,person,attendanceMode:"full"});
  change(d,{type:"close",start:0,weeks:4});
  assert.equal(d.ledger.closed.report[0].total["Training paid"],60);
  assert.equal(trainingToReconcile(d,4,8).length,1);
});

test("Separate training follows partial, absent and full outcomes once per person; reviewed bookings use planned hours", () => {
  const d=nurseFixture(), person=d.people[0].id;
  change(d,{type:"profile",name:"Fictional learner",role:"Chef",sex:"Not recorded",contract:420,payRef:"T-2"});
  const other=d.people[1].id;
  const session={type:"session",title:"Learning",day:1,mode:"timed",start:540,end:720,people:[person,other]};
  change(d,session);
  const id=d.sessions[0].id;
  const check=(minutes)=>{const rows=plannerWeekHours(d,0);assert.equal(rows.get(person).total,minutes);assert.equal(rows.get(other).total,180);};
  const outcome=(fields)=>change(d,{type:"attendance",session:id,person,...fields});
  check(180);
  for (let i=0;i<2;i++) {
    outcome({attendanceMode:"partial",attendStart:555,attendEnd:623});
    check(75);
  }
  outcome({attendanceMode:"absent"});
  check(0);
  outcome({attendanceMode:"full"});check(180);
  change(d,{...session,id,end:780});assert.equal(plannerWeekHours(d,0).get(person).training,240);
  assert.throws(()=>change(d,{type:"close",start:0,weeks:4}),/attendance/);
});
test("Monday partial training offsets only the attended part of the preceding Sunday Night", () => {
  const d=nurseFixture(), p=allocate(d,6,"Night").person;
  change(d,{type:"session",title:"Handover learning",day:7,mode:"timed",start:420,end:540,people:[p]});
  const totals=()=>[0,1].map(w=>plannerWeekHours(d,w).get(p).total);
  assert.deepEqual(totals(),[630,120]);
  const outcome={type:"attendance",session:d.sessions[0].id,person:p};
  change(d,{...outcome,attendanceMode:"partial",attendStart:450,attendEnd:510});
  assert.deepEqual(totals(),[660,60]);
  change(d,{...outcome,attendanceMode:"absent"});
  assert.deepEqual(totals(),[690,0]);
});

for (const category of ["Dependants’ leave (unpaid)","Unpaid leave"]) {
  test(category+" reduces cover and paid hours for individual shifts and whole weeks",()=>{
    const d=nurseFixture(),person=d.people[0].id;
    const early=allocate(d,5,"Early");
    allocate(d,6,"Late");
    const report=()=>periodReport(d,0,1)[0].total;
    const summary=()=>handoverRow(report());
    const book=fields=>change(d,{type:"booking",person,category,...fields});
    const cancel=()=>change(d,{type:"booking",id:d.ledger.bookings[0].id,rows:[]});
    book({rows:[{day:5,shift:early.id,start:450,end:510}]});
    assert.equal(summary()[category],60);
    assert.equal(summary()["Total hours"],780);
    assert.equal(summary()["Weekend hours"],780);
    assert.equal(summary()["Overtime hours"],360);
    assert.equal(plannerWeekHours(d,0).get(person).total,780);
    assert.deepEqual(dayAssignments(d,5)[0].available,[[5*1440+510,5*1440+870]]);
    cancel();
    assert.equal(summary()["Total hours"],840);
    book({week:0,weekMinutes:420});
    assert.equal(summary()[category],420);
    assert.equal(summary()["Total hours"],0);
    assert.equal(summary()["Overtime hours"],0);
    assert.equal(summary()["Weekend hours"],0);
    assert.equal(report()["Hours towards contract"],0);
    assert.equal(plannerWeekHours(d,0).get(person).total,0);
    assert.equal(dayAssignments(d,5).flatMap(a=>a.available).length,0);
    assert.throws(()=>validate(d,{...early,id:"replacement",day:2}),/booked leave|time off/i);
    cancel();
    assert.equal(summary()[category],0);
    assert.equal(summary()["Total hours"],840);
  });
}
