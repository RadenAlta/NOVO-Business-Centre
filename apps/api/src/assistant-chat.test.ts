import request from "supertest";
import {afterEach,beforeEach,describe,it,expect,vi} from "vitest";
import type {NextFunction,Request,Response} from "express";
import type {AuthenticatedRequest} from "./types.js";
const db=vi.hoisted(()=>({knowledgeDocument:{findMany:vi.fn()},aiInteraction:{create:vi.fn()}}));
vi.mock("./db.js",()=>({prisma:db}));
vi.mock("./env.js",()=>({env:{NODE_ENV:"test",WEB_ORIGIN:"http://localhost:5173",ML_SERVICE_URL:"http://ml.invalid",UPLOAD_DIR:"unused-synthetic-storage",SESSION_TTL_SECONDS:300,ACTIVITY_INSIGHTS_PROVIDER_ENABLED:"false"}}));
vi.mock("./auth.js",async original=>{const actual=await original<typeof import("./auth.js")>();return {...actual,authenticate:(req:Request,res:Response,next:NextFunction)=>{
 // Synthetic session adapter; existing origin and CSRF middleware remain real.
 if(req.headers["x-synthetic-session"]!=="yes"){res.status(401).json({error:{code:"UNAUTHENTICATED"}});return;}
 (req as AuthenticatedRequest).auth={id:"synthetic-actor",tenantId:"synthetic-tenant",role:"VIEWER",email:"synthetic@example.test",name:"Synthetic"};
 (req as AuthenticatedRequest).session={id:"synthetic-session",csrfTokenHash:actual.hashSecret("synthetic-csrf")};next();
}};});
import {app} from "./app.js";
const headers={Origin:"http://localhost:5173","x-synthetic-session":"yes","x-novo-csrf":"synthetic-csrf"};
beforeEach(()=>{vi.resetAllMocks();vi.stubGlobal("fetch",vi.fn());db.knowledgeDocument.findMany.mockResolvedValue([{id:"synthetic-doc",title:"Panduan Shuttle",content:"Dokumen sintetis tentang prosedur pembayaran."}]);db.aiInteraction.create.mockResolvedValue({id:"synthetic-interaction"});});
afterEach(()=>vi.unstubAllGlobals());
describe("SQ24 actual Express app route, synthetic session and mocked DB/ML",()=>{
 it("refuses outside context before any knowledge query, persistence, or network",async()=>{const r=await request(app).post("/api/v1/assistant/chat").set(headers).send({question:"Ceritakan gosip selebriti terbaru"});expect(r.status).toBe(200);expect(r.body).toMatchObject({intent:"OUT_OF_SCOPE",retrievalMode:"scope_refusal",sources:[]});expect(db.knowledgeDocument.findMany).not.toHaveBeenCalled();expect(db.aiInteraction.create).not.toHaveBeenCalled();expect(fetch).not.toHaveBeenCalled();});
 it("preserves tenant-scoped in-context route and existing response contract",async()=>{vi.mocked(fetch).mockResolvedValue(new globalThis.Response(JSON.stringify({answer:"Prosedur sintetis",sources:["Panduan Shuttle"],intent:"OPERATIONS",retrievalMode:"lexical_fallback+retrieval_only"}),{status:200,headers:{"content-type":"application/json"}}));const r=await request(app).post("/api/v1/assistant/chat").set(headers).send({question:"Bagaimana prosedur pembayaran shuttle?"});expect(r.status).toBe(200);expect(r.body.answer).toBe("Prosedur sintetis");expect(db.knowledgeDocument.findMany).toHaveBeenCalledExactlyOnceWith({where:{tenantId:"synthetic-tenant"},select:{id:true,title:true,content:true}});expect(db.aiInteraction.create.mock.calls[0]?.[0].data).toMatchObject({tenantId:"synthetic-tenant",userId:"synthetic-actor",feature:"RAG_CHAT"});expect(fetch).toHaveBeenCalledOnce();});
 it("keeps authentication and CSRF ahead of the scope guard",async()=>{expect((await request(app).post("/api/v1/assistant/chat").send({question:"Apa zodiak hari ini?"})).status).toBe(401);expect((await request(app).post("/api/v1/assistant/chat").set("x-synthetic-session","yes").set("Origin",headers.Origin).send({question:"Apa zodiak hari ini?"})).status).toBe(403);expect(fetch).not.toHaveBeenCalled();});
 it("keeps invalid input a validation failure, not a successful refusal",async()=>{const r=await request(app).post("/api/v1/assistant/chat").set(headers).send({question:""});expect(r.status).toBe(400);expect(fetch).not.toHaveBeenCalled();expect(db.knowledgeDocument.findMany).not.toHaveBeenCalled();});
});
