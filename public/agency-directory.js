// Directory entries describe current contacts. Bookings keep their own names and hours.
export const agencyNameKey = value => value.trim().toLocaleLowerCase("en-GB").replace(/\s+/g," ");
export const bookingAgencyId = booking => booking.agencyId ?? "legacy-"+agencyNameKey(booking.agency);

export function readAgencyDirectory(ledger) {
  if (ledger.agencyDirectory) return ledger.agencyDirectory;
  const agencies = new Map(), workers = new Map();
  // A legacy worker can have served several providers. Use their latest booking for the directory.
  for (const b of [...(ledger.agencyBookings ?? [])].sort((a,b)=>a.day-b.day)) {
    const agencyId = bookingAgencyId(b);
    if (!agencies.has(agencyId)) agencies.set(agencyId,{id:agencyId,name:b.agency,archived:false});
    if (b.workerId) workers.set(b.workerId,{id:b.workerId,name:b.name,agencyId,archived:false});
  }
  return {agencies:[...agencies.values()],workers:[...workers.values()]};
}

function profileText(value,limit,label) {
  if (value!=null && typeof value!=="string") throw Error("Enter a valid "+label+".");
  const text=(value ?? "").trim();
  if (text.length>limit) throw Error("Keep "+label+" within "+limit+" characters.");
  return text;
}

export function manageAgencyProfile(ledger,input) {
  const dir=readAgencyDirectory(ledger);
  const agency=input.type==="agencyProfile";
  const list=agency ? "agencies" : "workers";
  const records=dir[list], old=records.find(r=>r.id===input.id);
  if (input.id && !old) throw Error("This entry no longer exists. Reopen the directory.");
  let record;
  if (input.action==="save") {
    const name=profileText(input.name,100,"name"), email=profileText(input.email,254,"email address");
    if (!name) throw Error(agency ? "Enter an agency name." : "Enter the worker’s name.");
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw Error("Enter a valid email address.");
    record={id:old?.id ?? (agency ? "provider-" : "worker-")+crypto.randomUUID(),name,email,
      phone:profileText(input.phone,50,"telephone number"),notes:profileText(input.notes,2000,"notes"),archived:old?.archived ?? false};
    if (agency && records.some(r=>r.id!==record.id && agencyNameKey(r.name)===agencyNameKey(name)))
      throw Error("An agency with this name already exists. Check active and archived agencies.");
    if (!agency) {
      const parent=dir.agencies.find(a=>a.id===input.agencyId);
      if (!parent || (parent.archived && parent.id!==old?.agencyId)) throw Error("Choose an active agency.");
      record.agencyId=parent.id;
    }
  } else {
    if (!old) throw Error("Choose a directory entry first.");
    if (input.action==="delete") {
      ledger.agencyDirectory={...dir,[list]:records.filter(r=>r.id!==old.id)};
      if (agency) ledger.agencyDirectory.workers=dir.workers.filter(w=>w.agencyId!==old.id);
      return;
    }
    if (!["archive","restore"].includes(input.action)) throw Error("Unknown directory action.");
    record={...old,archived:input.action==="archive"};
  }
  record.version=(old?.version ?? 0)+1;
  ledger.agencyDirectory={...dir,[list]:old ? records.map(r=>r.id===old.id ? record : r) : [...records,record]};
}

// Stage changes until the booking passes its remaining checks, including double booking.
export function resolveAgencyBooking(ledger,input,booking,old) {
  const dir=readAgencyDirectory(ledger);
  let {agencies,workers}=dir;
  const sameAgency=old && agencyNameKey(old.agency)===agencyNameKey(booking.agency) &&
    (!input.agencyId || input.agencyId===bookingAgencyId(old));
  if (sameAgency) booking.agencyId=bookingAgencyId(old);
  else {
    let agency=input.agencyId ? agencies.find(a=>a.id===input.agencyId) :
      agencies.find(a=>agencyNameKey(a.name)===agencyNameKey(booking.agency));
    if (input.agencyId && !agency) throw Error("This agency was deleted. Choose another agency.");
    if (agency?.archived) throw Error("This agency is archived. Restore it or choose an active agency.");
    if (!agency) {
      agency={id:"provider-"+crypto.randomUUID(),name:booking.agency,archived:false};
      agencies=[...agencies,agency];
    }
    booking.agencyId=agency.id;
    booking.agency=agency.name;
  }
  if (booking.name) {
    if (sameAgency && old.workerId && input.workerId===old.workerId && booking.name===old.name) {
      booking.workerId=old.workerId;
    } else {
      const parent=agencies.find(a=>a.id===booking.agencyId);
      if (!parent || parent.archived) throw Error("Choose an active agency to assign a different worker.");
      let worker=input.workerId ? workers.find(w=>w.id===input.workerId) :
        !input.newWorker && workers.find(w=>w.agencyId===parent.id && agencyNameKey(w.name)===agencyNameKey(booking.name) && !w.archived);
      if (input.workerId && (!worker || worker.archived || !agencies.some(a=>a.id===worker.agencyId && !a.archived)))
        throw Error("Choose an active returning worker.");
      if (worker && agencyNameKey(worker.name)!==agencyNameKey(booking.name)) throw Error("Select the returning worker again.");
      if (!worker) {
        if (!input.newWorker && workers.some(w=>w.agencyId===parent.id && w.archived && agencyNameKey(w.name)===agencyNameKey(booking.name)))
          throw Error("A worker with this name is archived. Restore their profile or add a separate worker in the agency directory.");
        worker={id:"worker-"+crypto.randomUUID(),name:booking.name,agencyId:parent.id,archived:false};
        workers=[...workers,worker];
      }
      booking.workerId=worker.id;
      booking.name=worker.name;
    }
  }
  return {agencies,workers};
}
