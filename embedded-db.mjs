// The HTTP process owns shutdown. Its private IPC connection stays open until
// requests and pool clients have drained, or closes automatically if it exits.
import EmbeddedPostgres from "embedded-postgres";
import {existsSync, readFileSync} from "node:fs";
import path from "node:path";

if (!process.send) throw Error("Start the local database through the rota server.");
const [directory,port]=process.argv.slice(2);
const databaseDir=path.join(directory,"pgdata");
const cluster=new EmbeddedPostgres({
  databaseDir,port:Number(port),user:"rota_local",
  password:readFileSync(path.join(directory,"db-password"),"utf8"),
  persistent:true,authMethod:"scram-sha-256",autoRehydrateSymlinks:true,
  postgresFlags:["-c","listen_addresses=127.0.0.1","-c","unix_socket_directories=","-c","timezone=Europe/London"],
  onLog:line=>{if (/FATAL|PANIC/.test(line)) console.error(line);}
});
async function start() {
  if (!existsSync(path.join(databaseDir,"PG_VERSION"))) await cluster.initialise();
  await cluster.start();
}
const ready=start();
process.once("disconnect", async () => {
  await ready.catch(()=>{});
  await cluster.stop();
});
try {
  await ready;
  if (process.connected) process.send({ready:true},()=>{});
} catch (error) {
  process.exitCode=1;
  if (process.connected) process.send({error:error.message},()=>{if (process.connected) process.disconnect()});
}
