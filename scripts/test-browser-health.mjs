import assert from "node:assert/strict";
import {readFileSync,writeFileSync} from "node:fs";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
const base=process.env.NOVO_E2E_DRAFT ?? fileURLToPath(new URL("../",import.meta.url)),req=createRequire(process.cwd()+"/apps/api/package.json"),ts=req("typescript");
const out=ts.transpileModule(readFileSync(base+"/e2e/activity-browser-health.ts","utf8"),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;

const {BrowserHealthLedger:L}=await import("data:text/javascript;base64,"+Buffer.from(out).toString("base64"));
let count=0;
const rule={method:"GET",path:"/api/v1/me",status:401,limit:2};
function check(name,action,expectError=false){const x=new L();action(x);const result=x.finish();assert.equal(result.errors.length>0,expectError,name);count++;}
check("deny unauthenticated responses without phase",x=>{x.request("1","GET",rule.path);x.response("1",401);},true);
check("bounded expected denial and paired console",x=>{const close=x.begin("login",[rule]);x.request("1","GET",rule.path);x.response("1",401);close();x.consoleResource(rule.path,401);});
check("late response belonging to closed phase",x=>{const close=x.begin("login",[rule]);x.request("1","GET",rule.path);close();x.response("1",401);x.consoleResource(rule.path,401);});
check("new authenticated request after phase closes",x=>{x.begin("login",[rule])();x.request("1","GET",rule.path);x.response("1",401);},true);
check("wrong endpoint",x=>{x.begin("login",[rule]);x.request("1","GET","/api/v1/activities");x.response("1",401);},true);
check("wrong method",x=>{x.begin("login",[rule]);x.request("1","POST",rule.path);x.response("1",401);},true);
check("server error always fails",x=>{x.begin("login",[rule]);x.request("1","GET",rule.path);x.response("1",500);},true);
check("over budget fails",x=>{x.begin("login",[{...rule,limit:1}]);for(const id of ["1","2"]){x.request(id,"GET",rule.path);x.response(id,401);}},true);
check("arbitrary console error still fails",x=>{x.begin("login",[rule]);x.unexpectedConsole("private-password-cookie-token");},true);
check("unmatched console status",x=>x.consoleResource(rule.path,401),true);
check("duplicate console event cannot reuse one allowance",x=>{x.begin("login",[rule]);x.request("1","GET",rule.path);x.response("1",401);x.consoleResource(rule.path,401);x.consoleResource(rule.path,401);},true);
check("console before response is paired later",x=>{x.begin("login",[rule]);x.request("1","GET",rule.path);x.consoleResource(rule.path,401);x.response("1",401);});
check("adopt existing pending request only for explicit phase",x=>{x.request("1","GET",rule.path);x.begin("revocation",[rule],true);x.response("1",401);});
check("no implicit adoption",x=>{x.request("1","GET",rule.path);x.begin("login",[rule]);x.response("1",401);},true);
check("no retroactive approval",x=>{x.request("1","GET",rule.path);x.response("1",401);x.begin("revocation",[rule],true);},true);
check("documented cancelled collection request",x=>{x.request("1","GET","/api/v1/activities");x.failed("1","net::ERR_ABORTED");});
check("aborted mutation fails",x=>{x.request("1","PATCH","/api/v1/activities/x/category");x.failed("1","net::ERR_ABORTED");},true);
check("page errors still fail",x=>x.pageError("private-cookie-value"),true);
check("ordinary successful request",x=>{x.request("1","GET",rule.path);x.response("1",200);});
for(const bad of [{...rule,status:500},{...rule,limit:99},{...rule,path:"/api/v1/me?token=secret"}]){assert.throws(()=>new L().begin("login",[bad]));count++;}
const sensitive=new L();sensitive.unexpectedConsole("secret-must-not-appear");assert.ok(!JSON.stringify(sensitive.finish()).includes("secret-must-not-appear"));count++;
const repeated=new L();repeated.consoleResource(rule.path,401);assert.deepEqual(repeated.finish(),repeated.finish());count++;
const result={passed:count,failed:0,database:"NOT USED",browser:"NOT LAUNCHED"};
console.log(JSON.stringify(result));

