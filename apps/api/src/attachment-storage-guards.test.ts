import {beforeEach,describe,it,expect,vi} from "vitest";
import path from "node:path";
import {createHash} from "node:crypto";
import {LocalAttachmentStorage} from "./attachment-storage.js";
const fs=vi.hoisted(()=>({mkdir:vi.fn(),realpath:vi.fn(),lstat:vi.fn(),open:vi.fn(),unlink:vi.fn()}));
vi.mock("node:fs/promises",()=>fs);
const root=path.resolve("synthetic-private-root"),bytes=Buffer.from("%PDF-1.7\nsynthetic\n%%EOF\n"),sha256=createHash("sha256").update(bytes).digest("hex"),file={storageKey:sha256+"-12345678-1234-1234-1234-123456789012",sha256,size:bytes.length,filename:"proof.pdf",contentType:"application/pdf"};
const directory=()=>({isDirectory:()=>true,isSymbolicLink:()=>false}),regular=()=>({isFile:()=>true,isSymbolicLink:()=>false,nlink:1,ino:100,dev:1,size:bytes.length,mtimeMs:1});
const handle={stat:vi.fn(),read:vi.fn(),close:vi.fn()};
beforeEach(()=>{vi.resetAllMocks();fs.realpath.mockImplementation(async p=>p);fs.lstat.mockImplementation(async p=>p===root?directory():regular());fs.open.mockResolvedValue(handle);handle.stat.mockResolvedValue(regular());handle.read.mockImplementation(async(buffer,offset,length,position)=>{const count=bytes.copy(buffer,offset,position,position+length);return {bytesRead:count,buffer};});});
describe("attachment filesystem guard fault injection, no real links required",()=>{
it("rejects file symlink before opening any handle",async()=>{fs.lstat.mockImplementation(async p=>p===root?directory():{...regular(),isSymbolicLink:()=>true});await expect(new LocalAttachmentStorage(root).read(file)).rejects.toMatchObject({status:409});expect(fs.open).not.toHaveBeenCalled();});
it("rejects unexpected hardlink count before opening",async()=>{fs.lstat.mockImplementation(async p=>p===root?directory():{...regular(),nlink:2});await expect(new LocalAttachmentStorage(root).read(file)).rejects.toMatchObject({status:409});expect(fs.open).not.toHaveBeenCalled();});
it("rejects configured root symlink and canonical path mismatch",async()=>{fs.lstat.mockResolvedValue({...directory(),isSymbolicLink:()=>true});await expect(new LocalAttachmentStorage(root).read(file)).rejects.toMatchObject({status:503});fs.lstat.mockImplementation(async p=>p===root?directory():regular());fs.realpath.mockResolvedValue(path.resolve("foreign-root"));await expect(new LocalAttachmentStorage(root).read(file)).rejects.toMatchObject({status:503});expect(fs.open).not.toHaveBeenCalled();});
it("checks the opened inode, not only initial pathname",async()=>{handle.stat.mockResolvedValue({...regular(),ino:101});await expect(new LocalAttachmentStorage(root).read(file)).rejects.toMatchObject({status:409});expect(handle.read).not.toHaveBeenCalled();expect(handle.close).toHaveBeenCalledTimes(1);});
it("rejects post-read growth and closes the handle",async()=>{handle.stat.mockResolvedValueOnce(regular()).mockResolvedValueOnce({...regular(),size:bytes.length+1});await expect(new LocalAttachmentStorage(root).read(file)).rejects.toMatchObject({status:409});expect(handle.close).toHaveBeenCalledTimes(1);});
it("rejects path replaced by a symlink while reading",async()=>{let files=0;fs.lstat.mockImplementation(async p=>p===root?directory():++files===1?regular():{...regular(),isSymbolicLink:()=>true});await expect(new LocalAttachmentStorage(root).read(file)).rejects.toMatchObject({status:409});expect(handle.close).toHaveBeenCalledTimes(1);});
it("fails closed on read error and releases own handle",async()=>{handle.read.mockRejectedValue(new Error("synthetic read failure"));await expect(new LocalAttachmentStorage(root).read(file)).rejects.toMatchObject({status:503});expect(handle.close).toHaveBeenCalledTimes(1);});
});
