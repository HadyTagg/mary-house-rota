import test from "node:test";
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {mkdtemp, readFile, readdir, rm} from "node:fs/promises";
import {createServer} from "node:net";
import {tmpdir} from "node:os";
import path from "node:path";
import {setTimeout as delay} from "node:timers/promises";
import {Client} from "pg";

async function freePort() {
  const s=createServer();
  s.listen(0,"127.0.0.1");await once(s,"listening");
  const port=s.address().port;
  await new Promise(resolve=>s.close(resolve));
  return port;
}

for (const terminalInterrupt of [false,true])
test("MHR-140 drain an in-flight save and restart after "+(terminalInterrupt ? "a terminal interrupt" : "service shutdown"),async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),"rota-shutdown-"));
  const port=await freePort(),pgPort=await freePort();
  const env={...process.env,ROTA_DATA:dir,PORT:String(port),ROTA_PG_PORT:String(pgPort)};
  delete env.DATABASE_URL;
  let child,exited,log="",cookie="",blocker;
  async function start() {
    child=spawn(process.execPath,["server.mjs"],{env,detached:terminalInterrupt,cwd:new URL("../",import.meta.url),stdio:["ignore","pipe","pipe"]});
    exited=once(child,"exit");
    log="";
    for (const stream of [child.stdout,child.stderr]) stream.on("data",b=>{log+=b});
    for (let i=0;i<400 && !log.includes("Mary House test build:") && child.exitCode==null;i++) await delay(50);
    assert.match(log,/Mary House test build:/);
    const loginFile=(await readdir(dir)).find(f=>f.startsWith("test-logins-"));
    const password=(await readFile(path.join(dir,loginFile),"utf8")).split("\n")[1].split(" ").at(-1).trim();
    const r=await fetch("http://127.0.0.1:"+port+"/api/login",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({username:"rowan.ellis",password})});
    assert.equal(r.status,200);
    cookie=r.headers.get("set-cookie").split(";")[0];
  }
  async function api(route,body) {
    const response=await fetch("http://127.0.0.1:"+port+"/api/"+route,{method:body ? "POST" : "GET",
      headers:{Cookie:cookie,"Content-Type":"application/json"},body:body && JSON.stringify(body)});
    const data=await response.json();
    assert.equal(response.status,200,data.error);
    return data;
  }
  try {
    await start();
    const allocation={person:"MH001",kind:"Custom",parts:[[480,720]]};
    await api("shift",{...allocation,day:0});
    for (const fields of [{type:"publish",week:0,reason:"Fictional issue"},{type:"close",start:0,weeks:4}])
      await api("decision",{...fields,rev:(await api("rota")).ledger.rev});
    const saved=await api("rota");
    blocker=new Client({host:"127.0.0.1",port:pgPort,user:"rota_local",database:"postgres",password:await readFile(path.join(dir,"db-password"),"utf8")});
    blocker.on("error",()=>{}); // A premature cluster stop also disconnects this test observer.
    await blocker.connect();
    await blocker.query("BEGIN");
    await blocker.query("SELECT pg_advisory_xact_lock(178331)");
    const pending=api("shift",{...allocation,day:28,operation:crypto.randomUUID()}).then(shift=>({shift}),error=>({error}));
    // Wait for the actual HTTP save to reach the same writer lock as every manager decision.
    let waiting=false;
    for (let i=0;i<200 && !waiting;i++) {
      waiting=(await blocker.query("SELECT EXISTS(SELECT 1 FROM pg_locks WHERE locktype='advisory' AND NOT granted AND objid=178331) AS waiting")).rows[0].waiting;
      if (!waiting) await delay(10);
    }
    assert.ok(waiting,"save reached the transaction lock");
    if (terminalInterrupt && process.platform!=="win32") process.kill(-child.pid,"SIGINT");
    else child.kill("SIGTERM");
    // A real in-flight transaction may outlast the embedded package's exit hook.
    await delay(terminalInterrupt ? 5200 : 150);
    await blocker.query("COMMIT");
    await blocker.end();blocker=null;
    const result=await pending;
    assert.ifError(result.error);
    const [code]=await exited;
    assert.equal(code,0,log);
    assert.doesNotMatch(log,/Unhandled 'error' event/);
    assert.ok(!(await readdir(path.join(dir,"pgdata"))).includes("postmaster.pid"));
    await start();
    const fresh=await api("rota");
    assert.deepEqual(fresh.ledger.closed,saved.ledger.closed);
    assert.deepEqual(fresh.ledger.publications,saved.ledger.publications);
    assert.equal(fresh.shifts.filter(s=>s.id===result.shift.id && s.day===28).length,1);
    const audit=await api("audit",{action:"Add shift",person:"MH001",q:result.shift.id,outcome:"completed",export:true});
    assert.equal(audit.rows.length,1);
    assert.equal(audit.rows[0].actor.username,"rowan.ellis");
    child.kill("SIGINT");
    assert.equal((await exited)[0],0,log);
  } finally {
    await blocker?.end().catch(()=>{});
    if (child && child.exitCode==null && child.signalCode==null) {child.kill("SIGTERM");await exited;}
    await rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  }
});
