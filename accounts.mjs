import {sessionLifetimeSeconds, temporaryPasswordLifetimeSeconds} from "./account-lifetimes.mjs";
import {appendAudit} from "./audit.mjs";
import { randomBytes, scrypt, timingSafeEqual, createHash } from "node:crypto";
import { promisify } from "node:util";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
const derive = promisify(scrypt);
const digest = (token) => createHash("sha256").update(token).digest("hex");
const options = { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 };
const passcode = () => randomBytes(18).toString("base64url");
export const denied = (message, status = 403) =>
  Object.assign(Error(message), { status });
function validatePass(p) {
  if (typeof p !== "string" || p.length < 12 || p.length > 128)
    throw denied("Use a password between 12 and 128 characters.", 422);
}
async function encode(p) {
  validatePass(p);
  const salt = randomBytes(16).toString("hex");
  return salt + ":" + (await derive(p, salt, 32, options)).toString("hex");
}
async function matches(p, value) {
  const [salt, hash] = (value || "0".repeat(32) + ":" + "0".repeat(64)).split(
    ":",
  );
  const key = await derive(p, salt, 32, options);
  return timingSafeEqual(key, Buffer.from(hash, "hex")) && !!value;
}
export async function accountStore(db) {
  const directory = path.resolve(process.env.ROTA_DATA || ".local/test-1-19");
  await db.tx(async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(178331)");
    await c.query(`CREATE TABLE IF NOT EXISTS mh_account(username text PRIMARY KEY,person text UNIQUE REFERENCES mh_person(id),label text NOT NULL,access text NOT NULL CHECK(access IN ('Manager','Staff')),active boolean NOT NULL DEFAULT true,secret text,temporary boolean NOT NULL DEFAULT false,deadline timestamptz);
   CREATE TABLE IF NOT EXISTS mh_login(token text PRIMARY KEY,username text NOT NULL REFERENCES mh_account(username),expires timestamptz NOT NULL);
   CREATE INDEX IF NOT EXISTS mh_login_username ON mh_login(username);
   CREATE TABLE IF NOT EXISTS mh_account_event(id bigserial PRIMARY KEY,actor text NOT NULL,target text NOT NULL,action text NOT NULL,stamp timestamptz NOT NULL DEFAULT now());`);
    await c.query("ALTER TABLE mh_account ADD COLUMN IF NOT EXISTS account_id uuid NOT NULL DEFAULT gen_random_uuid(); CREATE UNIQUE INDEX IF NOT EXISTS mh_account_identity ON mh_account(account_id)");
    if ((await c.query("SELECT 1 FROM mh_account LIMIT 1")).rowCount) return;
    const configuredPassword = process.env.ROTA_INITIAL_MANAGER_PASSWORD;
    if (process.env.RAILWAY_ENVIRONMENT_ID && !configuredPassword)
      throw new Error("Set ROTA_INITIAL_MANAGER_PASSWORD before starting a new Railway rota.");
    const manager = configuredPassword ?? passcode();
    await c.query(
      "INSERT INTO mh_account(username,label,access,secret) VALUES ('rowan.ellis','Rowan Ellis','Manager',$1)",
      [await encode(manager)],
    );
    await appendAudit(c,null,{action:"Initialise manager",type:"account",record:(await c.query("SELECT account_id FROM mh_account WHERE username='rowan.ellis'")).rows[0].account_id,target:"rowan.ellis"});
    if (configuredPassword) return;
    await mkdir(directory, { recursive: true, mode: 0o700 });
    // Use a fresh credential file if multiple test databases share a setup folder.
    const filename = path.join(
      directory,
      "test-logins-" + randomBytes(4).toString("hex") + ".txt",
    );
    await writeFile(
      filename,
      "Mary House Rota · local fictional accounts\nManager  rowan.ellis  " +
        manager +
        "\n",
      { flag: "wx", mode: 0o600 },
    );
    console.log("Initial test usernames and passwords: " + filename);
  });
  const attempts = new Map();
  let activeHashes = 0;
  async function session(c, token, required, allowTemporary = false) {
    const a = token
      ? (
          await c.query(
            `SELECT a.account_id,a.username,coalesce((SELECT name FROM mh_person WHERE id=a.person),a.label) AS label,a.access,a.temporary FROM mh_login s JOIN mh_account a USING(username)
       WHERE s.token=$1 AND s.expires>now() AND a.active AND (NOT a.temporary OR a.deadline>now()) FOR SHARE OF a,s`,
            [digest(token)],
          )
        ).rows[0]
      : null;
    if (!a) throw denied("Sign in to continue.", 401);
    if (a.temporary && !allowTemporary)
      throw denied("Set your own password to continue.");
    if (required && a.access !== required)
      throw denied("Manager access required.");
    return a;
  }
  async function startSession(c, username) {
    const token = randomBytes(32).toString("hex");
    await c.query("DELETE FROM mh_login WHERE expires<=now()");
    await c.query(
      "INSERT INTO mh_login VALUES($1,$2,now()+make_interval(secs => $3))",
      [digest(token), username, sessionLifetimeSeconds],
    );
    return token;
  }
  return {
    session,
    async login(input, ip, oldToken) {
      const username = String(input.username || "")
          .trim()
          .toLowerCase(),
        p = input.password;
      if (
        !/^[a-z0-9._-]{2,64}$/.test(username) ||
        typeof p !== "string" ||
        p.length > 128
      )
        throw denied("Username or password incorrect.", 401);
      const now = Date.now();
      for (const [k, b] of attempts) if (b.until <= now) attempts.delete(k);
      const keys = ["user:" + username, "address:" + ip];
      if (
        activeHashes >= 2 ||
        keys.some((k, i) => (attempts.get(k)?.n || 0) >= (i ? 60 : 8))
      )
        throw denied("Too many attempts. Try again later.", 429);
      for (const k of keys) {
        const b = attempts.get(k) || { n: 0, until: now + 15 * 60 * 1000 };
        b.n++;
        attempts.set(k, b);
      }
      activeHashes++;
      try {
        return await db.tx(async (c) => {
          const a = (
            await c.query(
              "SELECT *, (deadline IS NULL OR deadline>now()) AS valid FROM mh_account WHERE username=$1 FOR SHARE",
              [username],
            )
          ).rows[0];
          if (!(await matches(p, a?.secret)) || !a?.active || !a.valid)
            throw denied("Username or password incorrect.", 401);
          if (oldToken)
            await c.query("DELETE FROM mh_login WHERE token=$1", [
              digest(oldToken),
            ]);
          const token = await startSession(c, username);
          await appendAudit(c,await session(c,token,null,true),{action:"Sign in"});
          attempts.delete(keys[0]);
          const addr = attempts.get(keys[1]);
          if (addr) addr.n = Math.max(0, addr.n - 1);
          return token;
        });
      } finally {
        activeHashes--;
      }
    },
    logout:token=>db.tx(async c=>{
      const identity=await session(c,token,null,true);
      await c.query("DELETE FROM mh_login WHERE token=$1",[digest(token)]);
      await appendAudit(c,identity,{action:"Sign out"});
    }),
    async ownPassword(token, input) {
      validatePass(input.password);
      return db.tx(async (c) => {
        await c.query("SELECT pg_advisory_xact_lock(178331)");
        const a = await session(c, token, null, true);
        if (!a.temporary)
          throw denied("Use a manager-initiated password reset.");
        const old = (
          await c.query("SELECT secret,person FROM mh_account WHERE username=$1", [
            a.username,
          ])
        ).rows[0];
        if (await matches(input.password, old.secret))
          throw denied(
            "Choose a different password from the temporary one.",
            422,
          );
        await c.query(
          "UPDATE mh_account SET secret=$1,temporary=false,deadline=NULL WHERE username=$2",
          [await encode(input.password), a.username],
        );
        await c.query("DELETE FROM mh_login WHERE username=$1", [a.username]);
        await appendAudit(c,a,{action:"Change password",type:"account",record:a.account_id,people:[old.person].filter(Boolean),names:[a.label]});
        return startSession(c, a.username);
      });
    },
    async list(c) {
      return (
        await c.query(
          `SELECT a.username,a.person,coalesce(p.name,a.label) AS name,a.access,a.active, (a.secret IS NULL) AS pending,a.temporary FROM mh_account a LEFT JOIN mh_person p ON a.person=p.id ORDER BY name,username`,
        )
      ).rows;
    },
    async change(token, x) {
      return db.tx(async (c) => {
        await c.query("SELECT pg_advisory_xact_lock(178331)");
        const actor = await session(c, token, "Manager"),
          username = String(x.username || "")
            .trim()
            .toLowerCase(),
          access = x.access ?? "Staff";
        if (
          !/^[a-z0-9._-]{2,64}$/.test(username) ||
          !["Staff", "Manager"].includes(access)
        )
          throw denied("Check the username and access level.", 422);
        const existing = (
          await c.query(
            "SELECT * FROM mh_account WHERE username=$1 FOR UPDATE",
            [username],
          )
        ).rows[0];
        if (x.action === "create" || (x.action === "access" && x.active)) {
          const archived = (await c.query("SELECT (payload->'archivedStaff') ? $1::text AS archived FROM mh_ledger WHERE id=1",
            [x.action === "create" ? x.person : existing?.person ?? null])).rows[0]?.archived;
          if (archived) throw denied("Restore this staff profile before enabling an account.",422);
        }
        let temporaryPassword;
        if (x.action === "create") {
          const person = (
            await c.query("SELECT * FROM mh_person WHERE id=$1", [x.person])
          ).rows[0];
          if (
            !person ||
            existing ||
            (
              await c.query("SELECT 1 FROM mh_account WHERE person=$1", [
                person.id,
              ])
            ).rowCount
          )
            throw denied(
              "Choose a staff profile and username without an account.",
              422,
            );
          temporaryPassword = passcode();
          await c.query(
            "INSERT INTO mh_account(username,person,label,access,secret,temporary,deadline) VALUES ($1,$2,$3,$4,$5,true,now()+make_interval(secs => $6))",
            [
              username,
              person.id,
              person.name,
              access,
              await encode(temporaryPassword),
              temporaryPasswordLifetimeSeconds,
            ],
          );
        } else {
          if (!existing) throw denied("Unknown account.", 422);
          if (x.action === "reset") {
            temporaryPassword = passcode();
            await c.query(
              "UPDATE mh_account SET secret=$1,temporary=true,deadline=now()+make_interval(secs => $3) WHERE username=$2",
              [await encode(temporaryPassword), username, temporaryPasswordLifetimeSeconds],
            );
          } else if (x.action === "access" && typeof x.active === "boolean") {
            if (
              existing.active &&
              existing.access === "Manager" &&
              (!x.active || access === "Staff") &&
              !(
                await c.query(
                  "SELECT 1 FROM mh_account WHERE active AND access='Manager' AND username<>$1 AND secret IS NOT NULL AND (deadline IS NULL OR deadline>now())",
                  [username],
                )
              ).rowCount
            )
              throw denied("Keep at least one active manager.", 422);
            await c.query(
              "UPDATE mh_account SET access=$1,active=$2 WHERE username=$3",
              [access, x.active, username],
            );
          } else throw denied("Choose an account action.", 422);
          await c.query("DELETE FROM mh_login WHERE username=$1", [username]);
        }
        await c.query(
          "INSERT INTO mh_account_event(actor,target,action) VALUES($1,$2,$3)",
          [actor.username, username, x.action],
        );
        const after=(await c.query("SELECT a.account_id,a.person,coalesce(p.name,a.label) AS label,a.access,a.active FROM mh_account a LEFT JOIN mh_person p ON p.id=a.person WHERE a.username=$1",[username])).rows[0];
        const changes={};
        for(const key of ["access","active","person"])if(existing?.[key]!==after[key])changes[key]={before:existing?.[key]??null,after:after[key]};
        await appendAudit(c,actor,{action:"Account "+x.action,type:"account",record:after.account_id,target:username,people:[after.person].filter(Boolean),names:[after.label],changes});
        return temporaryPassword
          ? { username, temporaryPassword }
          : { username };
      });
    },
  };
}
