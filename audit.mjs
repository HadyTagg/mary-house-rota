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
async function indexEvent(c,id,spans,lastUnlock) {
  await c.query("INSERT INTO mh_history_scope_v3(id,days,spans,previous_unlock) VALUES($1,$2::int4multirange,$3,$4)",
    [id,rangeValue(spans),JSON.stringify(spans),lastUnlock]);
}
export async function initAudit(c){
 await c.query(`CREATE TABLE IF NOT EXISTS mh_history(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,stamp timestamptz NOT NULL DEFAULT clock_timestamp(),event jsonb NOT NULL);
 CREATE TABLE IF NOT EXISTS mh_history_scope_v3(id bigint PRIMARY KEY,days int4multirange NOT NULL, spans jsonb NOT NULL,previous_unlock bigint);
 CREATE INDEX IF NOT EXISTS mh_scope_dates_v3 ON mh_history_scope_v3 USING gist(days);
 CREATE INDEX IF NOT EXISTS mh_history_time ON mh_history(stamp,id);
 CREATE INDEX IF NOT EXISTS mh_history_actor ON mh_history((event->'actor'->>'id'));
 CREATE INDEX IF NOT EXISTS mh_history_action ON mh_history((event->>'action'),id);
 CREATE INDEX IF NOT EXISTS mh_history_operation ON mh_history((event->>'operation'));
 CREATE INDEX IF NOT EXISTS mh_history_first ON mh_history(((event->>'first')::int));
 CREATE INDEX IF NOT EXISTS mh_history_staff ON mh_history USING gin((event->'people'));
 CREATE INDEX IF NOT EXISTS mh_history_record ON mh_history((event->>'type'),(event->>'record'),id);
 CREATE TABLE IF NOT EXISTS mh_history_words(id bigint PRIMARY KEY REFERENCES mh_history(id),words text[] NOT NULL);
 CREATE INDEX IF NOT EXISTS mh_history_word_search ON mh_history_words USING gin(words);
 CREATE OR REPLACE FUNCTION mh_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Audit history is append-only'; END $$;
 CREATE OR REPLACE TRIGGER mh_words_guard BEFORE UPDATE OR DELETE OR TRUNCATE ON mh_history_words FOR EACH STATEMENT EXECUTE FUNCTION mh_immutable();
 CREATE OR REPLACE TRIGGER mh_scope_guard BEFORE UPDATE OR DELETE OR TRUNCATE ON mh_history_scope_v3 FOR EACH STATEMENT EXECUTE FUNCTION mh_immutable();
 CREATE OR REPLACE TRIGGER mh_history_guard BEFORE UPDATE OR DELETE OR TRUNCATE ON mh_history FOR EACH STATEMENT EXECUTE FUNCTION mh_immutable();`);
 await c.query("INSERT INTO mh_history(event) SELECT $1 WHERE NOT EXISTS(SELECT FROM mh_history)",[JSON.stringify({source:"system",action:"Audit coverage began",outcome:"completed",operation:randomUUID()})]);
 // Build the derived index for existing history without modifying any recorded event.
 let cursor="0";
 for (;;) {
   const {rows}=await c.query(`SELECT h.id,h.event FROM mh_history h LEFT JOIN mh_history_words w USING(id)
     WHERE h.id>$1 AND w.id IS NULL ORDER BY h.id LIMIT 500`,[cursor]);
   if (!rows.length) break;
   const entries=rows.map(({id,event})=>({id,words:auditEventTerms(event)}));
   await c.query("INSERT INTO mh_history_words SELECT * FROM jsonb_to_recordset($1) AS word_index(id bigint, words text[])",[JSON.stringify(entries)]);
   cursor=rows.at(-1).id;
 }
 const missing=await c.query("SELECT 1 FROM mh_history h LEFT JOIN mh_history_scope_v3 s USING(id) WHERE s.id IS NULL LIMIT 1");
 if(missing.rowCount) {
   const history=await c.query("SELECT h.id,h.event,s.id IS NULL AS missing FROM mh_history h LEFT JOIN mh_history_scope_v3 s USING(id) ORDER BY h.id");
   const parts=new Map(), outcomes=auditContext(history.rows.map(r=>r.event));
   for(const {id,event,missing} of history.rows) {
     if(missing) {
       const spans=auditSpans(event,parts.get(event.record),parts,outcomes);
       const prior=spans.length && event.outcome==="completed" && event.action!=="unlock"
         ? await precedingUnlock(c,rangeValue(spans),id) : null;
       await indexEvent(c,id,spans,prior);
     }
     if(event.type==="shift" && event.changes?.parts) parts.set(event.record,event.changes.parts.after);
   }
 }
}
export async function appendAudit(c,identity,event){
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
 const added=await c.query("INSERT INTO mh_history(event) VALUES($1) RETURNING id",[JSON.stringify(doc)]);
 await indexEvent(c,added.rows[0].id,spans,doc.lastUnlock);
 await c.query("INSERT INTO mh_history_words VALUES ($1,$2)",[added.rows[0].id,auditEventTerms(doc)]);
}
export async function auditQuery(c,input,actor){
 const filters=auditFilters(input),values=[],where=[];
 function arg(x){values.push(x);return "$"+values.length;}
 for(const [key,v] of Object.entries(filters)){
   if(key==="q") {
     const words=auditSearchTerms(v);
     where.push(words.length ? "id IN (SELECT id FROM mh_history_words WHERE words @> "+arg(words)+"::text[])" : "FALSE");
     continue;
   }
   if(key==="first" || key==="last") continue;
   const p=arg(v);
   where.push(({actor:"(event->'actor'->>'id'="+p+" OR strpos(lower((event->'actor')::text),lower("+p+"))>0)",
   person:"((event->'people') ? "+p+" OR strpos(lower((event->'names')::text),lower("+p+"))>0)",
   since:"stamp>="+p+"::timestamptz",until:"stamp<="+p+"::timestamptz",
   action:"event->>'action'="+p,outcome:"event->>'outcome'="+p,id:"id="+p+"::bigint",operation:"event->>'operation'="+p,anchor:"id<="+p+"::bigint",before:"id<"+p+"::bigint"})[key]);
 }
 if(filters.first || filters.last) {
   const {first,last}=auditDateBounds(filters);
   where.push("days && int4range("+arg(first)+","+arg(last)+", '[]')::int4multirange");
 }
 const anchor=input.anchor || (await c.query("SELECT max(id) AS id FROM mh_history")).rows[0].id;
 where.push("id<="+arg(anchor)+"::bigint");
 const exportAll=input.export===true;
 const result=await c.query("SELECT id,stamp,event,spans,previous_unlock FROM mh_history JOIN mh_history_scope_v3 USING(id) WHERE "+where.join(" AND ")+" ORDER BY id DESC"+(exportAll?"":" LIMIT 26"),values);
 const rows=(exportAll?result.rows:result.rows.slice(0,25)).map(r=>({...r.event,...(r.previous_unlock ? {lastUnlock:r.previous_unlock} : {}),spans:r.spans,...(["payroll unlock","contract"].includes(r.event.type) && r.spans.length ? {last:r.spans.at(-1)[1]} : {}),id:r.id,stamp:r.stamp}));
 await appendAudit(c,actor,{action:exportAll?"Export audit CSV":input.id?"View audit event":"Search audit",scope:filters,count:rows.length});
 return {rows,anchor,more:!exportAll&&result.rowCount>25,coverage:(await c.query("SELECT stamp FROM mh_history ORDER BY id LIMIT 1")).rows[0].stamp};
}
