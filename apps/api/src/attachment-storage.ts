import path from "node:path";
import {fileURLToPath} from "node:url";
import {createHash,randomUUID} from "node:crypto";
import {constants} from "node:fs";
import {mkdir,realpath,lstat,open,unlink} from "node:fs/promises";
import {MAX_ATTACHMENT_BYTES} from "@novo/contracts/attachments";
import {HttpError} from "./lib.js";
export type StoredFile={storageKey:string;sha256:string;size:number;filename:string;contentType:string};
export interface AttachmentStorage { put(bytes:Buffer,filename:string,contentType:string):Promise<StoredFile>; read(file:StoredFile):Promise<Buffer>; remove(file:StoredFile):Promise<void>; }
const unavailable=()=>new HttpError(503,"ATTACHMENT_STORAGE_UNAVAILABLE","Penyimpanan dokumen tidak tersedia; dokumen tidak dianggap tersimpan.");
const integrity=()=>new HttpError(409,"ATTACHMENT_INTEGRITY_FAILED","Integritas dokumen tidak sesuai metadata. Dokumen tidak dapat digunakan.");
export function validateAttachment(bytes:Buffer,filename:string,mime:string){
 if(!bytes.length||bytes.length>MAX_ATTACHMENT_BYTES)throw new HttpError(400,"ATTACHMENT_SIZE","Unggah satu dokumen dengan ukuran 1 byte sampai 5 MiB.");
 let detected:string|undefined;
 if(/^%PDF-(1\.[0-7]|2\.0)/.test(bytes.subarray(0,8).toString("ascii"))&&bytes.subarray(Math.max(0,bytes.length-1024)).toString("latin1").trimEnd().endsWith("%%EOF"))detected="application/pdf";
 else if(bytes.length>=4&&bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff&&bytes[bytes.length-2]===0xff&&bytes[bytes.length-1]===0xd9)detected="image/jpeg";
 else if(bytes.length>=45&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))&&bytes.readUInt32BE(8)===13&&bytes.subarray(12,16).toString("ascii")==="IHDR"&&bytes.subarray(bytes.length-8,bytes.length-4).toString("ascii")==="IEND"){
  const w=bytes.readUInt32BE(16),h=bytes.readUInt32BE(20);if(w>0&&h>0&&w<=20000&&h<=20000&&BigInt(w)*BigInt(h)<=40000000n)detected="image/png";
 }else if(bytes.length>=20&&bytes.subarray(0,4).toString("ascii")==="RIFF"&&bytes.subarray(8,12).toString("ascii")==="WEBP"&&bytes.readUInt32LE(4)===bytes.length-8&&["VP8 ","VP8L","VP8X"].includes(bytes.subarray(12,16).toString("ascii"))&&bytes.readUInt32LE(16)>0&&bytes.readUInt32LE(16)<=bytes.length-20)detected="image/webp";
 const extensions:Record<string,string[]>={"application/pdf":[".pdf"],"image/jpeg":[".jpg",".jpeg"],"image/png":[".png"],"image/webp":[".webp"]};
 const basename=path.posix.basename(path.win32.basename(filename));
 if(!detected||(mime!==""&&mime!=="application/octet-stream"&&detected!==mime)||!extensions[detected]?.includes(path.extname(basename).toLowerCase()))throw new HttpError(400,"INVALID_FILE_SIGNATURE","Isi, ekstensi, dan tipe dokumen harus sesuai PDF/JPEG/PNG/WEBP.");
 const extension=path.extname(basename).toLowerCase();const safeStem=basename.slice(0,-extension.length).replace(/[^a-zA-Z0-9._-]/g,"_").slice(0,180-extension.length)||"document";
 return {filename:safeStem+extension,contentType:detected,sha256:createHash("sha256").update(bytes).digest("hex"),size:bytes.length};
}
const equalPath=(a:string,b:string)=>process.platform==="win32"?a.toLowerCase()===b.toLowerCase():a===b;
/** Existing UPLOAD_DIR mounted/private local storage, no public URLs and no secondary provider. */
export class LocalAttachmentStorage implements AttachmentStorage{
 private readonly root:string;
 constructor(root:string){this.root=path.resolve(root);}
 private async directory(create=false){try{const webRoot=fileURLToPath(new URL("../../web/",import.meta.url)),relative=path.relative(webRoot,this.root);if(relative===""||(!path.isAbsolute(relative)&&relative!==".."&&!relative.startsWith(".."+path.sep)))throw unavailable();if(create){let ancestor=this.root;for(;;){try{const current=await lstat(ancestor);if(!current.isDirectory()||current.isSymbolicLink()||!equalPath(await realpath(ancestor),ancestor))throw unavailable();break;}catch(error){if((error as NodeJS.ErrnoException).code!=="ENOENT")throw error;const parent=path.dirname(ancestor);if(parent===ancestor)throw unavailable();ancestor=parent;}}await mkdir(this.root,{recursive:true,mode:0o700});}const stat=await lstat(this.root),actual=await realpath(this.root);if(!stat.isDirectory()||stat.isSymbolicLink()||!equalPath(actual,this.root))throw unavailable();return actual;}catch(e){if(e instanceof HttpError)throw e;throw unavailable();}}
 private async location(file:StoredFile){if(!/^[a-f0-9]{64}-[a-f0-9-]{16,64}$/i.test(file.storageKey)||!file.storageKey.toLowerCase().startsWith(file.sha256.toLowerCase()+"-")||!/^([a-f0-9]{64})$/i.test(file.sha256)||!Number.isSafeInteger(file.size)||file.size<1||file.size>MAX_ATTACHMENT_BYTES)throw integrity();const root=await this.directory(),target=path.resolve(root,file.storageKey);if(!equalPath(path.dirname(target),root))throw integrity();return target;}
 async put(bytes:Buffer,filename:string,contentType:string):Promise<StoredFile>{const meta=validateAttachment(bytes,filename,contentType);const root=await this.directory(true),file={...meta,storageKey:`${meta.sha256}-${randomUUID()}`},target=path.join(root,file.storageKey);let owned=false;try{const handle=await open(target,"wx",0o600);owned=true;try{const st=await handle.stat();if(!st.isFile()||st.nlink!==1)throw integrity();await handle.writeFile(bytes);await handle.sync();}finally{await handle.close();}return file;}catch(e){if(owned)try{await unlink(target);}catch{throw new HttpError(503,"ATTACHMENT_CLEANUP_FAILED","Upload gagal dan berkas privat perlu diperiksa pengelola.");}if(e instanceof HttpError)throw e;throw unavailable();}}
 async read(file:StoredFile):Promise<Buffer>{let handle:Awaited<ReturnType<typeof open>>|undefined;try{const target=await this.location(file),before=await lstat(target);if(before.isSymbolicLink()||!before.isFile()||before.nlink!==1)throw integrity();handle=await open(target,constants.O_RDONLY|(constants.O_NOFOLLOW??0));const st=await handle.stat();if(!st.isFile()||st.nlink!==1||st.ino!==before.ino||st.dev!==before.dev||st.size!==file.size)throw integrity();const bytes=Buffer.alloc(file.size);let offset=0;while(offset<bytes.length){const r=await handle.read(bytes,offset,bytes.length-offset,offset);if(!r.bytesRead)throw integrity();offset+=r.bytesRead;}const after=await handle.stat(),link=await lstat(target);if(after.size!==st.size||after.mtimeMs!==st.mtimeMs||after.ino!==st.ino||link.isSymbolicLink()||link.ino!==st.ino||after.nlink!==1||link.nlink!==1)throw integrity();let actual;try{actual=validateAttachment(bytes,file.filename,file.contentType);}catch{throw integrity();}if(actual.sha256.toLowerCase()!==file.sha256.toLowerCase())throw integrity();return bytes;}catch(e){if(e instanceof HttpError)throw e;throw unavailable();}finally{await handle?.close();}}
 async remove(file:StoredFile){try{const target=await this.location(file);const st=await lstat(target);if(st.isSymbolicLink()||!st.isFile()||st.nlink!==1||st.size!==file.size)throw integrity();await unlink(target);}catch(e){if((e as NodeJS.ErrnoException).code==="ENOENT")return;if(e instanceof HttpError)throw e;throw unavailable();}}
}
