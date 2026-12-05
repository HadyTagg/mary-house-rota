// Standalone simulation. This entire file and its data are fictional.
const storeKey = "mary-house-sim-test-1-19",
  authKey = "mary-house-view-test-1-19";
const fresh = () => ({
  rota: structuredClone(fixture),
  accounts: [{
      username: "rowan.ellis",
      name: "Rowan Ellis",
      access: "Manager",
      active: true,
      revision: 1,
      pass: "Rowan-Demo-26",
    }],
});
let backing = fresh(),
  loginState = null,
  address = "/";
try {
  loginState = JSON.parse(sessionStorage.getItem(authKey));
} catch {}
async function demoVerifier(password, salt) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      iterations: 180000,
      salt: new TextEncoder().encode(salt),
    },
    key,
    256,
  );
  return Array.from(new Uint8Array(bits), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
async function setDemoPassword(a, p) {
  const salt = crypto.randomUUID(),
    hash = await demoVerifier(p, salt);
  a.pass = { salt, hash };
}
async function demoMatches(a, p) {
  return typeof a.pass === "string"
    ? a.pass === p
    : a.pass?.hash === (await demoVerifier(p, a.pass.salt));
}
// Keep existing local snapshots readable. Larger previews spill into IndexedDB.
const databaseMarker = "@mary-house-indexeddb";
let databaseBacked = false;
async function databaseRecord(value) {
  const db = await new Promise((resolve, reject) => {
    const open = indexedDB.open("Mary House rota previews", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("rotas");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => resolve(open.result);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("rotas", value === undefined ? "readonly" : "readwrite");
      const records = tx.objectStore("rotas");
      const request = value === undefined ? records.get(storeKey) : records.put(value, storeKey);
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
async function readSaved() {
  const local = localStorage.getItem(storeKey);
  if (local !== null && local !== databaseMarker) {
    databaseBacked = false;
    return JSON.parse(local);
  }
  // A full origin may have no space for even a marker on its first save.
  let saved;
  try {
    saved = await databaseRecord();
  } catch (error) {
    if (local === databaseMarker || databaseBacked ||
        !["ReferenceError", "SecurityError", "InvalidStateError"].includes(error?.name)) throw error;
  }
  databaseBacked = saved !== undefined;
  if (local === databaseMarker && !databaseBacked) throw Error("Missing saved preview");
  return saved;
}
async function save() {
  try {
    if (!databaseBacked) {
      try {
        localStorage.setItem(storeKey, JSON.stringify(backing));
        return;
      } catch (error) {
        if (!["QuotaExceededError", "NS_ERROR_DOM_QUOTA_REACHED", "SecurityError"].includes(error.name)) throw error;
      }
    }
    await databaseRecord(backing);
    if (!databaseBacked && localStorage.getItem(storeKey) !== null) {
      // Only switch an existing snapshot after the database transaction commits.
      localStorage.setItem(storeKey, databaseMarker);
    }
    databaseBacked = true;
  } catch {
    throw Object.assign(Error("The browser could not save the rota. Allow browser storage or free up disk space, then retry the change."), {status:507});
  }
}
const remember = (s) => {
  if (s) s.expires ??= Date.now() + sessionLifetimeSeconds * 1000;
  loginState = s;
  try {
    if (s) sessionStorage.setItem(authKey, JSON.stringify(s));
    else sessionStorage.removeItem(authKey);
  } catch {}
};
// Older simulated sessions did not store their creation time. Start their clock on first use.
if (loginState && loginState.expires == null) remember(loginState);
const identity = () =>
  backing.accounts.find(
    (a) =>
      a.username === loginState?.username &&
      a.revision === loginState.revision && loginState.expires > Date.now() &&
      (!a.deadline || a.deadline > Date.now()) &&
      a.active,
  );
const reject = (message, status = 422) => {
  throw Object.assign(Error(message), { status });
};
function draw(path,restoring=false) {
  address = path;
  history.replaceState({...history.state,rotaRoute:path,signedReport:restoring ? history.state?.signedReport : null},"");
  const account = identity();
  const route = path.split("?")[0];
  const managerPage = account?.access === "Manager" && !account.temporary && Object.hasOwn(managerTabs,route);
  const frame = document.createElement("iframe");
  frame.allowFullscreen = true;
  frame.title = "Mary House fictional test workspace";
  frame.srcdoc = (managerPage ? pages.manager : pages.portal)
    .replace("__MARY_ROUTE__", () => JSON.stringify(address));
  document.querySelector("#screen").replaceChildren(frame);
}
let requestQueue = Promise.resolve();
const simulator = (window.MarySimulator = {
  path: () => address.split("?")[0],
  search: () => address.split("?")[1] || "",
  navigate: draw,
  replaceRoute(path, source) {
    if (source !== document.querySelector("#screen iframe")?.contentWindow || path === address) return;
    address = path;
    history.replaceState({...history.state,rotaRoute:path},"");
  },
  fetch(raw, init = {}) {
    const run = () => previewRequest(raw,init);
    if (navigator.locks) return navigator.locks.request(storeKey,run);
    const result = requestQueue.then(run);
    requestQueue = result.catch(() => {});
    return result;
  },
});
function demoEvent(a,event){
  const list=(backing.audit??=[]);
  if (event.record && (!event.outcome || event.outcome==="completed")) {
    const previous=list.findLast(e=>e.type===event.type && e.record===event.record && e.outcome==="completed");
    if (previous) event.related=previous.id;
  }
  const spans=auditSpans(event);
  if (spans.length && event.action!=="unlock" && (!event.outcome || event.outcome==="completed")) {
    const unlock=list.findLast(e=>e.type==="payroll unlock" && e.outcome==="completed" && auditSpans(e).some(([lo,hi])=>spans.some(([a,b])=>a<=hi && b>=lo)));
    if (unlock) event.lastUnlock=unlock.id;
  }
  const person=backing.rota.people.find(p=>p.id===a?.person);
  list.push({id:String(list.length+1),stamp:new Date().toISOString(),operation:crypto.randomUUID(),source:"browser demo",outcome:"completed",
    actor:a?{id:a.auditId??(a.auditId=crypto.randomUUID()),username:a.username,name:person?.name||a.name,role:a.access}:null,...event});
}
function demoSearch(input,a){
  const x=auditFilters(input), exportAll=input.export===true;
  const words=x.q && auditSearchTerms(x.q);
  const all=backing.audit||[],anchor=Math.min(Number(x.anchor||all.length),all.length);
  const contains=(v,q)=>JSON.stringify(v??"").toLowerCase().includes(q.toLowerCase());
  const {first,last}=auditDateBounds(x);
  let historicSpans;
  function dates(e) {
    // Older leave and shift records may rely on a previous shift or a sibling outcome.
    const rows=[...(e.changes?.rows?.before || []),...(e.changes?.rows?.after || [])];
    const legacy=(e.type==="shift" && !e.spans) || (e.type==="leave" && rows.some(r=>r.shift && !r.span));
    if (!legacy) return auditSpans(e);
    if (!historicSpans) {
      historicSpans=new Map();
      const parts=new Map(),outcomes=auditContext(all);
      for (const old of all) {
        if (old.type==="shift" || old.type==="leave") historicSpans.set(old.id,auditSpans(old,parts.get(old.record),parts,outcomes));
        if (old.type==="shift" && old.changes?.parts) parts.set(old.record,old.changes.parts.after);
      }
    }
    return historicSpans.get(e.id);
  }
  const rows=[];
  let more=false;
  for (let index=Math.min(anchor,Number(x.before||Infinity)-1,all.length)-1;index>=0;index--) {
    const e=all[index];
    if ((x.id && e.id!==x.id) || (x.operation && e.operation!==x.operation) ||
        (x.actor && !contains(e.actor,x.actor)) || (x.person && !e.people?.includes(x.person) && !contains(e.names,x.person)) ||
        (x.area && auditArea(e.action)!==x.area) || (x.action && e.action!==x.action) || (x.outcome && e.outcome!==x.outcome) ||
        (x.withChanges && (e.outcome!=="completed" || !Object.keys(e.changes||{}).length)) ||
        (x.since && Date.parse(e.stamp)<Date.parse(x.since)) || (x.until && Date.parse(e.stamp)>Date.parse(x.until))) continue;
    if (words) {
      const terms=new Set(auditEventTerms(e));
      if (!words.length || !words.every(word=>terms.has(word))) continue;
    }
    const spans=dates(e);
    if ((x.first || x.last) && !spans.some(([lo,hi])=>(!x.first || hi>=first) && (!x.last || lo<=last))) continue;
    if (!exportAll && rows.length===25) { more=true;break; }
    rows.push({...e,spans,...(["contract","payroll unlock"].includes(e.type) && spans.length ? {last:spans.at(-1)[1]} : {})});
  }
  const overview=input.overview===true ? ["completed","blocked","failed"].map(outcome=>{
    const entry=all.findLast(e=>+e.id<=anchor && e.outcome===outcome && (outcome!=="completed" || Object.keys(e.changes||{}).length));
    return {outcome,id:entry?.id,stamp:entry?.stamp,action:entry?.action};
  }) : undefined;
  demoEvent(a,{scope:{...x,anchor:String(anchor)},action:exportAll?"Export audit CSV":x.id?"View audit event":"Search audit",count:rows.length});
  return {rows,anchor,overview,more,coverage:backing.audit[0].stamp};
}
async function previewRequest(raw, init) {
    try {
      try {
        backing = (await readSaved()) ?? fresh();
      } catch {
        throw Error("The saved preview could not be read. Open the HTML file in the same browser and allow browser storage.");
      }
      const u = new URL(raw, "https://preview.invalid"),
        r = u.pathname.slice(5),
        x = init.body ? JSON.parse(init.body) : {},
        a = identity();
      if(!backing.audit){demoEvent(null,{action:"Audit coverage began"});await save();}
      let result = { ok: true };
      const d = backing.rota;
      if (!d.people.length && !d.shifts.length && d.minima.length) {
        d.minima=[]; await save();
      }
      if (d.ledger.reliefTeams) { migrateShiftKinds(d.ledger,d.shifts); await save(); }
      if (r === "login") {
        const acct = backing.accounts.find(
          (v) =>
            v.username === String(x.username).toLowerCase().trim() &&
            v.active &&
            v.pass &&
            (!v.deadline || v.deadline > Date.now()),
        );
        if (!acct || !(await demoMatches(acct, x.password)))
          reject("Username or password incorrect.", 401);
        demoEvent(acct,{action:"Sign in"});await save();
        remember({ username: acct.username, revision: acct.revision });
      } else if (r === "logout") {
        demoEvent(a,{action:"Sign out"});await save();
        remember(null);
      } else {
        if (!a)
          reject("Sign in to continue.", 401);
        if (r === "me")
          result = {
            username: a.username,
            access: a.access,
            label: d.people.find(p => p.id === a.person)?.name ?? a.name,
            temporary: !!a.temporary,
          };
        else if (r === "password") {
          if (
            !a.temporary ||
            typeof x.password !== "string" ||
            x.password.length < 12 ||
            x.password.length > 128 ||
            (await demoMatches(a, x.password))
          )
            reject("Choose a different password of 12–128 characters.");
          await setDemoPassword(a, x.password);
          demoEvent(a,{action:"Change password",type:"account",record:a.auditId??(a.auditId=crypto.randomUUID()),
            people:[a.person].filter(Boolean),names:[d.people.find(p=>p.id===a.person)?.name ?? a.name]});
          a.temporary = false;
          delete a.deadline;
          a.revision++;
          await save();
          remember({ username: a.username, revision: a.revision });
        } else {
          if (a.temporary) reject("Set your own password.", 403);
          if (r === "planner" || r === "planner-version") {
            const week=requiredPlannerWeek(u.searchParams.get("week"));
            if (r==="planner-version") {
              const issue = latestPublication(d.ledger,week);
              result = issue ? {week,published:true,version:issue.version} : {week,published:false};
            } else {
              demoEvent(a,{action:"View published planner",first:week*7,last:week*7+6});await save();
              result=publishedWeek(d,week,undefined,a.person,u.searchParams.get("layout")==="compact");
            }
          } else {
            if (a.access !== "Manager") reject("Manager access required.", 403);
            const aligned=alignShiftCredits(d.ledger,d.shifts).length;
            const changedLeave=alignLeaveAttendance(d.ledger,d.shifts);
            const recovered=d.ledger.actuals.some(r=>r.wholeShiftAbsent && !r.duties && !r.beforeDeparture?.intervals) &&
              recoverPayrollDuties(d.ledger,[...backing.audit].reverse());
            if (recovered) d.ledger.rev++;
            if (upgradeLedger(d.ledger,d.shifts) || aligned || changedLeave || recovered) await save();
            if(r==="audit"){result=demoSearch(x,a);await save();}
            else if(r==="view"){if (!x.operation || !backing.audit.some(e=>e.operation===x.operation && e.actor?.id===a.auditId && e.action==="View "+x.view && e.outcome==="completed")) demoEvent(a,{...(x.operation?{operation:x.operation}:{}),action:"View "+x.view,first:x.first,last:x.last,people:[x.person].filter(Boolean),names:d.people.filter(p=>p.id===x.person).map(p=>p.name),record:typeof x.record==="string" ? x.record.slice(0,100) : undefined});await save();}
            else if (r === "rota") { demoEvent(a,{action:"Load manager workspace"});await save();result={...d, actor:a.username}; }
            else if (r==="decision-status") result={receipt:backing.receipts?.[a.username+"/"+x.operation]?.result ?? null};
            else if (r === "decision") {
              const key=a.username+"/"+x.operation;
              const signature=x.operation && Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(x))))).join(",");
              const receipt=x.operation && backing.receipts?.[key];
              if (receipt) {
                if (receipt.signature!==signature) reject("This save reference belongs to a different change.");
                return {ok:true,status:200,json:async()=>structuredClone(receipt.result)};
              }
              const next = structuredClone(d);
              applyDecision(next, x, a.username, new Date().toISOString());
              if (x.type === "unlock") alignShiftCredits(next.ledger,next.shifts);
              if (x.type === "archiveStaff" && x.archived) {
                const linked = backing.accounts.find(v => v.person === x.person && v.active);
                if (linked?.username === a.username) reject("Another manager must archive your profile.");
                if (linked) { linked.active = false; linked.revision++; }
              }
              const op=x.operation || crypto.randomUUID();
              const changes=auditChanges(auditSnapshot(d),auditSnapshot(next),x.type,op,x.type==="unlock"?x.reason:undefined);
              if(changes.length!==1 || x.type==="copyWeek")demoEvent(a,operationAuditEvent(x.type,op,changes));
              for(const change of changes)demoEvent(a,change);
              result=decisionReceipt(next,x);
              if (x.operation) (backing.receipts??={})[key]={signature,result};
              backing.rota = next;
              await save();
            } else if (r === "shift") {
              Object.assign(x, { status: "Confirmed", reason: x.reason ?? "", credit: shiftCredit(x.parts) });
              const done = existingOperation(d.ledger, x, a.username);
              if (done)
                return { ok: true, status: 200, json: async () => done };
              const prior = d.shifts.find((s) => s.id === x.id);
              if (x.id && (!prior || prior.rev !== x.rev))
                reject("This shift or its attendance changed in another session. Reopen the shift to review its staffing impact.", 409);
              validate(d, x, {agreementOverride:x.agreementOverride});
              checkPickup(d,x,x.pickup);
              checkStaffingReview(d,prior,x,x.reviewedStaffing,x.intendedRole);
              const s = {
                person:x.person, day:x.day, kind:x.kind, parts:x.parts, credit:x.credit, status:x.status, reason:x.reason,
                id: x.id || crypto.randomUUID(),
                rev: (prior?.rev || 0) + 1,
              };
              const before=auditSnapshot(d);
              saveMetadata(d, s, prior, x, a.username);
              d.shifts = d.shifts.filter((v) => v.id !== s.id).concat(s);
              d.ledger.rev++;
              for(const event of savedShiftEvents(before,auditSnapshot(d),s,prior,x.operation||crypto.randomUUID()))demoEvent(a,event);
              await save();result = s;
            } else if (r === "accounts" && !init.body) {
              demoEvent(a,{action:"View accounts"});await save();
              result = {
                accounts: backing.accounts.map((v) => ({
                  username: v.username,
                  person: v.person,
                  name: d.people.find((p) => p.id === v.person)?.name || v.name,
                  access: v.access,
                  active: v.active,
                  pending: !v.pass,
                  temporary: !!v.temporary,
                })),
                people: d.people
                  .filter(
                    (p) => !isArchived(d,p.id) && !backing.accounts.some((v) => v.person === p.id),
                  )
                  .map(({ id, name }) => ({ id, name })),
              };
            } else if (r === "accounts") {
              const username = String(x.username || "")
                .toLowerCase()
                .trim();
              let target = backing.accounts.find(
                (v) => v.username === username,
              );
              if (
                !/^[a-z0-9._-]{2,64}$/.test(username) ||
                !["Staff", "Manager"].includes(x.access ?? "Staff")
              )
                reject("Check the username and access level.");
              if ((x.action === "create" || (x.action === "access" && x.active)) &&
                isArchived(d, x.action === "create" ? x.person : target?.person))
                reject("Restore this staff profile before enabling an account.");
              if (x.action === "create") {
                const p = d.people.find((p) => p.id === x.person);
                if (
                  !p ||
                  target ||
                  backing.accounts.some((v) => v.person === x.person)
                )
                  reject("Choose an unused profile and username.");
                target = {
                  username,
                  person: p.id,
                  name: p.name,
                  access: x.access || "Staff",
                  active: true,
                  revision: 0,
                };
                backing.accounts.push(target);
              }
              if (!target) reject("Unknown account.");
              if (x.action === "access") {
                if (
                  target.active &&
                  target.access === "Manager" &&
                  (!x.active || x.access === "Staff") &&
                  !backing.accounts.some(
                    (v) =>
                      v !== target &&
                      v.active &&
                      v.access === "Manager" &&
                      v.pass && (!v.deadline || v.deadline > Date.now()),
                  )
                )
                  reject("Keep at least one active manager.");
                target.active = x.active;
                target.access = x.access;
              } else if (["create", "reset"].includes(x.action)) {
                const temp = crypto.randomUUID();
                await setDemoPassword(target, temp);
                target.temporary = true;
                target.deadline = Date.now() + temporaryPasswordLifetimeSeconds * 1000;
                result = { username, temporaryPassword: temp };
              } else reject("Unknown account action.");
              demoEvent(a,{action:"Account "+x.action,type:"account",record:target.auditId??(target.auditId=crypto.randomUUID()),target:username,names:[d.people.find(p=>p.id===target.person)?.name ?? target.name],people:[target.person].filter(Boolean)});
              target.revision++;
              await save();
            } else reject("Unknown request.", 404);
          }
        }
      }
      return {
        ok: true,
        status: 200,
        json: async () => structuredClone(result),
      };
    } catch (e) {
      try{
        backing=await readSaved();
        if(backing && e.status !== 507){const r=new URL(raw,"https://preview.invalid").pathname.slice(5);
          const x=init.body?JSON.parse(init.body):{};
          const scope=r==="decision" && x.type==="booking" ? bookingRejection(backing.rota,x) : {};
          const person=x.person;
          const workforceScope=r==="decision" ? rejectedWorkforceScope(backing.rota,x) : {};
          const trainingScope=r==="decision" && ["attendance","session","deleteTraining"].includes(x.type) ? rejectedTrainingScope(backing.rota,x) : {};
          const agencyScope=r==="decision" && ["agencyBooking","deleteAgencyBooking"].includes(x.type) ? rejectedAgencyScope(backing.rota,x) : {};
          const shiftScope=rejectedShiftScope(backing.rota,r,x);
          demoEvent(r==="login"?null:identity(),{action:rejectedAuditAction("/api/"+r,x),
            ...(typeof x.operation==="string" && /^[\w-]{1,100}$/.test(x.operation) ? {operation:x.operation} : {}),attemptedUsername:r==="login"?x.username:undefined,
            outcome:r==="login" || e.status>=500 ? "failed" : "blocked",first:x.day,last:x.day,explanation:e.conflictScope?(e.conflictExplanation ?? "Overlapping duties"):/lock/i.test(e.message)?"Payroll locked":e.code==="STALE" || e.status===409?"Stale revision":undefined,people:[person].filter(Boolean),names:backing.rota.people.filter(p=>p.id===person).map(p=>p.name),...scope,...agencyScope,...workforceScope,...trainingScope,...shiftScope,...rejectedConflictScope(e.conflictScope,shiftScope.spans ? shiftScope : scope)});await save();}
      }catch{}
      backing ??= fresh();
      return {
        ok: false,
        status: e.status || (e.code === "STALE" ? 409 : 422),
        json: async () => ({ error: e.message }),
      };
    }
}
window.addEventListener("message", async (e) => {
  const frame = document.querySelector("#screen iframe");
  if (e.source !== frame?.contentWindow) return;
  const m = e.data;
  if (m?.type === "mh-go") {
    const route = typeof m.path === "string" && /^(\/[a-z]*)(?:\?week=-?\d+)?$/.exec(m.path)?.[1];
    if (!Object.hasOwn(managerTabs,route) && !["/", "/planner", "/accounts", "/audit"].includes(route)) return;
    draw(m.path);
    return;
  }
  if (
    m?.type !== "mh-request" ||
    typeof m.url !== "string" ||
    !m.url.startsWith("/api/")
  )
    return;
  let reply;
  try {
    const result=await simulator.fetch(m.url,m.init);
    reply={status:result.status,ok:result.ok,value:await result.json()};
  } catch {
    reply={status:0,ok:false,value:{error:"The preview response was interrupted."}};
  }
  if (frame===document.querySelector("#screen iframe"))
    e.source.postMessage({type:"mh-result",id:m.id,...reply},"*");
});
window.addEventListener("pageshow", (e) => {
  if (e.persisted) draw("/");
});
async function openPreview() {
  try { backing = (await readSaved()) ?? backing; } catch { /* Requests report storage errors in the workspace. */ }
  draw(history.state?.rotaRoute ?? (history.state?.signedReport ? "/manager" : "/"),true);
}
openPreview();
