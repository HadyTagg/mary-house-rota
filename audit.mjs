import {auditAreas} from "./public/audit-actions.js";
import {auditSpans,auditContext,auditSearchTerms,auditEventTerms,auditFilters,auditDateBounds} from "./public/audit-model.js";
import {randomUUID} from "node:crypto";
function rangeValue(spans) {
  return "{"+spans.map(([lo,hi])=>"["+lo+","+(hi+1)+")").join(",")+"}";
}
async function precedingUnlock(c,spanValue,id=null) {
  const result=await c.query(`SELECT id FROM mh_history JOIN mh_history_scope_v3 USING(id)
    WHERE event->>'type'='payroll unlock' AND event->>'outcome'='completed'
    AND ($2::bigint IS NULL OR id<$2) AND days && $1::int4multirange ORDER BY id DESC LIMIT 1`,[spanValue,id]);
  return result.rows[0]?.id;
}
export async function prepareAudit(c){
 await c.query(`CREATE TABLE IF NOT EXISTS mh_history(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,stamp timestamptz NOT NULL DEFAULT clock_timestamp(),event jsonb NOT NULL);
 ALTER TABLE mh_history ADD COLUMN IF NOT EXISTS writer_xid xid8;
 ALTER TABLE mh_history ALTER COLUMN writer_xid SET DEFAULT pg_current_xact_id();
 ALTER TABLE mh_history ADD COLUMN IF NOT EXISTS search_snapshot pg_snapshot;
 CREATE TABLE IF NOT EXISTS mh_history_scope_v3(id bigint PRIMARY KEY,days int4multirange NOT NULL, spans jsonb NOT NULL,previous_unlock bigint);
 CREATE INDEX IF NOT EXISTS mh_scope_dates_v3 ON mh_history_scope_v3 USING gist(days);
 CREATE INDEX IF NOT EXISTS mh_history_time ON mh_history(stamp,id);
 CREATE INDEX IF NOT EXISTS mh_history_actor ON mh_history((event->'actor'->>'id'));
 CREATE INDEX IF NOT EXISTS mh_history_action ON mh_history((event->>'action'),id);
 CREATE INDEX IF NOT EXISTS mh_history_operation ON mh_history((event->>'operation'));
 CREATE INDEX IF NOT EXISTS mh_history_first ON mh_history(((event->>'first')::int));
 CREATE INDEX IF NOT EXISTS mh_history_staff ON mh_history USING gin((event->'people'));
 CREATE INDEX IF NOT EXISTS mh_history_record ON mh_history((event->>'type'),(event->>'record'),id);
 CREATE TABLE IF NOT EXISTS mh_audit_index_progress(version int PRIMARY KEY, through_id bigint NOT NULL);
 CREATE TABLE IF NOT EXISTS mh_history_words(id bigint PRIMARY KEY REFERENCES mh_history(id),words text[] NOT NULL);
 CREATE INDEX IF NOT EXISTS mh_history_word_search ON mh_history_words USING gin(words);
 CREATE OR REPLACE FUNCTION mh_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Audit history is append-only'; END $$;
 CREATE OR REPLACE TRIGGER mh_words_guard BEFORE UPDATE OR DELETE OR TRUNCATE ON mh_history_words FOR EACH STATEMENT EXECUTE FUNCTION mh_immutable();
 CREATE OR REPLACE TRIGGER mh_scope_guard BEFORE UPDATE OR DELETE OR TRUNCATE ON mh_history_scope_v3 FOR EACH STATEMENT EXECUTE FUNCTION mh_immutable();
 CREATE OR REPLACE TRIGGER mh_history_guard BEFORE UPDATE OR DELETE OR TRUNCATE ON mh_history FOR EACH STATEMENT EXECUTE FUNCTION mh_immutable();`);
 await c.query("INSERT INTO mh_history(event) SELECT $1 WHERE NOT EXISTS(SELECT FROM mh_history)",[JSON.stringify({source:"system",action:"Audit coverage began",outcome:"completed",operation:randomUUID()})]);
 // pg_trgm is bundled with the embedded server. External databases may preinstall it
 // or run with ordinary literal matching when the application cannot create extensions.
 const extension=await c.query("SELECT installed_version, has_database_privilege(current_database(),'CREATE') AS can_install FROM pg_available_extensions WHERE name='pg_trgm'");
 if (!extension.rows[0]?.installed_version && extension.rows[0]?.can_install) {
   await c.query("SAVEPOINT audit_extension");
   try {
     await c.query("CREATE EXTENSION IF NOT EXISTS pg_trgm");
   } catch (error) {
     if (!["42501","0A000","58P01"].includes(error.code)) throw error;
     await c.query("ROLLBACK TO SAVEPOINT audit_extension");
     console.warn("Audit name searches are available without trigram acceleration.");
   }
   await c.query("RELEASE SAVEPOINT audit_extension");
 }
 await c.query("INSERT INTO mh_audit_index_progress VALUES(1,0) ON CONFLICT DO NOTHING");
}

// Build new indexes outside a transaction so other instances can keep writing.
export async function ensureAuditIndexes(pool) {
 const c=await pool.connect();
 try {
   await c.query("SELECT pg_advisory_lock(178332)");
   const indexes={
     mh_history_outcome_id:"ON mh_history((event->>'outcome'),id)",
     mh_history_changed_id:"ON mh_history(id) WHERE event->>'outcome'='completed' AND event->'changes'<>'{}'::jsonb",
     mh_history_unlock_id:"ON mh_history(id) WHERE event->>'type'='payroll unlock' AND event->>'outcome'='completed'"
   };
   const {rows}=await c.query(`SELECT format('%I.gin_trgm_ops',n.nspname) AS opclass
     FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace WHERE e.extname='pg_trgm'`);
   if (rows.length) {
     indexes.mh_history_actor_text="ON mh_history USING gin(lower((event->'actor')::text) "+rows[0].opclass+")";
     indexes.mh_history_names_text="ON mh_history USING gin(lower((event->'names')::text) "+rows[0].opclass+")";
   }
   for (const [name,definition] of Object.entries(indexes)) {
     const index=await c.query("SELECT indisvalid FROM pg_index WHERE indexrelid=to_regclass($1)",[name]);
     if (index.rows[0]?.indisvalid) continue;
     // An interrupted concurrent build can leave an invalid index with its final name.
     if (index.rowCount) await c.query("DROP INDEX CONCURRENTLY "+name);
     await c.query("CREATE INDEX CONCURRENTLY "+name+" "+definition);
   }
 } finally {
   try {await c.query("SELECT pg_advisory_unlock(178332)");}
   finally {c.release();}
 }
}

// Look up only the shift parts and same-operation outcomes needed for this legacy
// event. A leave event can precede its sibling outcome or follow a shift by years.
async function legacySpans(c,id,event) {
 const rows=[...(event.changes?.rows?.before ?? []),...(event.changes?.rows?.after ?? [])];
 const refs=event.type==="shift" ? [event.record] : rows.filter(r=>!r.span && r.shift).map(r=>r.shift);
 if (!refs.length) return auditSpans(event);
 const {rows:parts}=await c.query(`SELECT ref,prior.parts FROM unnest($1::text[]) ref
   CROSS JOIN LATERAL (SELECT event->'changes'->'parts'->'after' AS parts FROM mh_history
     WHERE event->>'type'='shift' AND event->>'record'=ref AND id<$2 AND event->'changes' ? 'parts'
     ORDER BY id DESC LIMIT 1) prior`,[[...new Set(refs)],id]);
 const partsFor=new Map(parts.map(r=>[r.ref,r.parts]));
 const siblings=event.type==="leave" && event.operation ? (await c.query(`SELECT DISTINCT ON (event->>'record') event
   FROM mh_history WHERE event->>'operation'=$1 AND event->>'type'='outcome' AND event->>'record'=ANY($2)
   ORDER BY event->>'record',id DESC`,[event.operation,refs])).rows : [];
 return auditSpans(event,partsFor.get(event.record),partsFor,auditContext(siblings.map(r=>r.event)));
}

// Each batch commits its checkpoint and both derived indexes together. Only missing
// documents cross the database connection, even on the first upgrade of a large log.
export async function backfillAuditBatch(c) {
 const {rows:[progress]}=await c.query(`SELECT through_id,(SELECT max(id) FROM mh_history) AS latest
   FROM mh_audit_index_progress WHERE version=1 FOR UPDATE`);
 if (progress.through_id===progress.latest) return false;
 const {rows}=await c.query(`SELECT h.id,h.event,w.id IS NULL AS needs_words,s.id IS NULL AS needs_scope
   FROM mh_history h LEFT JOIN mh_history_words w USING(id) LEFT JOIN mh_history_scope_v3 s USING(id)
   WHERE h.id>$1 AND h.id<=$2 AND (w.id IS NULL OR s.id IS NULL) ORDER BY h.id LIMIT 512`,
   [progress.through_id,progress.latest]);
 const words=[],scopes=[];
 for (const row of rows) {
   if (row.needs_words) words.push({id:row.id,words:auditEventTerms(row.event)});
   if (row.needs_scope) {
     const spans=await legacySpans(c,row.id,row.event);
     scopes.push({id:row.id,days:rangeValue(spans),spans,
       unlock:row.event.type==="payroll unlock" && row.event.outcome==="completed",
       link:spans.length>0 && row.event.outcome==="completed" && row.event.action!=="unlock"});
   }
 }
 if (scopes.length) {
   // Earlier unlocks can be in this same batch. Combine them with the already
   // committed scope index without changing any historical event.
   await c.query(`WITH batch AS MATERIALIZED (
     SELECT * FROM jsonb_to_recordset($1) AS b(id bigint,days int4multirange,spans jsonb,unlock boolean,link boolean)
   ), unlocks AS MATERIALIZED (SELECT id,days FROM batch WHERE unlock)
   INSERT INTO mh_history_scope_v3(id,days,spans,previous_unlock)
   SELECT b.id,b.days,b.spans,CASE WHEN b.link THEN greatest(
     (SELECT h.id FROM mh_history h JOIN mh_history_scope_v3 s USING(id) WHERE h.id<b.id
       AND h.event->>'type'='payroll unlock' AND h.event->>'outcome'='completed' AND s.days && b.days ORDER BY h.id DESC LIMIT 1),
     (SELECT max(u.id) FROM unlocks u WHERE u.id<b.id AND u.days && b.days)) END FROM batch b`,[JSON.stringify(scopes)]);
 }
 if (words.length) await c.query("INSERT INTO mh_history_words SELECT * FROM jsonb_to_recordset($1) AS w(id bigint,words text[])",[JSON.stringify(words)]);
 const more=rows.length===512;
 await c.query("UPDATE mh_audit_index_progress SET through_id=$1 WHERE version=1",[more ? rows.at(-1).id : progress.latest]);
 return more;
}
export async function initAudit(c) {
 await prepareAudit(c);
 while (await backfillAuditBatch(c)) { /* caller owns the transaction */ }
}
export async function appendAudit(c,identity,event,snapshot=null){
 const actor=identity?{id:identity.account_id,username:identity.username,name:identity.label,role:identity.access}:null;
 const doc={operation:randomUUID(),source:actor?"account":"system",outcome:"completed",...event,actor};
 if(doc.record && doc.outcome==="completed"){
   const prior=await c.query("SELECT id FROM mh_history WHERE event->>'type'=$1 AND event->>'record'=$2 AND event->>'outcome'='completed' ORDER BY id DESC LIMIT 1",[doc.type,doc.record]);
   if(prior.rowCount)doc.related=prior.rows[0].id;
 }
 const spans=auditSpans(doc);
 if(spans.length && doc.outcome==="completed" && doc.action!=="unlock"){
   doc.lastUnlock=await precedingUnlock(c,rangeValue(spans));
 }
 const added=await c.query(`WITH entry AS (INSERT INTO mh_history(event,search_snapshot) VALUES($1,$6::pg_snapshot) RETURNING id),
   scope AS (INSERT INTO mh_history_scope_v3(id,days,spans,previous_unlock)
     SELECT id,$2::int4multirange,$3::jsonb,$4::bigint FROM entry)
   INSERT INTO mh_history_words SELECT id,$5::text[] FROM entry RETURNING id`,
   [JSON.stringify(doc),rangeValue(spans),JSON.stringify(spans),doc.lastUnlock,auditEventTerms(doc),snapshot]);
 return added.rows[0].id;
}

// Filters and ordering are shared by the feed, drill-downs and both download formats.
function auditSelection(filters,snapshot,summary=false) {
 const values=[],where=[];
 const arg=value=>{values.push(value);return "$"+values.length;};
 const literalPattern=value=>"%"+value.replace(/[\\%_]/g,"\\$&")+"%";
 for (const [key,value] of Object.entries(filters)) {
   switch (key) {
     case "q": {
       const terms=auditSearchTerms(value);
       where.push(terms.length ? "id IN (SELECT id FROM mh_history_words WHERE words @> "+arg(terms)+"::text[])" : "FALSE");
       break;
     }
     case "actor":
       where.push("lower((event->'actor')::text) LIKE lower("+arg(literalPattern(value))+")"); break;
     case "person":
       where.push("((event->'people') ? "+arg(value)+" OR lower((event->'names')::text) LIKE lower("+arg(literalPattern(value))+"))"); break;
     case "withChanges": where.push("event->>'outcome'='completed' AND event->'changes'<>'{}'::jsonb"); break;
     case "area":
       where.push(value==="Other" ? "NOT (event->>'action'=ANY("+arg(Object.values(auditAreas).flat())+"))" :
         "event->>'action'=ANY("+arg(auditAreas[value])+")"); break;
     case "id": where.push("id="+arg(value)+"::bigint"); break;
     case "anchor": where.push("id<="+arg(value)+"::bigint"); break;
     case "before": where.push("id<"+arg(value)+"::bigint"); break;
     case "since": where.push("stamp>="+arg(value)+"::timestamptz"); break;
     case "until": where.push("stamp<="+arg(value)+"::timestamptz"); break;
     case "operation": case "action": case "outcome":
       where.push("event->>'"+key+"'="+arg(value)); break;
   }
 }
 if (filters.first || filters.last) {
   const {first,last}=auditDateBounds(filters);
   where.push("days && int4range("+arg(first)+","+arg(last)+",'[]')::int4multirange");
 }
 // IDs are allocated before commit. An older ID can become visible after page one.
 if (snapshot) where.push("(writer_xid IS NULL OR pg_visible_in_snapshot(writer_xid,"+arg(snapshot)+"::pg_snapshot))");
 const document=summary ? `jsonb_strip_nulls(jsonb_build_object('actor',event->'actor','source',event->'source',
   'action',event->'action','outcome',event->'outcome','type',event->'type','names',event->'names','kind',event->'kind',
   'first',event->'first','verb',event->'verb','explanation',event->'explanation','target',event->'target',
   'attemptedUsername',event->'attemptedUsername','record',event->'record','count',event->'count')) AS event` :
   "event,spans,previous_unlock";
 const sql="SELECT id,stamp,"+document+" FROM mh_history JOIN mh_history_scope_v3 USING(id) WHERE "+where.join(" AND ")+" ORDER BY id DESC";
 return {sql,values};
}
function auditRow(row) {
 const {id,event,stamp,spans,previous_unlock}=row;
 return {...event,...(previous_unlock ? {lastUnlock:previous_unlock} : {}),...(spans ? {spans} : {}),
   ...(["payroll unlock","contract"].includes(event.type) && spans?.length ? {last:spans.at(-1)[1]} : {}),
   id,stamp:stamp.toISOString()};
}
async function searchReceipt(c,id,actor) {
 if (!/^\d{1,19}$/.test(id ?? "") || BigInt(id)>9223372036854775807n) throw Error("Run the search again.");
 const {rows}=await c.query(`SELECT event->'scope' AS scope,search_snapshot::text AS snapshot FROM mh_history WHERE id=$1
   AND event->>'action' IN ('Search audit','View audit event') AND event->'actor'->>'id' IS NOT DISTINCT FROM $2`,[id,actor?.account_id ?? null]);
 if (!rows[0]?.scope?.anchor) throw Error("Run the search again.");
 return rows[0];
}
async function auditBoundary(c,input,actor,receipt) {
 const filters=auditFilters(input);
 if (!receipt && input.snapshotId!=null) receipt=await searchReceipt(c,input.snapshotId,actor);
 const {rows:[bounds]}=await c.query(`SELECT (SELECT stamp FROM mh_history ORDER BY id LIMIT 1) AS coverage,
   (SELECT id FROM mh_history ORDER BY id DESC LIMIT 1) AS latest,pg_current_snapshot()::text AS snapshot`);
 const anchor=[filters.anchor,receipt?.scope.anchor,bounds.latest].filter(Boolean).reduce((a,b)=>BigInt(a)<BigInt(b) ? a : b);
 return {filters:{...filters,anchor},anchor,coverage:bounds.coverage,snapshot:receipt?.snapshot ?? bounds.snapshot};
}
async function auditOverview(c,anchor,snapshot) {
 // Separate constant predicates let PostgreSQL use the small partial change index.
 const visible="id<=$1 AND (writer_xid IS NULL OR pg_visible_in_snapshot(writer_xid,$2))";
 const lookups=["completed","blocked","failed"].map(outcome=>{
   const predicate="event->>'outcome'='"+outcome+"'"+(outcome==="completed" ? " AND event->'changes'<>'{}'::jsonb" : "");
   return `SELECT '${outcome}' AS outcome,entry.* FROM (VALUES(1)) seed(n)
     LEFT JOIN LATERAL (SELECT id,stamp,event->>'action' AS action FROM mh_history
       WHERE ${predicate} AND ${visible} ORDER BY id DESC LIMIT 1) entry ON true`;
 });
 const {rows}=await c.query(lookups.join(" UNION ALL "),[anchor,snapshot]);
 return rows;
}
export async function auditQuery(c,input,actor) {
 const {filters,anchor,coverage,snapshot}=await auditBoundary(c,input,actor);
 const {sql,values}=auditSelection(filters,snapshot,input.summary===true);
 const result=await c.query(sql+" LIMIT 26",values);
 const rows=result.rows.slice(0,25).map(auditRow);
 const searchId=await appendAudit(c,actor,{action:filters.id?"View audit event":"Search audit",scope:filters,count:rows.length},snapshot);
 return {rows,anchor,more:result.rowCount>25,coverage,searchId,
   ...(input.overview===true ? {overview:await auditOverview(c,anchor,snapshot)} : {})};
}

// The browser download carries only a search receipt. Reuse its exact filters and
// upper bound, regardless of which page the manager currently has open.
export async function beginAuditExport(c,input,actor,searchId) {
 let receipt;
 if (searchId!==undefined) {
   receipt=await searchReceipt(c,searchId,actor);
   const {before,...scope}=receipt.scope;
   input=scope;
 }
 const boundary=await auditBoundary(c,input,actor,receipt);
 const selection=auditSelection(boundary.filters,boundary.snapshot);
 const operation=randomUUID();
 await appendAudit(c,actor,{action:"Request audit export",scope:boundary.filters,operation});
 return {...boundary,...selection,operation};
}
export async function* auditExportBatches(c,{sql,values}) {
 await c.query("DECLARE audit_download NO SCROLL CURSOR FOR "+sql,values);
 for (;;) {
   const {rows}=await c.query("FETCH FORWARD 256 FROM audit_download");
   if (rows.length) yield rows.map(auditRow);
   if (rows.length<256) break;
 }
 await c.query("CLOSE audit_download");
}
