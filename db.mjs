import {prepareAudit,ensureAuditIndexes,backfillAuditBatch,appendAudit} from "./audit.mjs";
import {recoverPayrollDuties,auditSnapshot,auditChanges,operationAuditEvent,savedShiftEvents,rejectedWorkforceScope,rejectedShiftScope,rejectedTrainingScope,bookingRejection,rejectedAgencyScope} from "./public/audit-model.js";
import { Pool } from "pg";
import {fork} from "node:child_process";
import {once} from "node:events";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes, randomUUID } from "node:crypto";
import path from "node:path";
import { demoRota, originalDirectory, seed } from "./seed.mjs";
import {
  applyDecision,
  shiftCredit, alignShiftCredits, alignLeaveAttendance,
  upgradeLedger,
  initialLedger,
  validate, checkPickup, checkStaffingReview,
  saveMetadata,
  migrateShiftKinds,
  existingOperation, decisionReceipt, payrollPeriods, payrollOverlapError,
} from "./public/core.js";

async function startLocalDatabase(directory,port) {
  // A terminal interrupt reaches the HTTP process first. PostgreSQL stays up
  // while the server finishes requests that have already begun.
  const child=fork(new URL("./embedded-db.mjs",import.meta.url),[directory,String(port)],{
    detached:true,windowsHide:true,execArgv:[],stdio:["ignore","ignore","inherit","ipc"]
  });
  const exited=once(child,"exit");
  async function stop() {
    if (child.connected) child.disconnect();
    const [code,signal]=await exited;
    if (code!==0) throw Error("Local PostgreSQL stopped unexpectedly ("+(signal ?? code)+").");
  }
  try {
    const status=await Promise.race([
      once(child,"message").then(([message])=>message),
      exited.then(()=>{throw Error("Local PostgreSQL exited before it was ready.")})
    ]);
    if (!status.ready) throw Error(status.error || "Local PostgreSQL did not start.");
  } catch (error) {
    await stop().catch(()=>{});
    throw error;
  }
  return stop;
}

export async function database(initialRota = demoRota, beforeClose) {
  let stopCluster, pool, stopping;
  const disconnects = new Set();
  async function drainConnections() {
    await beforeClose?.();
    await pool?.end();
    await Promise.all(disconnects);
  }
  if (process.env.DATABASE_URL)
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
  else {
    const dir = path.resolve(process.env.ROTA_DATA || ".local/test-1-19");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const secret = path.join(dir, "db-password");
    if (!existsSync(secret))
      writeFileSync(secret, randomBytes(32).toString("hex"), {
        mode: 0o600,
        flag: "wx",
      });
    const password = readFileSync(secret, "utf8"),
      port = Number(process.env.ROTA_PG_PORT || 55440);
    stopCluster=await startLocalDatabase(dir,port);
    pool = new Pool({
      host: "127.0.0.1",
      port,
      user: "rota_local",
      password,
      database: "postgres",
    });
  }
  // pool.end() can resolve while idle clients are still disconnecting.
  // Wait for their sockets before sending the embedded server its stop signal.
  pool.on("error", error => console.error("Idle PostgreSQL connection closed", error.message));
  if (stopCluster) pool.on("connect", client => {
    const done = new Promise(resolve => client.once("end", resolve));
    disconnects.add(done);
    done.then(() => disconnects.delete(done));
  });
  async function tx(fn) {
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      const result = await fn(c);
      await c.query("COMMIT");
      return result;
    } catch (e) {
      await c.query("ROLLBACK");
      throw e;
    } finally {
      c.release();
    }
  }
  // Each Monday identifies exactly one payroll week. Keep its owning period on unlock.
  async function updateShiftCredits(c, ledger, shifts) {
    const changes = alignShiftCredits(ledger, shifts);
    for (const shift of changes)
      await c.query("UPDATE mh_shift SET credit=$2,rev=$3 WHERE id=$1", [shift.id, shift.credit, shift.rev]);
    return changes.length;
  }
  async function reserveWeeks(c,start,end,allowExisting) {
    await c.query(`INSERT INTO mh_payroll_week(week,period_start,period_end)
      SELECT w,$1::int,$2::int FROM generate_series($1::int,$2::int-1) AS w
      ${allowExisting ? "ON CONFLICT (week) DO NOTHING" : ""}`,
      [start,end]);
  }
  async function recoverLocks(c,ledger) {
    const signed = payrollPeriods(ledger);
    const reservations = (await c.query("SELECT DISTINCT period_start AS start, period_end AS weeks FROM mh_payroll_week")).rows;
    const missing = reservations.filter(r=>!signed.some(p=>(p.start ?? 0)===r.start && p.weeks===r.weeks));
    if (missing.length) ledger.reservedLocks = missing.map(r=>({...r,missingReport:true}));
  }
  function ledgerJSON(ledger) {
    const {reservedLocks, ...saved} = ledger;
    return JSON.stringify(saved);
  }
  async function checkReservedWeeks(c,start,end,resign) {
    const conflict = (await c.query(`SELECT period_start,period_end FROM mh_payroll_week
      WHERE week >= $1 AND week < $2 AND NOT ($3::boolean AND period_start=$1 AND period_end=$2)
      ORDER BY week LIMIT 1`,[start,end,resign])).rows[0];
    if (conflict) throw payrollOverlapError(conflict.period_start,conflict.period_end);
  }
  await tx(async c=>{
    await c.query("SELECT pg_advisory_xact_lock(178331)");
    await prepareAudit(c);
  });
  await ensureAuditIndexes(pool);
  while (await tx(backfillAuditBatch)) { /* resume at the committed event ID */ }
  await tx(async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(178331)");
    await c.query(`CREATE TABLE IF NOT EXISTS mh_decision_receipt(
      actor text NOT NULL, operation uuid NOT NULL, signature bytea NOT NULL, result jsonb NOT NULL,
      PRIMARY KEY(actor,operation))`);
    await c.query(`CREATE TABLE IF NOT EXISTS mh_person(id text PRIMARY KEY,name text NOT NULL,role text NOT NULL,eligible boolean NOT NULL);
   CREATE TABLE IF NOT EXISTS mh_shift(id text PRIMARY KEY,person text NOT NULL REFERENCES mh_person,day integer NOT NULL,kind text NOT NULL,parts jsonb NOT NULL,credit integer NOT NULL,status text NOT NULL,reason text NOT NULL,rev integer NOT NULL CHECK(rev>0));
   CREATE TABLE IF NOT EXISTS mh_session(id text PRIMARY KEY,title text NOT NULL,day integer NOT NULL,start integer NOT NULL,"end" integer NOT NULL,credit integer NOT NULL);
   CREATE TABLE IF NOT EXISTS mh_booking(session text REFERENCES mh_session,person text REFERENCES mh_person,PRIMARY KEY(session,person));
   CREATE TABLE IF NOT EXISTS mh_rules(version text PRIMARY KEY,minima jsonb NOT NULL);
   CREATE TABLE IF NOT EXISTS mh_audit(seq bigserial PRIMARY KEY,actor text NOT NULL,stamp timestamptz NOT NULL DEFAULT now(),previous jsonb,current jsonb NOT NULL,rule_version text REFERENCES mh_rules);`);
    await c.query(
      "CREATE TABLE IF NOT EXISTS mh_ledger(id integer PRIMARY KEY, payload jsonb NOT NULL); CREATE TABLE IF NOT EXISTS mh_decision_log(id bigserial PRIMARY KEY, actor text NOT NULL, stamp timestamptz DEFAULT now(), event jsonb NOT NULL)",
    );
    const existing = (await c.query("SELECT * FROM mh_shift ORDER BY day,id"))
      .rows;
    const upgrading = !!(await c.query("SELECT 1 FROM mh_person LIMIT 1")).rowCount;
    const baseline = upgrading ? seed(originalDirectory()) : initialRota();
    if (existing.length)
      baseline.ledger = initialLedger({ ...baseline, shifts: existing });
    await c.query("INSERT INTO mh_ledger VALUES(1,$1) ON CONFLICT DO NOTHING", [
      JSON.stringify(baseline.ledger),
    ]);
    const savedLedger = (
      await c.query("SELECT payload FROM mh_ledger WHERE id=1")
    ).rows[0].payload;
    await c.query(`CREATE TABLE IF NOT EXISTS mh_payroll_week(
      week integer PRIMARY KEY, period_start integer NOT NULL, period_end integer NOT NULL,
      CHECK (period_start <= week AND week < period_end))`);
    for (const period of payrollPeriods(savedLedger))
      await reserveWeeks(c,period.start ?? 0,period.weeks,true);
    await recoverLocks(c,savedLedger);
    if (!upgrading && !existing.length && initialRota === demoRota)
      await c.query("UPDATE mh_rules SET minima='[]'::jsonb WHERE version='manager-3' AND minima <> '[]'::jsonb");
    const needsShiftMigration = !!savedLedger.reliefTeams;
    for (const shift of migrateShiftKinds(savedLedger, existing))
      await c.query("UPDATE mh_shift SET kind=$2,reason=$3,rev=$4 WHERE id=$1",[shift.id,shift.kind,shift.reason,shift.rev]);
    const changedCredits = await updateShiftCredits(c, savedLedger, existing);
    const changedLeave=alignLeaveAttendance(savedLedger,existing);
    const missing=savedLedger.actuals.filter(a=>a.wholeShiftAbsent && !a.duties && !a.beforeDeparture?.intervals);
    const recovered=missing.length && recoverPayrollDuties(savedLedger,(await c.query(
      `SELECT event FROM mh_history WHERE event->>'type'='outcome' AND event->>'record'=ANY($1)
       AND event->>'outcome'='completed' AND event->'changes' ? 'category' ORDER BY id DESC`,
      [missing.map(a=>a.id)])).rows.map(row=>row.event));
    if (recovered) savedLedger.rev++;
    if (upgradeLedger(savedLedger, existing) || needsShiftMigration || changedCredits || changedLeave || recovered){
      await appendAudit(c,null,{action:"Upgrade rota storage",count:changedCredits+changedLeave+recovered});
      await c.query("UPDATE mh_ledger SET payload=$1 WHERE id=1", [
        ledgerJSON(savedLedger),
      ]);
    }
    const roleUpgrade = await c.query(
      "INSERT INTO mh_rules VALUES('manager-3',$1) ON CONFLICT DO NOTHING",
      [JSON.stringify(baseline.minima)],
    );
    if (!roleUpgrade.rowCount) return;
    const d = baseline;
    const additions = d.people.filter(
      (p) =>
        !upgrading ||
        !["Registered nurse", "Senior support", "Support worker"].includes(
          p.role,
        ),
    );
    const ids = new Set(additions.map((p) => p.id));
    const setupOperation=randomUUID();
    await appendAudit(c,null,{action:"Initialise roster",operation:setupOperation,count:additions.length});
    for (const p of additions)await appendAudit(c,null,{action:"Seed profile",operation:setupOperation,type:"profile",record:p.id,people:[p.id],names:[p.name],changes:{role:{before:null,after:p.role}}});
    for (const p of additions)
      await c.query("INSERT INTO mh_person VALUES ($1,$2,$3,$4)", [
        p.id,
        p.name,
        p.role,
        p.eligible,
      ]);
    const firstOpenDay =
      upgrading && savedLedger.closed ? savedLedger.closed.weeks * 7 : -1;
    for (const a of d.shifts.filter(
      (s) => ids.has(s.person) && s.day >= firstOpenDay,
    ))
      await c.query(
        "INSERT INTO mh_shift VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
        [
          a.id,
          a.person,
          a.day,
          a.kind,
          JSON.stringify(a.parts),
          a.credit,
          a.status,
          a.reason,
          a.rev,
        ],
      );
    if (upgrading) {
      const fixture = seed().ledger;
      for (const id of ids) savedLedger.contracts[id] = fixture.contracts[id];
      savedLedger.actuals.push(
        ...fixture.actuals.filter(
          (a) => ids.has(a.person) && a.day >= firstOpenDay,
        ),
      );
      savedLedger.rev++;
      await c.query("UPDATE mh_ledger SET payload=$1 WHERE id=1", [
        ledgerJSON(savedLedger),
      ]);
      return;
    }
    for (const s of d.sessions) {
      await c.query("INSERT INTO mh_session VALUES ($1,$2,$3,$4,$5,$6)", [
        s.id,
        s.title,
        s.day,
        s.start,
        s.end,
        s.credit,
      ]);
      for (const id of s.people)
        await c.query("INSERT INTO mh_booking VALUES ($1,$2)", [s.id, id]);
    }
    await c.query("INSERT INTO mh_rules VALUES ($1,$2)", [
      "fixture-1",
      JSON.stringify(d.minima),
    ]);
  });
  async function read(c) {
    const ledger = (await c.query("SELECT payload FROM mh_ledger WHERE id=1"))
      .rows[0].payload;
    await recoverLocks(c,ledger);
    return {
      ledger,
      people: (await c.query("SELECT * FROM mh_person ORDER BY id")).rows,
      shifts: (await c.query("SELECT * FROM mh_shift ORDER BY day,id")).rows
        .filter((s) => !ledger.withdrawn?.[s.id]),
      sessions: (
        await c.query(
          `SELECT s.*,array(SELECT person FROM mh_booking WHERE session=s.id ORDER BY person) AS people FROM mh_session s ORDER BY day`,
        )
      ).rows
        .filter((s) => !(ledger.sessions || []).some((x) => x.id === s.id))
        .concat(ledger.sessions || []),
      minima: (
        await c.query("SELECT minima FROM mh_rules WHERE version=$1", [
          "manager-3",
        ])
      ).rows[0].minima,
    };
  }
  return {
    pool,
    tx,
    readRota:read,
    read: (guard) =>
      tx(async (c) => {
        await c.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
        if (guard) await guard(c);
        return read(c);
      }),
    decision: (input, actor, guard) =>
      tx(async (c) => {
        await c.query("SELECT pg_advisory_xact_lock(178331)");
        const identity=guard ? await guard(c) : null;
        if(identity) actor=identity.username;
        const d = await read(c);
        const owner=identity?.account_id ?? actor;
        const operation=input.operation ?? randomUUID();
        if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(operation)) throw Error("Invalid save reference.");
        const params=[owner,operation,JSON.stringify(input)];
        if (input.operation) {
          const prior=(await c.query("SELECT result,signature=sha256(convert_to($3::jsonb::text,'UTF8')) AS matches FROM mh_decision_receipt WHERE actor=$1 AND operation=$2",params)).rows[0];
          if (prior?.matches) return prior.result;
          if (prior) throw Error("This save reference belongs to a different change.");
        }
        const before=auditSnapshot(d);
        const priorShiftCount=d.shifts.length;
        try {
          applyDecision(d,input,actor,new Date().toISOString());
        } catch (error) {
          if (["attendance","session","deleteTraining"].includes(input.type)) error.trainingAuditScope=rejectedTrainingScope(d,input);
          if (["contract","agreement","deleteAgreement","close","unlock","payrollWindow"].includes(input.type)) error.workforceAuditScope=rejectedWorkforceScope(d,input);
          if (["agencyBooking","deleteAgencyBooking"].includes(input.type)) error.agencyAuditScope=rejectedAgencyScope(d,input);
          if (input.type==="booking") error.bookingAuditScope=bookingRejection(d,input);
          if (["actual","departure","exceptionalPay","withdraw","copyWeek"].includes(input.type)) error.shiftAuditScope=rejectedShiftScope(d,"decision",input);
          throw error;
        }
        if (input.type==="actual" || input.type==="shiftNote") {
          const shift=d.shifts.find(s=>s.id===input.id && (input.type==="shiftNote" || s.status==="Confirmed"));
          if (shift) await c.query("UPDATE mh_shift SET rev=$2 WHERE id=$1",[shift.id,shift.rev]);
        }
        if(input.type==="copyWeek")for(const s of d.shifts.slice(priorShiftCount)){
          await c.query("INSERT INTO mh_shift VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",[s.id,s.person,s.day,s.kind,JSON.stringify(s.parts),s.credit,s.status,s.reason,s.rev]);
        }
        if (input.type === "unlock") await updateShiftCredits(c, d.ledger, d.shifts);
        if (input.type === "payrollWindow") {
          await checkReservedWeeks(c,input.start,input.start+input.length,false);
        }
        if (input.type === "close") {
          const {start,weeks,reopenedFrom} = d.ledger.closed;
          await checkReservedWeeks(c,start,weeks,reopenedFrom != null);
          await reserveWeeks(c,start,weeks,reopenedFrom != null);
        }
        if (input.type === "archiveStaff" && input.archived && guard) {
          const linked = (await c.query("SELECT username,account_id FROM mh_account WHERE person=$1 AND active FOR UPDATE",[input.person])).rows[0];
          if (linked) {
            if (linked.username === actor) throw Error("Another manager must archive your profile.");
            await appendAudit(c,identity,{action:"Deactivate archived account",type:"account",record:linked.account_id,operation,people:[input.person],names:[d.people.find(p=>p.id===input.person).name],changes:{active:{before:true,after:false}}});
            await c.query("UPDATE mh_account SET active=false WHERE username=$1",[linked.username]);
            await c.query("DELETE FROM mh_login WHERE username=$1",[linked.username]);
            await c.query("INSERT INTO mh_account_event(actor,target,action) VALUES ($1,$2,'archive')",[actor,linked.username]);
          }
        }
        if (input.type === "deleteTraining") {
          await c.query("DELETE FROM mh_booking WHERE session=$1",[input.id]);
          await c.query("DELETE FROM mh_session WHERE id=$1",[input.id]);
        }
        if (input.type === "profile") {
          const p = input.person
            ? d.people.find((p) => p.id === input.person)
            : d.people.at(-1);
          await c.query(
            "INSERT INTO mh_person VALUES($1,$2,$3,$4) ON CONFLICT(id) DO UPDATE SET name=excluded.name,role=excluded.role",
            [p.id, p.name, p.role, p.eligible],
          );
        }
        await c.query("UPDATE mh_ledger SET payload=$1 WHERE id=1", [
          ledgerJSON(d.ledger),
        ]);
        const changes=auditChanges(before,auditSnapshot(d),input.type,operation,input.type==="unlock"?String(input.reason).trim().slice(0,500):undefined);
        if(changes.length!==1 || input.type==="copyWeek")await appendAudit(c,identity,operationAuditEvent(input.type,operation,changes));
        for(const event of changes)await appendAudit(c,identity,event);
        const result=decisionReceipt(d,input);
        if (input.operation) await c.query("INSERT INTO mh_decision_receipt VALUES($1,$2,sha256(convert_to($3::jsonb::text,'UTF8')),$4)",[...params,result]);
        return result;
      }),
    save: (input, actor, guard) =>
      tx(async (c) => {
        await c.query("SELECT pg_advisory_xact_lock(178331)");
        const identity=guard ? await guard(c) : null;
        if(identity) actor=identity.username;
        const d = await read(c),
          prior = d.shifts.find((x) => x.id === input.id);
        const saved = existingOperation(d.ledger, input, actor);
        if (saved) return saved;
        if (input.id && (!prior || prior.rev !== input.rev))
          throw Object.assign(
            Error(
              "This shift or its attendance changed in another session. Reopen the shift to review its staffing impact.",
            ),
            { code: "STALE" },
          );
        const a = {
          id: input.id || randomUUID(),
          day: input.day,
          person: input.person,
          kind: input.kind,
          parts: input.parts,
          credit: shiftCredit(input.parts),
          reason: input.reason ?? "",
          status: "Confirmed",
          rev: (prior?.rev || 0) + 1,
        };
        try {
          validate(d,{...a,secondDayOffset:input.secondDayOffset},{agreementOverride:input.agreementOverride});
          checkPickup(d,a,input.pickup);
          checkStaffingReview(d,prior,a,input.reviewedStaffing,input.intendedRole);
        } catch (error) {
          // Capture the rejected operation while this transaction still owns the rota lock.
          error.shiftAuditScope=rejectedShiftScope(d,"shift",input);
          throw error;
        }
        await c.query(
          `INSERT INTO mh_shift VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(id) DO UPDATE SET person=excluded.person,day=excluded.day,kind=excluded.kind,parts=excluded.parts,credit=excluded.credit,status=excluded.status,reason=excluded.reason,rev=excluded.rev`,
          [
            a.id,
            a.person,
            a.day,
            a.kind,
            JSON.stringify(a.parts),
            a.credit,
            a.status,
            a.reason,
            a.rev,
          ],
        );
        await c.query(
          "INSERT INTO mh_audit(actor,previous,current,rule_version) VALUES ($1,$2,$3,$4)",
          [
            actor,
            prior ? JSON.stringify({...prior,reason:undefined}) : null,
            JSON.stringify({...a,reason:undefined}),
            "manager-3",
          ],
        );
        const before=auditSnapshot(d);
        saveMetadata(d, a, prior, input, actor);
        d.shifts=d.shifts.filter(s=>s.id!==a.id).concat(a);
        d.ledger.rev++;
        await c.query("UPDATE mh_ledger SET payload=$1 WHERE id=1", [
          ledgerJSON(d.ledger),
        ]);
        const after=auditSnapshot(d);
        const operation=/^[a-zA-Z0-9_-]{1,100}$/.test(input.operation||"")?input.operation:randomUUID();
        const events=savedShiftEvents(before,after,a,prior,operation);
        for (const event of events) await appendAudit(c,identity,event);
        return a;
      }),
    close: () => (stopping ??= drainConnections().finally(() => stopCluster?.())),
  };
}
