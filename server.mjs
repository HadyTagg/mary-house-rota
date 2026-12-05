import {rejectedAuditAction} from "./public/audit-actions.js";
import {sendAuditDownload} from "./audit-download.mjs";
import {managerTabs} from "./public/manager-routes.js";
import {requiredPlannerWeek} from "./public/rota-time.js";
import {sessionLifetimeSeconds} from "./account-lifetimes.mjs";
import {rejectedWorkforceScope,rejectedConflictScope,bookingRejection,rejectedTrainingScope,rejectedShiftScope,rejectedAgencyScope} from "./public/audit-model.js";
import {auditQuery,appendAudit} from "./audit.mjs";
import http from "node:http";
import { readFile } from "node:fs/promises";
import { database } from "./db.mjs";
import { accountStore, denied } from "./accounts.mjs";
import { publishedWeek } from "./published.mjs";
const onRailway = Boolean(process.env.RAILWAY_ENVIRONMENT_ID);
if (onRailway && !process.env.DATABASE_URL)
  throw new Error("Set DATABASE_URL to the Railway PostgreSQL service before starting the rota.");
let server;
function drainRequests() {
  if (server?.listening) return new Promise(resolve => server.close(resolve));
}
const db = await database(undefined, drainRequests),
  accounts = await accountStore(db);
// Verify this one-time release on the database used by the HTTP process.
const demoRelease = process.env.RAILWAY_PUBLIC_DOMAIN === "mary-house-rota-production.up.railway.app" ||
  (process.env.RAILWAY_ENVIRONMENT_ID === "f83d9ab8-3219-4f76-99ca-204521fd72ba" &&
   process.env.RAILWAY_SERVICE_ID === "13f6bc1e-5579-42c6-9784-f46e59b49f2b");
if (demoRelease) {
  if (!process.env.DATABASE_URL) throw Error("The demo release requires the production PostgreSQL connection.");
  const {importDemo,verifyDemo} = await import("./migrations/demo-payroll.mjs");
  await importDemo(db);
  console.log("Verified demo payroll in the live manager rota",verifyDemo(await db.read()));
}
const contentTypes = {
  html: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  png: "image/png",
};
const publicFiles = {
  "/": "portal.html",
  "/staff-picker.js": "staff-picker.js",
  "/shift-names.js": "shift-names.js",
  "/rota-time.js": "rota-time.js",
  "/manager-routes.js": "manager-routes.js",
  "/planner-card.js": "planner-card.js",
  "/ui-icons.js": "ui-icons.js",
  "/access.js": "access.js",
  "/audit-actions.js":"audit-actions.js",
  "/audit-screen.js":"audit-screen.js",
  "/audit-csv.js":"audit-csv.js",
  "/portal.js": "portal.js",
  "/typography.css": "typography.css",
  "/martha-trust-logo.png": "martha-trust-logo.png",
  "/martha-blue-pelargonium.png": "martha-blue-pelargonium.png",
  "/martha-green-daisy.png": "martha-green-daisy.png",
  "/martha-pink-daisy.png": "martha-pink-daisy.png",
  "/martha-yellow-geranium.png": "martha-yellow-geranium.png",
  "/style.css": "style.css",
};
const managerFiles = {
  "/manager": "index.html",
  "/role-reorder.js": "role-reorder.js",
  "/app.js": "app.js",
  "/settings-timeline.js": "settings-timeline.js",
  "/workforce.js": "workforce.js",
  "/agency-directory.js": "agency-directory.js",
  "/core.js": "core.js",
  "/team-directory.js": "team-directory.js",
  "/published-planner.js": "published-planner.js",
};
server = http.createServer(async (req, res) => {
  res.setHeader("Cache-Control", "no-store, private, max-age=0");
  res.setHeader("Vary", "Cookie");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  );
  const json = (status, value) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(value));
  };
  const file = async (name, status = 200) => {
    const content = await readFile(new URL("public/" + name, import.meta.url));
    res.writeHead(status, {
      "Content-Type": contentTypes[name.split(".").pop()],
    });
    res.end(content);
  };
  const url = new URL(req.url, "http://localhost"),
    r = url.pathname,
    post = req.method === "POST",
    get = req.method === "GET";
  const token = /(?:^|;\s*)mh_test_session=([a-f0-9]{64})(?:;|$)/.exec(
    req.headers.cookie || "",
  )?.[1];
  const cookie = (t) =>
    res.setHeader(
      "Set-Cookie",
      "mh_test_session=" +
        (t || "") +
        "; Path=/; HttpOnly; SameSite=Strict; Max-Age=" +
        (t ? sessionLifetimeSeconds : 0) +
        (onRailway || req.socket.encrypted ? "; Secure" : ""),
    );
  const guard = (required) => (c) => accounts.session(c, token, required);
  let input={};
  const body = async () => {
    let buf = "";
    for await (const b of req) {
      buf += b;
      if (buf.length > 65536) throw denied("Request too large.", 413);
    }
    try {
      const x = JSON.parse(buf);
      if (!x || Array.isArray(x) || typeof x !== "object") throw Error();
      input=x;return x;
    } catch {
      throw denied("Invalid request.", 400);
    }
  };
  try {
    if (get && demoRelease && r === "/health/demo-payroll") { res.writeHead(204); res.end(); return; }
    if (get && Object.hasOwn(publicFiles, r)) return await file(publicFiles[r]);
    if (
      post &&
      (req.headers["content-type"]?.split(";")[0] !== "application/json" ||
        req.headers["sec-fetch-site"] === "cross-site" ||
        (req.headers.origin &&
          req.headers.origin !== "http://" + req.headers.host &&
          req.headers.origin !== "https://" + req.headers.host))
    )
      throw denied("Request not permitted.");
    if (post && r === "/api/login") {
      cookie(
        await accounts.login(await body(), req.socket.remoteAddress, token),
      );
      return json(200, { ok: true });
    }
    if (post && r === "/api/logout") {
      await accounts.logout(token);
      cookie(null);
      res.setHeader("Clear-Site-Data", '"cache", "storage"');
      return json(200, { ok: true });
    }
    if (post && r === "/api/password") {
      cookie(await accounts.ownPassword(token, await body()));
      return json(200, { ok: true });
    }
    if (get && r === "/api/me")
      return json(
        200,
        await db.tx((c) => accounts.session(c, token, null, true)),
      );
    if (get && r === "/planner") {
      await db.tx(guard());
      return await file("portal.html");
    }
    if (get && ["/api/planner","/api/planner-version"].includes(r)) {
      const week=requiredPlannerWeek(url.searchParams.get("week"));
      if (r === "/api/planner-version") {
        const issue = await db.tx(async c => {
          await guard()(c);
          const {rows} = await c.query(
            `SELECT issue->'version' AS version FROM mh_ledger,
              jsonb_array_elements(payload->'publications') WITH ORDINALITY AS p(issue, position)
             WHERE id=1 AND issue->'week'=to_jsonb($1::integer)
             ORDER BY position DESC LIMIT 1`, [week]);
          return rows[0];
        });
        return json(200, issue ? {week,published:true,version:issue.version} : {week,published:false});
      }
      let viewerPerson;
      const d = await db.read(async c=>{
        const account=await guard()(c);
        const {rows}=await c.query("SELECT person FROM mh_account WHERE account_id=$1",[account.account_id]);
        viewerPerson=rows[0]?.person;
      });
      const published=publishedWeek(d,week,undefined,viewerPerson,url.searchParams.get("layout")==="compact");
      await db.tx(async c=>appendAudit(c,await guard()(c),{action:"View published planner",first:week*7,last:week*7+6}));
      return json(200,published);
    }
    // Default all remaining routes (including unrecognised downloads) to manager access.
    const manager = await db.tx(guard("Manager"));
    if (get && Object.hasOwn(managerFiles, r))
      return await file(managerFiles[r]);
    if (get && Object.hasOwn(managerTabs,r)) return await file("index.html");
    if(get && r==="/audit")return await file("portal.html");
    if(get && r==="/api/audit.csv") return await sendAuditDownload(db,res,guard("Manager"),{},url.searchParams.get("search"));
    if(post && r==="/api/audit"){
      const filters=await body();
      if(filters.export===true) return await sendAuditDownload(db,res,guard("Manager"),filters);
      return json(200,await db.tx(async c=>auditQuery(c,filters,await guard("Manager")(c))));
    }
    if(post && r==="/api/view"){
      const x=await body();
      if(!["rota","payroll","profile","checks","overview","training","leave","staff","settings","print payroll","day","session"].includes(x.view))throw denied("Unknown view.",400);
      await db.tx(async c=>{
        const a=await guard("Manager")(c), person=typeof x.person==="string"?(await c.query("SELECT id,name FROM mh_person WHERE id=$1",[x.person])).rows[0]:null;
        const operation=/^[a-zA-Z0-9_-]{1,100}$/.test(x.operation||"") ? x.operation : null;
        if (operation) {
          await c.query("SELECT pg_advisory_xact_lock(hashtext($1))",[operation]);
          const prior=await c.query("SELECT 1 FROM mh_history WHERE event->>'operation'=$1 AND event->'actor'->>'id'=$2 AND event->>'action'=$3 AND event->>'outcome'='completed'",[operation,a.account_id,"View "+x.view]);
          if (prior.rowCount) return;
        }
        await appendAudit(c,a,{...(operation ? {operation} : {}),action:"View "+x.view,first:Number.isInteger(x.first)?x.first:null,last:Number.isInteger(x.last)?x.last:null,people:person?[person.id]:[],names:person?[person.name]:[],record:typeof x.record==="string"?x.record.slice(0,100):undefined});
      });
      return json(200,{ok:true});
    }
    if (get && r === "/accounts") return await file("portal.html");
    if (get && r === "/api/rota")
      return json(200, {
        ...(await db.read(async c=>appendAudit(c,await guard("Manager")(c),{action:"Load manager workspace"}))),
        actor: manager.username,
      });
    if (get && r === "/api/accounts")
      return json(
        200,
        await db.tx(async (c) => {
          await appendAudit(c,await guard("Manager")(c),{action:"View accounts"});
          return {
            accounts: await accounts.list(c),
            people: (
              await c.query(
                "SELECT id,name FROM mh_person WHERE id NOT IN (SELECT person FROM mh_account WHERE person IS NOT NULL) AND NOT coalesce((SELECT (payload->'archivedStaff') ? mh_person.id FROM mh_ledger WHERE id=1),false) ORDER BY name",
              )
            ).rows,
          };
        }),
      );
    if (post && r === "/api/accounts")
      return json(200, await accounts.change(token, await body()));
    if (post && r === "/api/shift")
      return json(
        200,
        await db.save(await body(), manager.username, guard("Manager")),
      );
    if (post && r === "/api/decision-status") {
      const {operation}=await body();
      return json(200,await db.tx(async c=>{
        await c.query("SELECT pg_advisory_xact_lock(178331)");
        const owner=await guard("Manager")(c);
        const saved=await c.query("SELECT result FROM mh_decision_receipt WHERE actor=$1 AND operation::text=$2",[owner.account_id,operation]);
        return {receipt:saved.rows[0]?.result ?? null};
      }));
    }
    if (post && r === "/api/decision")
      return json(
        200,
        await db.decision(await body(), manager.username, guard("Manager")),
      );
    json(404, { error: "Unknown page." });
  } catch (e) {
    const status = e.status ?? (e.code === "STALE" ? 409 : e.code ? 500 : 422);
    if(r!=="/api/me" || token)try {
      await db.tx(async c=>{
        let actor=null;
        if(token && r!=="/api/login")try{actor=await accounts.session(c,token,null,true)}catch{}
        const d=r==="/api/decision"||r==="/api/shift"?await c.query("SELECT id,person,day FROM mh_shift WHERE id=$1",[typeof input.id==="string"?input.id:""]):null;
        const bookingScope=r==="/api/decision" && input.type==="booking"
          ? e.bookingAuditScope ?? bookingRejection(await db.readRota(c),input) : {};
        const shift=d?.rows[0], pid=input.person??shift?.person??(Array.isArray(input.people)?input.people[0]:null);
        const person=typeof pid==="string"?(await c.query("SELECT id,name FROM mh_person WHERE id=$1",[pid])).rows[0]:null;
        const day=[input.day,input.rows?.[0]?.day,shift?.day,Number.isInteger(input.week)?input.week*7:null,Number.isInteger(input.start)&&["close","payrollWindow"].includes(input.type)?input.start*7:null].find(Number.isInteger);
        const workforceScope=r==="/api/decision" && ["contract","agreement","deleteAgreement","close","unlock","payrollWindow"].includes(input.type)
          ? e.workforceAuditScope ?? rejectedWorkforceScope(await db.readRota(c),input) : {};
        const trainingScope=r==="/api/decision" && ["attendance","session","deleteTraining"].includes(input.type)
          ? e.trainingAuditScope ?? rejectedTrainingScope(await db.readRota(c),input) : {};
        const agencyScope=r==="/api/decision" && ["agencyBooking","deleteAgencyBooking"].includes(input.type)
          ? e.agencyAuditScope ?? rejectedAgencyScope(await db.readRota(c),input) : {};
        const shiftScope=e.shiftAuditScope ?? (r==="/api/shift" || (r==="/api/decision" && ["actual","departure","exceptionalPay","withdraw","copyWeek"].includes(input.type))
          ? rejectedShiftScope(await db.readRota(c),r.slice(5),input) : {});
        const action=rejectedAuditAction(r,input);
        await appendAudit(c,actor,{action,source:actor?"account":"anonymous",...(typeof input.operation==="string" && /^[\w-]{1,100}$/.test(input.operation)?{operation:input.operation}:{}),outcome:status>=500||r==="/api/login"?"failed":"blocked",
          route:["/api/login","/api/password","/api/accounts","/api/shift","/api/decision","/api/audit","/api/audit.csv"].includes(r)?r:"page",status,first:day,last:day,record:shift?.id,people:person?[person.id]:[],names:person?[person.name]:[],...bookingScope,...agencyScope,...workforceScope,...trainingScope,...shiftScope,...rejectedConflictScope(e.conflictScope,shiftScope.spans ? shiftScope : bookingScope),
          target:r==="/api/accounts" && typeof input.username==="string" ? input.username.slice(0,64) : undefined,
          attemptedUsername:r==="/api/login"?String(input.username||"").slice(0,64):undefined,
          explanation:e.conflictScope?(e.conflictExplanation ?? "Overlapping duties"):/lock/i.test(e.message)?"Payroll locked":status===409?"Stale revision":status>=500?"Save failed":"Request rejected"});
      });
    }catch{console.error("Unable to record rejected request");}
    if (
      (status === 401 || status === 403) &&
      get &&
      req.headers.accept?.includes("text/html") &&
      (Object.hasOwn(managerTabs,r) || ["/accounts", "/audit", "/planner"].includes(r))
    )
      return await file("portal.html", status);
    if (status === 500) console.error(e.message);
    json(status, {
      error: status === 500 ? "The request could not be completed." : e.message,
    });
  }
});
const port = Number(
  process.env.PORT ||
    (process.argv.includes("--port")
      ? process.argv[process.argv.indexOf("--port") + 1]
      : 5174),
);
const host = process.env.HOST || (onRailway ? "0.0.0.0" : "127.0.0.1");
server.listen(port, host, () =>
  console.log(onRailway ? "Mary House rota listening on port " + port : "Mary House test build: http://" + host + ":" + port),
);
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  await db.close();
  process.exit();
}
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
