import type {AttachmentStorage,StoredFile} from "./attachment-storage.js";
import type {BackupIdentity,BackupManifest,BackupSource,BackupSnapshot} from "./backup-engine.js";
import {BackupFault} from "./backup-engine.js";

// Adapter boundary for a future reviewed PostgreSQL exporter: dump + attachment rows MUST
// originate from the same read-only snapshot and its lease MUST stay open through consume().
// No default exporter is installed and no pg_dump command runs on application startup.
export interface SnapshotExporter {withSnapshot<T>(consume:(snapshot:{identity:BackupIdentity;migrations:BackupManifest["migrations"];database:Buffer;attachments:({id:string}&StoredFile)[]})=>Promise<T>):Promise<T>}
export class AttachmentBackupSource implements BackupSource {
 constructor(readonly expectedIdentity:BackupIdentity,private readonly exporter:SnapshotExporter,private readonly attachments:Pick<AttachmentStorage,"read">){}
 capture<T>(consume:(snapshot:BackupSnapshot)=>Promise<T>):Promise<T>{return this.exporter.withSnapshot(async snapshot=>{
  const byId=new Map(snapshot.attachments.map(a=>[a.id,a]));
  if(byId.size!==snapshot.attachments.length)throw new BackupFault("BACKUP_DUPLICATE_ATTACHMENT");
  return consume({...snapshot,readAttachment:async id=>{const file=byId.get(id);if(!file)throw new BackupFault("BACKUP_ATTACHMENT_NOT_IN_SNAPSHOT");return this.attachments.read(file);}});
 });}
}
