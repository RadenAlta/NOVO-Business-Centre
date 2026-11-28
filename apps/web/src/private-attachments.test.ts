import path from "node:path";
import {describe,it,expect} from "vitest";
import {resolveConfig,isFileServingAllowed,normalizePath} from "vite";
import {privateAttachmentDeny,isPrivateAttachmentRequest} from "../private-attachments";
const blob="a".repeat(64)+"-12345678-1234-1234-1234-123456789012";
describe("private attachment static-serving boundary, no browser/server",()=>{
it("denies direct, /@fs, encoded and legacy blob paths",()=>{for(const url of ["/uploads/"+blob,"/@fs/C:/private/"+blob,"/@fs/C:/private%2f"+blob+"?raw","/@fs/C:/private%252f"+blob,"/@fs/C:/private/"+blob+"%3fraw","/public/"+"b".repeat(64)+"-"+"c".repeat(32)])expect(isPrivateAttachmentRequest(url)).toBe(true);});
it("fails closed on invalid URI/NUL while preserving API/source/hashed JS routes",()=>{expect(isPrivateAttachmentRequest("/%XX")).toBe(true);expect(isPrivateAttachmentRequest("/x%00.js")).toBe(true);for(const url of ["/api/v1/attachments/csynthetic/download","/src/main.tsx","/assets/index-abc123.js","/reports"])expect(isPrivateAttachmentRequest(url)).toBe(false);});
it("actual installed Vite fs guard refuses private binaries even inside allowed workspace",async()=>{const workspace=path.resolve("../.."),config=await resolveConfig({configFile:false,root:process.cwd(),server:{fs:{strict:true,allow:[workspace],deny:privateAttachmentDeny}},logLevel:"silent"},"serve");expect(isFileServingAllowed(config,"/@fs/"+normalizePath(path.join(workspace,"apps/api/custom-private",blob)))).toBe(false);expect(isFileServingAllowed(config,"/@fs/"+normalizePath(path.join(workspace,"apps/api/uploads","plain.pdf")))).toBe(false);expect(isFileServingAllowed(config,"/@fs/"+normalizePath(path.join(process.cwd(),"src/main.tsx")))).toBe(true);});
});
