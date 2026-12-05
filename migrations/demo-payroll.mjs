import {randomUUID} from "node:crypto";
import {demoRota} from "../seed.mjs";
import {activeShiftKinds,applyDecision,checkPickup,isFixedShiftKind,leaveTypes,nextPayrollStart,
  roleOn,saveMetadata,shiftCredit,shiftTemplates,validate} from "../public/core.js";
import {isArchived,roleList} from "../public/workforce.js";
import {readAgencyDirectory,agencyNameKey} from "../public/agency-directory.js";
import {auditChanges,auditSnapshot} from "../public/audit-model.js";
import {appendAudit} from "../audit.mjs";

const label = "Fictional payroll demonstration";
const courses = ["Manual Handling","Safeguarding","Medication"];
const providers = ["Nurseplus","TJL","A1 Care"];

export function fillPeriod(data) {
  const {ledger} = data;
  // The requested December 2026 example starts on 30 November unless Payroll
  // already has a selected period. Never reopen a signed or reserved week.
  const week = nextPayrollStart(ledger,ledger.payrollWindow?.start ?? 0,4);
  const start = week * 7;
  const stamp = new Date().toISOString();
  const decide = (type,fields) => applyDecision(data,{type,rev:ledger.rev,...fields},label,stamp);
  const fictional = new Map(demoRota().people.map(p=>[p.id,p.name]));
  const team = data.people.filter(p=>fictional.get(p.id)===p.name && p.eligible && !isArchived(data,p.id));
  const roster = [];
  const activeRoles = new Set(roleList(data).filter(r=>!r.archived).map(r=>r.id));
  decide("payrollWindow",{start:week,length:4});
  for (let offset=0; offset<28; offset++) {
    const day = start+offset;
    const kinds = activeShiftKinds(ledger,day).filter(k=>!isFixedShiftKind(k));
    if (!kinds.length) throw Error("No active named shifts for the payroll example.");
    const templates = shiftTemplates(data,day);
    const today = [];
    for (const [i,p] of team.entries()) {
      // Four days on and three off, staggered across staff and roles.
      if ((offset+i)%7>=4 || !activeRoles.has(roleOn(data,p,day))) continue;
      if (data.shifts.some(s=>s.person===p.id && s.day===day)) continue;
      const kind = kinds[(i+Math.floor(offset/7))%kinds.length];
      const parts = [templates[kind].slice(0,2)];
      if(offset===27 && parts[0][1]<parts[0][0]) continue;
      const shift = {id:randomUUID(),person:p.id,kind,parts,credit:shiftCredit(parts),day,status:"Confirmed",reason:label,rev:1};
      try { validate(data,shift); checkPickup(data,shift); }
      catch (error) {
        // Existing attendance, leave, training and firm agreements take precedence.
        if (error.agreementConflict || error.code==="STALE" || /overlap|during that interval|leave|booked|capacity|training|locked/i.test(error.message)) continue;
        throw error;
      }
      saveMetadata(data,shift,null,{},label);
      data.shifts.push(shift);
      today.push(shift);
    }
    if (!today.length) throw Error("No available fictional staff for day "+day+".");
    roster.push(today);
    ledger.rev+=today.length;
  }

  for (let w=0; w<4; w++) {
    for (const [i,category] of leaveTypes.entries()) {
      const candidates = roster[w*7+i].filter(s=>s.parts[0][1]-s.parts[0][0]>=60);
      const shift = candidates[(w+i)%candidates.length];
      if (!shift) throw Error("A daytime shift is required for the leave examples.");
      const [from,to] = shift.parts[0];
      const partial = (category==="Annual leave" || category==="Sick leave") && w%2===1;
      decide("booking",{person:shift.person,category,rows:[{shift:shift.id,day:shift.day,
        start:partial ? to-60 : from,end:to}],reason:label});
    }
    for (const [i,title] of courses.entries()) {
      const dayShifts = roster[w*7+4+i];
      const example = dayShifts.find(s=>s.parts[0][1]-s.parts[0][0]>=120);
      if (!example) throw Error("A two-hour daytime shift is required for training.");
      const start = example.parts[0][0], end=start+120;
      const people = dayShifts.filter(s=>s.parts[0][0]<=start && s.parts[0][1]>=end).slice(0,3).map(s=>s.person);
      decide("session",{day:example.day,title,mode:"timed",context:"on",start,end,people});
      const session=data.sessions.at(-1).id;
      for (const [n,person] of people.entries()) {
        const attendanceMode=n===1 && i===1 ? "leftSick" : n===2 && i===2 ? "sick" : "full";
        decide("attendance",{session,person,attendanceMode,reason:label,
          ...(attendanceMode==="leftSick" ? {attendStart:start+15,attendEnd:end-30} : {})});
      }
    }
  }
  for (const [i,name] of providers.entries()) {
    const findAgency = ()=>readAgencyDirectory(ledger).agencies.find(a=>agencyNameKey(a.name)===agencyNameKey(name));
    if (!findAgency()) decide("agencyProfile",{action:"save",name});
    const agency=findAgency();
    if(agency.archived) throw Error(name+" is archived.");
    const workerName=["Morgan Elm (Demo)","Alex Linden (Demo)","Casey Rowan (Demo)"][i];
    const findWorker=()=>readAgencyDirectory(ledger).workers.find(r=>r.agencyId===agency.id && r.name===workerName && !r.archived);
    if (!findWorker()) decide("agencyWorkerProfile",{action:"save",agencyId:agency.id,name:workerName,notes:label});
    for (let w=0;w<4;w++) {
      const choices=roster[w*7+i*2].filter(s=>s.parts[0][1]>s.parts[0][0]);
      const shift=choices.find(s=>ledger.shiftRoles[s.id]===["Registered nurse","Senior support","Support worker"][i]) ?? choices[0];
      if (!shift) throw Error("A daytime example is required for agency cover.");
      const {day,kind,parts}=shift;
      const status=w===0?"Attended":"Confirmed";
      decide("agencyBooking",{agency:agency.name,agencyId:agency.id,role:ledger.shiftRoles[shift.id],
        day,kind,parts,status,...(w!==3 ? {workerId:findWorker().id} : {}),...(status==="Attended" ? {intervals:parts.map(pair=>pair.map(t=>day*1440+t))} : {})});
    }
  }
  return {week,shifts:roster.flat()};
}

export async function importDemo(db) {
  return db.tx(async c=>{
    await c.query("SELECT pg_advisory_xact_lock(178331)");
    const data=await db.readRota(c);
    if (data.ledger.december2026Demo) return data.ledger.december2026Demo;
    const before=auditSnapshot(data);
    const {week,shifts}=fillPeriod(data);
    for (const s of shifts) await c.query(
      "INSERT INTO mh_shift(id,person,day,kind,parts,credit,status,reason,rev) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
      [s.id,s.person,s.day,s.kind,JSON.stringify(s.parts),s.credit,s.status,s.reason,s.rev]);
    const summary={week,shifts:shifts.length,days:28,courses:12,leaveBookings:16,agencyBookings:12};
    const op=randomUUID();
    for (const event of auditChanges(before,auditSnapshot(data),label,op)) await appendAudit(c,null,event);
    const {reservedLocks,...payload}=data.ledger;
    await c.query("UPDATE mh_ledger SET payload=$1 WHERE id=1",[JSON.stringify({...payload,december2026Demo:summary})]);
    return summary;
  });
}

// Read through the manager planner's data path after the import transaction commits.
export function verifyDemo(data) {
  const week = data.ledger.december2026Demo?.week;
  if (!Number.isSafeInteger(week)) throw Error("Missing demo payroll period.");
  const first = week*7;
  const inPeriod = r=>r.day>=first && r.day<first+28;
  const shifts = data.shifts.filter(s=>inPeriod(s) && s.status==="Confirmed" && s.reason===label);
  const days = new Set(shifts.map(s=>s.day)).size;
  if (days!==28) throw Error("Demo shifts cover "+days+" of the 28 planner days.");
  const training = data.sessions.filter(inPeriod);
  const agency = (data.ledger.agencyBookings ?? []).filter(inPeriod);
  for (const title of courses) if (!training.some(s=>s.title===title)) throw Error("Missing demo training: "+title);
  for (const name of providers) if (!agency.some(b=>agencyNameKey(b.agency)===agencyNameKey(name))) throw Error("Missing demo agency cover: "+name);
  const ids = new Set(shifts.map(s=>s.id));
  for (const category of leaveTypes)
    if (!data.ledger.bookings.some(b=>b.category===category && b.rows.some(r=>ids.has(r.shift))))
      throw Error("Missing demo booking: "+category);
  return {week,days,shifts:shifts.length};
}
