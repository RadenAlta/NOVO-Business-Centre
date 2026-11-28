// Actual Axios HTTP against synthetic loopback endpoints; no browser, API service or DB.
import {createServer,type IncomingMessage,type ServerResponse,type Server} from "node:http";
import {afterEach,describe,it,expect,vi} from "vitest";
const owned:Server[]=[];
async function listen(handler:(req:IncomingMessage,res:ServerResponse)=>void){const server=createServer(handler);owned.push(server);await new Promise<void>((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve);});const address=server.address();if(!address||typeof address==="string")throw Error("No ephemeral address");return `http://127.0.0.1:${address.port}`;}
async function client(base:string){vi.stubEnv("VITE_API_URL",base+"/api/v1");vi.resetModules();const c=await import("./api");c.setActiveSession({user:{id:"synthetic",tenantId:"synthetic",name:"Synthetic",email:"fake@example.test",role:"OWNER"},tenant:{id:"synthetic",name:"Synthetic",slug:"synthetic"},csrfToken:"synthetic-memory-csrf"});return c;}
afterEach(async()=>{vi.unstubAllEnvs();vi.restoreAllMocks();for(const s of owned.splice(0)){s.closeAllConnections();await new Promise<void>((resolve,reject)=>s.close(error=>error?reject(error):resolve()));}});
describe("SQ05 real Axios loopback transport, synthetic only",()=>{
 it("preserves exact JSON money, multipart file bytes, private downloads and API errors",async()=>{
  const seen:{url:string|undefined;headers:IncomingMessage["headers"];body:Buffer}[]=[];
  const base=await listen((req,res)=>{const chunks:Buffer[]=[];req.on("data",b=>chunks.push(b));req.on("end",()=>{seen.push({url:req.url,headers:req.headers,body:Buffer.concat(chunks)});if(req.url?.endsWith("download")){res.setHeader("content-type","application/pdf");res.end("%PDF-synthetic-private");return;}if(req.url?.endsWith("conflict")){res.statusCode=409;res.setHeader("content-type","application/json");res.end(JSON.stringify({error:{code:"REVISION_CONFLICT",message:"Synthetic conflict"}}));return;}res.setHeader("content-type","application/json");res.end(JSON.stringify({accepted:true}));});});
  const c=await client(base);await c.api("/payments",{method:"POST",body:JSON.stringify({amount:"9007199254740993"})});
  expect(seen[0]?.headers["x-novo-csrf"]).toBe("synthetic-memory-csrf");expect(seen[0]?.headers.authorization).toBeUndefined();expect(JSON.parse(seen[0]!.body.toString()).amount).toBe("9007199254740993");
  const form=new FormData();form.append("entityType","FinancingCost");form.append("file",new File(["%PDF-synthetic-upload"],"synthetic.pdf",{type:"application/pdf"}));await c.api("/attachments",{method:"POST",body:form});
  const uploaded=seen[1]!;const boundary=uploaded.headers["content-type"]?.split("boundary=")[1];expect(boundary).toBeTruthy();expect(uploaded.body.toString()).toContain("--"+boundary);expect(uploaded.body.toString()).toContain("%PDF-synthetic-upload");expect(uploaded.body.toString()).toContain("FinancingCost");
  expect(await (await c.downloadApiFile("/attachments/synthetic/download")).text()).toBe("%PDF-synthetic-private");expect(seen[2]?.headers["x-novo-csrf"]).toBeUndefined();
  await expect(c.api("/conflict")).rejects.toMatchObject({status:409,code:"REVISION_CONFLICT"});
 });
 it("does not follow a cross-origin redirect carrying CSRF",async()=>{let foreign=0;const destination=await listen((_req,res)=>{foreign++;res.end("must not be reached");});const base=await listen((_req,res)=>{res.statusCode=307;res.setHeader("location",destination+"/steal");res.end();});const c=await client(base);await expect(c.api("/payments",{method:"POST",body:"{}"})).rejects.toMatchObject({code:"NETWORK_ERROR"});expect(foreign).toBe(0);});
 it("aborts an in-flight request without retry or orphaned server",async()=>{let started=0;let ready!:()=>void;const observed=new Promise<void>(resolve=>{ready=resolve;});const base=await listen((_req,_res)=>{started++;ready();});const c=await client(base);const controller=new AbortController();const pending=c.api("/slow",{signal:controller.signal});await observed;controller.abort();await expect(pending).rejects.toMatchObject({name:"AbortError"});expect(started).toBe(1);});
});
