import {constants} from "node:fs";
import {lstat,open,realpath} from "node:fs/promises";
import {isAbsolute,resolve,dirname,join,relative,sep} from "node:path";
import type {BackupStore} from "./backup-engine.js";
import {BackupFault} from "./backup-engine.js";

// Provision this directory privately outside application/deployment/public/media roots.
// Windows ACL provisioning and durable-volume validation remain operator responsibilities.
export class PrivateBackupStore implements BackupStore {
 private readonly root:string;
 constructor(root:string,private readonly forbiddenRoots:string[]){if(!isAbsolute(root)||!forbiddenRoots.length)throw new BackupFault("BACKUP_ROOT_INVALID");this.root=resolve(root);}
 private async path(key:string){
  if(!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(key))throw new BackupFault("BACKUP_PATH_INVALID");
  for(const forbidden of this.forbiddenRoots){const rel=relative(resolve(forbidden),this.root);if(rel===""||(rel!==".."&&!rel.startsWith(`..${sep}`)&&!isAbsolute(rel)))throw new BackupFault("BACKUP_ROOT_PUBLIC");}
  if(await realpath(this.root)!==this.root)throw new BackupFault("BACKUP_PATH_INVALID");
  for(let path=this.root;;path=dirname(path)){const s=await lstat(path);if(s.isSymbolicLink()||!s.isDirectory())throw new BackupFault("BACKUP_PATH_INVALID");if(dirname(path)===path)break;}
  return join(this.root,key+".enc");
 }
 async put(key:string,bytes:Buffer){const path=await this.path(key);if(!bytes.length||bytes.length>64*1024*1024+28)throw new BackupFault("BACKUP_SIZE_LIMIT");const file=await open(path,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);try{await file.writeFile(bytes);await file.sync();}finally{await file.close();}}
 async read(key:string){const path=await this.path(key),before=await lstat(path);if(!before.isFile()||before.isSymbolicLink()||before.nlink!==1||before.size>64*1024*1024+28)throw new BackupFault("BACKUP_PATH_INVALID");const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);try{const after=await file.stat();if(!after.isFile()||after.nlink!==1||after.ino!==before.ino||after.dev!==before.dev||after.size!==before.size)throw new BackupFault("BACKUP_PATH_INVALID");const data=await file.readFile();if(data.length!==after.size)throw new BackupFault("BACKUP_INTEGRITY");return data;}finally{await file.close();}}
}
