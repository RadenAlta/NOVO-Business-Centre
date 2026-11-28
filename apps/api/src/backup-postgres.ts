import {spawn} from "node:child_process";
import {isAbsolute} from "node:path";
import {Prisma,PrismaClient} from "@prisma/client";
import {BackupFault,type BackupIdentity,type BackupManifest} from "./backup-engine.js";
import type {SnapshotExporter} from "./backup-source.js";

export type DumpRequest={executable:string;args:string[];env:NodeJS.ProcessEnv};
export type DumpRunner=(request:DumpRequest)=>Promise<Buffer>;
// Not mounted by the API. Real invocation requires a separately reviewed runtime configuration.
export const runBoundedDump:DumpRunner=request=>new Promise((resolve,reject)=>{
 if(!isAbsolute(request.executable)){reject(new BackupFault("BACKUP_EXECUTABLE_INVALID"));return;}
 const child=spawn(request.executable,request.args,{env:request.env,shell:false,windowsHide:true,stdio:["ignore","pipe","pipe"]}),chunks:Buffer[]=[];let size=0,failed=false;
 const stop=()=>{failed=true;child.kill();};const timer=setTimeout(stop,90000);
 child.stdout.on("data",(chunk:Buffer)=>{size+=chunk.length;if(size>64*1024*1024){stop();return;}if(!failed)chunks.push(chunk);});
 // Drain, but never log or persist stderr: native errors may disclose credentials or paths.
 child.stderr.resume();child.on("error",()=>{failed=true;});
 child.on("close",code=>{clearTimeout(timer);if(failed||code!==0||!size)reject(new BackupFault("BACKUP_DUMP_FAILED"));else resolve(Buffer.concat(chunks));});
});
type Configuration={executable:string;databaseUrl:string;expectedIdentity:BackupIdentity;approvedMigrations:BackupManifest["migrations"]};
export class PostgreSQLSnapshotExporter implements SnapshotExporter {
 constructor(private readonly config:Configuration,private readonly dump:DumpRunner=runBoundedDump,private readonly clientFactory=(url:string)=>new PrismaClient({datasources:{db:{url}}})){}
 async withSnapshot<T>(consume:(snapshot:Parameters<Parameters<SnapshotExporter["withSnapshot"]>[0]>[0])=>Promise<T>):Promise<T>{
  const url=new URL(this.config.databaseUrl),expected=this.config.expectedIdentity;
  if(!isAbsolute(this.config.executable)||!["postgresql:","postgres:"].includes(url.protocol)||decodeURIComponent(url.pathname.slice(1))!==expected.database||decodeURIComponent(url.username)!==expected.role||!url.password||url.searchParams.get("schema")!=="public"||[...url.searchParams.keys()].some(k=>!["schema","sslmode"].includes(k)))throw new BackupFault("BACKUP_CONNECTION_INVALID");
  // Dedicated inspection client and pg_dump use the exact same server-side URL.
  const sslmode=url.searchParams.get("sslmode")??(["127.0.0.1","localhost","[::1]"].includes(url.hostname)?"disable":"verify-full");
  if(!["disable","require","verify-full"].includes(sslmode)||(!["127.0.0.1","localhost","[::1]"].includes(url.hostname)&&sslmode==="disable"))throw new BackupFault("BACKUP_CONNECTION_INVALID");
  const db=this.clientFactory(this.config.databaseUrl);
  try{return await db.$transaction(async tx=>{
   await tx.$executeRaw`SET TRANSACTION READ ONLY`;
   const [row]=await tx.$queryRaw<{systemId:string;database:string;role:string;schema:string;major:number}[]>`SELECT (pg_catalog.pg_control_system()).system_identifier::text AS "systemId",current_database() AS database,current_user AS role,current_schema() AS schema,(current_setting('server_version_num')::integer / 10000)::integer AS major`;
   if(!row||row.systemId!==expected.systemId||row.database!==expected.database||row.role!==expected.role||row.schema!==expected.schema||row.major!==expected.major)throw new BackupFault("BACKUP_SOURCE_IDENTITY");
   const history=await tx.$queryRaw<{migration_name:string;checksum:string;finished_at:Date|null;rolled_back_at:Date|null}[]>`SELECT migration_name,checksum,finished_at,rolled_back_at FROM public._prisma_migrations ORDER BY migration_name`;
   const migrations=history.map(m=>({name:m.migration_name,checksum:m.checksum}));
   if(history.some(m=>!m.finished_at||m.rolled_back_at)||JSON.stringify(migrations)!==JSON.stringify(this.config.approvedMigrations))throw new BackupFault("BACKUP_SCHEMA_INCOMPATIBLE");
   const [snapshot]=await tx.$queryRaw<{snapshot:string}[]>`SELECT pg_export_snapshot() AS snapshot`;
   if(!snapshot||! /^[0-9a-f-]+$/i.test(snapshot.snapshot))throw new BackupFault("BACKUP_SNAPSHOT_INVALID");
   const attachments=await tx.attachment.findMany({select:{id:true,storageKey:true,sha256:true,size:true,filename:true,contentType:true},orderBy:{id:"asc"}});
   const database=await this.dump({executable:this.config.executable,args:["--format=custom","--no-owner","--no-privileges","--no-password",`--snapshot=${snapshot.snapshot}`],env:{SystemRoot:process.env.SystemRoot,WINDIR:process.env.WINDIR,TEMP:process.env.TEMP,TMP:process.env.TMP,PGHOST:url.hostname,PGPORT:url.port||"5432",PGDATABASE:expected.database,PGUSER:expected.role,PGPASSWORD:decodeURIComponent(url.password),PGSSLMODE:sslmode,PGCONNECT_TIMEOUT:"10"}});
   if(database.subarray(0,5).toString("ascii")!=="PGDMP")throw new BackupFault("BACKUP_DUMP_FORMAT");
   return consume({identity:expected,migrations,database,attachments});
  },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead,maxWait:10000,timeout:120000});}finally{await db.$disconnect();}
 }
}
