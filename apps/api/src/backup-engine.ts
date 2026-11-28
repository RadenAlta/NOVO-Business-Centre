import {createCipheriv,createDecipheriv,createHash,randomBytes,randomUUID} from "node:crypto";
import {z} from "zod";

// No database URL, shell command, browser, or production restore adapter lives in this engine.
// A provider must keep its read-only snapshot open until capture's callback completes.
export const sha256=(bytes:Buffer)=>createHash("sha256").update(bytes).digest("hex");
const digest=z.string().regex(/^[a-f0-9]{64}$/);
const migration=z.strictObject({name:z.string().regex(/^[a-zA-Z0-9_]+$/),checksum:digest});
const identity=z.strictObject({systemId:z.string().regex(/^\d+$/),database:z.string().min(1),role:z.string().min(1),schema:z.literal("public"),major:z.number().int().min(14)});
const part=z.strictObject({key:z.string().uuid(),sha256:digest,bytes:z.number().int().positive().max(64*1024*1024),cipherSha256:digest});
const manifestSchema=z.strictObject({version:z.literal(1),jobId:z.string().uuid(),createdAt:z.string().datetime(),identity,migrations:z.array(migration).min(1),database:part,attachments:z.array(z.strictObject({id:z.string().min(1).max(100),storageKey:z.string().min(1).max(200),...part.shape}))});
export type BackupManifest=z.infer<typeof manifestSchema>;
export type BackupIdentity=z.infer<typeof identity>;
export type BackupReceipt={manifestKey:string;manifestSha256:string;bytes:string;attachmentCount:number;schemaSha256:string;postgresMajor:number};
export type BackupSnapshot={identity:BackupIdentity;migrations:z.infer<typeof migration>[];database:Buffer;attachments:{id:string;storageKey:string;sha256:string;size:number}[];readAttachment:(id:string)=>Promise<Buffer>};
export interface BackupSource {readonly expectedIdentity:BackupIdentity;capture<T>(consume:(snapshot:BackupSnapshot)=>Promise<T>):Promise<T>}
// Immutable, private storage. Implementations must reject traversal, links, overwrite and public roots.
export interface BackupStore {put(key:string,bytes:Buffer):Promise<void>;read(key:string):Promise<Buffer>}
export class BackupFault extends Error {constructor(public readonly code:string){super(code);}}
const fail=(code:string):never=>{throw new BackupFault(code);};
const maxBytes=64*1024*1024;
export class BackupEngine {
 constructor(private readonly store:BackupStore,private readonly key:Buffer){if(key.length!==32)fail("BACKUP_KEY_INVALID");this.key=Buffer.from(key);}
 private seal(bytes:Buffer,aad:string):Buffer{const iv=randomBytes(12),cipher=createCipheriv("aes-256-gcm",this.key,iv);cipher.setAAD(Buffer.from(aad));return Buffer.concat([iv,cipher.update(bytes),cipher.final(),cipher.getAuthTag()]);}
 private open(bytes:Buffer,aad:string):Buffer{try{if(bytes.length<29||bytes.length>maxBytes+28)fail("BACKUP_INTEGRITY");const cipher=createDecipheriv("aes-256-gcm",this.key,bytes.subarray(0,12));cipher.setAAD(Buffer.from(aad));cipher.setAuthTag(bytes.subarray(-16));return Buffer.concat([cipher.update(bytes.subarray(12,-16)),cipher.final()]);}catch{return fail("BACKUP_INTEGRITY");}}
 private async write(jobId:string,bytes:Buffer){if(!bytes.length||bytes.length>maxBytes)fail("BACKUP_SIZE_LIMIT");const key=randomUUID(),encrypted=this.seal(bytes,`${jobId}/${key}`);await this.store.put(key,encrypted);return {key,bytes:bytes.length,sha256:sha256(bytes),cipherSha256:sha256(encrypted)};}
 async create(jobId:string,source:BackupSource):Promise<BackupReceipt>{
  z.string().uuid().parse(jobId);
  const receipt=await source.capture(async snapshot=>{
   identity.parse(snapshot.identity);z.array(migration).min(1).parse(snapshot.migrations);
   if(JSON.stringify(identity.parse(source.expectedIdentity))!==JSON.stringify(identity.parse(snapshot.identity)))fail("BACKUP_SOURCE_IDENTITY");
   if(new Set(snapshot.migrations.map(m=>m.name)).size!==snapshot.migrations.length)fail("BACKUP_SCHEMA_INVALID");
   const database=await this.write(jobId,snapshot.database),attachments:BackupManifest["attachments"]=[],ids=new Set<string>();
   for(const item of snapshot.attachments){if(ids.has(item.id))fail("BACKUP_DUPLICATE_ATTACHMENT");ids.add(item.id);const bytes=await snapshot.readAttachment(item.id);if(bytes.length!==item.size||sha256(bytes)!==item.sha256)fail("BACKUP_ATTACHMENT_INTEGRITY");attachments.push({id:item.id,storageKey:item.storageKey,...await this.write(jobId,bytes)});}
   const manifest=manifestSchema.parse({version:1,jobId,createdAt:new Date().toISOString(),identity:snapshot.identity,migrations:snapshot.migrations,database,attachments});
   const sealed=await this.write(jobId,Buffer.from(JSON.stringify(manifest)));
   return {manifestKey:sealed.key,manifestSha256:sealed.cipherSha256,bytes:String(database.bytes+28+attachments.reduce((sum,a)=>sum+a.bytes+28,0)+sealed.bytes+28),attachmentCount:attachments.length,schemaSha256:sha256(Buffer.from(JSON.stringify(manifest.migrations))),postgresMajor:manifest.identity.major};
  });
  await this.verify(jobId,receipt);return receipt;
 }
 async verify(jobId:string,receipt:BackupReceipt):Promise<BackupManifest>{
  try{
   z.string().uuid().parse(jobId);z.string().uuid().parse(receipt.manifestKey);digest.parse(receipt.manifestSha256);
   const bytes=await this.store.read(receipt.manifestKey);if(sha256(bytes)!==receipt.manifestSha256)fail("BACKUP_INTEGRITY");
   const manifest=manifestSchema.parse(JSON.parse(this.open(bytes,`${jobId}/${receipt.manifestKey}`).toString("utf8")));
   if(manifest.jobId!==jobId||manifest.identity.major!==receipt.postgresMajor||sha256(Buffer.from(JSON.stringify(manifest.migrations)))!==receipt.schemaSha256||manifest.attachments.length!==receipt.attachmentCount)fail("BACKUP_INTEGRITY");
   const parts=[manifest.database,...manifest.attachments];if(new Set(manifest.attachments.map(a=>a.id)).size!==manifest.attachments.length||new Set(parts.map(p=>p.key)).size!==parts.length||String(parts.reduce((n,p)=>n+p.bytes+28,bytes.length))!==receipt.bytes)fail("BACKUP_INTEGRITY");
   for(const p of parts){const encrypted=await this.store.read(p.key);if(sha256(encrypted)!==p.cipherSha256)fail("BACKUP_INTEGRITY");const plain=this.open(encrypted,`${jobId}/${p.key}`);if(plain.length!==p.bytes||sha256(plain)!==p.sha256)fail("BACKUP_INTEGRITY");}
   return manifest;
  }catch{return fail("BACKUP_INTEGRITY");}
 }
 async restorePreflight(jobId:string,receipt:BackupReceipt,target:RestoreTarget,expected:BackupIdentity,migrations:BackupManifest["migrations"]){
  if(target.mode!=="SYNTHETIC")fail("RESTORE_TARGET_REJECTED");
  const manifest=await this.verify(jobId,receipt),actual=await target.inspect();
  if(target.mode!=="SYNTHETIC"||!actual.empty||!actual.disposable||JSON.stringify(identity.parse(actual.identity))!==JSON.stringify(identity.parse(expected))||actual.identity.systemId===manifest.identity.systemId||actual.identity.database==="novo_test"||actual.identity.major!==manifest.identity.major)fail("RESTORE_TARGET_REJECTED");
  if(JSON.stringify(migrations)!==JSON.stringify(manifest.migrations))fail("RESTORE_SCHEMA_INCOMPATIBLE");
  return {manifest,confirmation:`RESTORE ${jobId} TO ${expected.systemId}/${expected.database}`};
 }
 // Only a synthetic adapter is executable in this delivery. Production restore is intentionally absent.
 async restoreSynthetic(jobId:string,receipt:BackupReceipt,target:RestoreTarget,expected:BackupIdentity,migrations:BackupManifest["migrations"],confirmation:string,confirmed:boolean){
  const checked=await this.restorePreflight(jobId,receipt,target,expected,migrations);
  if(!confirmed||confirmation!==checked.confirmation)fail("RESTORE_CONFIRMATION_REQUIRED");
  // Recheck immediately before any writer, rather than trusting an earlier preflight/UI result.
  await this.restorePreflight(jobId,receipt,target,expected,migrations);
  try{await target.stage(checked.manifest,async p=>this.open(await this.store.read(p.key),`${jobId}/${p.key}`));await target.verify();await target.publish();}
  catch{try{await target.abort();}catch{fail("RESTORE_RECOVERY_FAILED");}fail("RESTORE_FAILED");}
 }
}
export interface RestoreTarget {readonly mode:"SYNTHETIC";inspect():Promise<{identity:BackupIdentity;empty:boolean;disposable:boolean}>;stage(manifest:BackupManifest,read:(part:{key:string})=>Promise<Buffer>):Promise<void>;verify():Promise<void>;publish():Promise<void>;abort():Promise<void>}
