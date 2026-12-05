import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { publishedWeek, publishDemo } from "../published.mjs";
import { originalDirectory, seed } from "../seed.mjs";
import { applyDecision } from "../public/core.js";

test("Fresh roster and archived publications retain their respective staff directories", () => {
  const data = publishDemo(seed());
  const directory = publishedWeek(data, 0).groups.flatMap((group) => group.staff);
  assert.equal(data.people.length, 65);
  assert.equal(new Set(data.people.map((person) => person.role)).size, 9);
  assert.equal(new Set(directory.map((person) => person.name)).size, 65);
  assert.ok(directory.some((person) => person.name === "Jamie Calder"));
  const archived = { week: 1, version: 1, shifts: [], minima: data.minima };
  data.ledger.publications.push(archived);
  const former = publishedWeek(data, 1, originalDirectory).groups.flatMap((group) => group.staff);
  assert.deepEqual(publishedWeek(data,1),publishedWeek(data,1,originalDirectory));
  assert.equal(former.length, 65);
  assert.ok(former.some((person) => person.name === "Theo Ellis"));
  assert.ok(former.every((person) => !directory.some((current) => current.name === person.name)));
});

test("Publication contains display fields only, preserves working intervals and ignores later drafts", () => {
  const d = seed(),
    s = d.shifts.find(
      (a) => a.day === 1 && a.person === "MH002" && a.kind === "Early",
    );
  applyDecision(
    d,
    {
      type: "departure",
      id: s.id,
      category: "Sick leave",
      finish: 660,
      worked: 210,
      leave: 210,
      reason: "Private attendance note",
      rev: d.ledger.rev,
    },
    "manager",
    "fixture",
  );
  applyDecision(
    d,
    {
      type: "publish",
      week: 0,
      reason: "Private exception",
      rev: d.ledger.rev,
    },
    "manager",
    "fixture",
  );
  const view = publishedWeek(d, 0),
    p = view.groups
      .flatMap((g) => g.staff)
      .find((p) => p.name === "Jamie Calder");
  assert.deepEqual(p.days[1], [{ kind: "Early", time: "07:30–11:00" }]);
  assert.deepEqual(Object.keys(p).sort(), ["days", "name"]);
  s.parts = [[450, 840]];
  d.people[1].name = "Changed in draft";
  assert.deepEqual(publishedWeek(d, 0), view);
  assert(!JSON.stringify(view).includes("Private"));
  assert.deepEqual(publishedWeek(d, 1), { week: 1, published: false });
});
test("Server checks roles and session revocation on pages, publications, manager reads and writes", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "mary-house-auth-"));
  const env = {
    ...process.env,
    ROTA_DATA: dir,
    PORT: "55183",
    ROTA_PG_PORT: "55467",
  };
  delete env.DATABASE_URL;
  const child = spawn(process.execPath, ["server.mjs"], {
    cwd: new URL("../", import.meta.url),
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const exit = once(child, "exit");
  let log = "";
  child.stdout.on("data", (b) => (log += b));
  child.stderr.on("data", (b) => (log += b));
  const request = (url, cookie = "", body) =>
    fetch("http://127.0.0.1:55183" + url, {
      method: body === undefined ? "GET" : "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const login = async (username, password) => {
    const res = await request("/api/login", "", { username, password });
    assert.equal(res.status, 200);
    assert.match(res.headers.get("set-cookie"), /HttpOnly/);
    return res.headers.get("set-cookie").split(";")[0];
  };
  try {
    for (
      let i = 0;
      i < 150 &&
      !log.includes("Mary House test build:") &&
      child.exitCode === null;
      i++
    )
      await new Promise((r) => setTimeout(r, 100));
    assert(log.includes("Mary House test build:"), log);
    const filename = (await readdir(dir)).find((n) =>
      n.startsWith("test-logins-"),
    );
    const lines = (await readFile(path.join(dir, filename), "utf8"))
      .trim()
      .split("\n");
    const m = await login("rowan.ellis", lines[1].split(/\s+/).at(-1));
    assert.equal(lines.length, 2);
    const blank = await (await request("/api/rota", m)).json();
    assert.deepEqual([blank.shifts, blank.sessions, blank.ledger.actuals,
      blank.ledger.publications], [[], [], [], []]);
    assert.equal(blank.people.length,50);
    assert.equal(new Set(blank.people.map(p=>p.role)).size,9);
    assert.equal(Object.keys(blank.ledger.profiles).length,50);
    assert.ok(blank.people.every(p=>blank.ledger.contracts[p.id]>0));
    assert.deepEqual(blank.ledger.attendance, {});
    assert.equal(blank.ledger.closed, null);
    assert.deepEqual(blank.minima,[]);

    const accounts = await (await request("/api/accounts", m)).json();
    assert.deepEqual(accounts.accounts.map((a) => a.username), ["rowan.ellis"]);
    assert.equal((await (await request("/api/planner?week=0", m)).json()).published, false);
    async function decide(change) {
      const rota = await (await request("/api/rota", m)).json();
      assert.equal((await request("/api/decision", m, { ...change, rev: rota.ledger.rev })).status, 200);
    }
    await decide({ type: "profile", name: "Test Colleague", role: "Registered nurse",
      sex: "Not recorded", email: "", contract: 420 });
    const person = (await (await request("/api/rota", m)).json()).people.find(p=>p.name==="Test Colleague");
    const creation = await request("/api/accounts", m, { action: "create",
      username: "test.colleague", access: "Staff", person: person.id });
    assert.equal(creation.status, 200);
    const temp = await login("test.colleague", (await creation.json()).temporaryPassword);
    const reset = await request("/api/password", temp, { password: "Individual-Test-Password" });
    assert.equal(reset.status, 200);
    const s = await login("test.colleague", "Individual-Test-Password");
    await decide({type: "publish", week: 0, reason: "Test publication"});
    assert.equal((await request("/api/rota")).status, 401);
    for (const p of [
      "/staff",
      "/settings",
      "/payroll",
      "/draft",
      "/manager",
      "/app.js",
      "/accounts",
      "/api/accounts",
      "/api/rota",
      "/download/payroll",
      "/api/audit.csv?search=1",
      "/audit",
    ])
      assert.equal((await request(p, s)).status, 403, p);
    const revision = async () =>
      (await (await request("/api/rota", m)).json()).ledger.rev;
    const before = await revision();
    assert.equal(
      (
        await request("/api/decision", s, {
          type: "publish",
          week: 1,
          rev: before,
        })
      ).status,
      403,
    );
    assert.equal((await request("/api/shift", s, {})).status, 403);
    assert.equal((await request("/api/decision",s,{type:"unlock",weeks:4,version:1,reason:"Test",rev:before})).status,403);
    assert.equal(await revision(), before);
    const week = await request("/api/planner?week=0", s);
    assert.equal(week.status, 200);
    assert.equal((await week.json()).published, true);
    assert.match(week.headers.get("cache-control"), /no-store/);
    for (const offset of [-105, 93]) {
      assert.equal((await (await request("/api/planner?week=" + offset, s)).json()).published, false);
      await decide({type:"publish", week:offset, reason:"Fictional out-of-period issue"});
      const remote = await (await request("/api/planner?week=" + offset, s)).json();
      assert.equal(remote.week, offset);
      assert.ok(remote.groups.some(g=>g.staff.some(p=>p.name===person.name)));
    }
    assert.equal(
      (
        await request("/api/accounts", m, {
          action: "access",
          username: "test.colleague",
          active: false,
          access: "Staff",
        })
      ).status,
      200,
    );
    assert.equal((await request("/api/planner?week=0", s)).status, 401);
    const access = () => request("/api/accounts",m,{action:"access",username:"test.colleague",active:true,access:"Staff"});
    assert.equal((await access()).status,200);
    const beforeArchive = await login("test.colleague","Individual-Test-Password");
    const issued = await (await request("/api/planner?week=0",beforeArchive)).json();
    const own=issued.groups.flatMap(g=>g.staff).filter(row=>row.self);
    assert.deepEqual(own.map(row=>row.name),[person.name]);
    const managerIssue=await (await request("/api/planner?week=0",m)).json();
    assert.ok(managerIssue.groups.every(g=>g.staff.every(row=>!row.self)));
    delete own[0].self;
    assert.deepEqual(issued,managerIssue);
    await decide({type:"archiveStaff",person:person.id,archived:true});
    assert.equal((await request("/api/planner?week=0",beforeArchive)).status,401);
    assert.equal((await access()).status,422);
    assert.deepEqual(await (await request("/api/planner?week=0",m)).json(),issued);
    await decide({type:"archiveStaff",person:person.id,archived:false});
    assert.equal((await request("/api/planner?week=0",beforeArchive)).status,401);
    assert.equal((await access()).status,200);
    await request("/api/logout", m, {});
    assert.equal((await request("/api/rota", m)).status, 401);
  } finally {
    child.kill("SIGTERM");
    await exit;
    await rm(dir, { recursive: true, force: true });
  }
});
