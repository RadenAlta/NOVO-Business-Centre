import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Reporter from './browser-progress-reporter.mjs';
import { validateProgress, validateRegistrations } from './browser-evidence.mjs';
const root=mkdtempSync(join(tmpdir(),'novo-reporter-')),previous={run:process.env.NOVO_E2E_RUN_ID,raw:process.env.NOVO_BROWSER_RAW_ROOT};
const runId='a'.repeat(32),inventory={tests:['synthetic scenario'],projects:['desktop-utc']};let passed=0;
function check(body){body();passed++;}
try{
 process.env.NOVO_E2E_RUN_ID=runId;process.env.NOVO_BROWSER_RAW_ROOT=root;
 const reporter=new Reporter(),test={id:'one',title:inventory.tests[0],parent:{project:()=>({name:'desktop-utc'})},outcome:()=> 'unexpected'};
 reporter.onBegin({}, {allTests:()=>[test]});
 const directory=join(root,'browser-artifacts','case-desktop-utc');mkdirSync(directory,{recursive:true});
 const file=join(directory,'error-context.md');writeFileSync(file,'Secret password=private only');
 mkdirSync(join(directory,'attachments'));
 const health=join(directory,'browser-health-summary.json'),copy=join(directory,'attachments','health-copy.json');
 writeFileSync(health,'{"responses":1}');writeFileSync(copy,readFileSync(health));
 const result={retry:0,status:'failed',duration:25,errors:[{message:'secret'}],attachments:[{name:'error-context',path:file},{name:'browser-health-summary',path:copy}]};
 reporter.onTestBegin(test,result);
 let rows=readFileSync(join(root,'browser-progress.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
 check(()=>assert.equal(validateProgress(rows,runId,inventory).running.length,1));
 reporter.onTestEnd(test,result);reporter.onEnd({status:'failed'});
 rows=readFileSync(join(root,'browser-progress.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
 check(()=>assert.equal(validateProgress(rows,runId,inventory).ended,1));
 check(()=>assert(!JSON.stringify(rows).includes('secret')));
 const registry=readFileSync(join(root,'artifact-registration.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
 check(()=>assert.equal(validateRegistrations(registry,root,runId,inventory).length,3));
 check(()=>assert.equal(registry[0].type,'context'));
 check(()=>assert.equal(readFileSync(file,'utf8'),'Secret password=private only'));
 check(()=>assert(registry.some(row=>row.path.endsWith('/browser-health-summary.json'))));
 check(()=>assert(registry.some(row=>row.path.endsWith('/attachments/health-copy.json'))));
 check(()=>assert.throws(()=>new Reporter().onBegin({}, {allTests:()=>[test]})));
 check(()=>assert.throws(()=>reporter.onTestBegin({...test,id:'foreign'},result)));
 console.log(JSON.stringify({passed,failed:0,database:'NOT USED',browser:'NOT LAUNCHED'}));
}finally{
 for(const [name,value] of [['NOVO_E2E_RUN_ID',previous.run],['NOVO_BROWSER_RAW_ROOT',previous.raw]]){if(value===undefined)delete process.env[name];else process.env[name]=value;}
 if(!root.startsWith(join(tmpdir(),'novo-reporter-')))throw Error('Unsafe cleanup');rmSync(root,{recursive:true,force:true});
}
