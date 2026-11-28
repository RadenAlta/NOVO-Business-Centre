import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, symlinkSync, linkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { canonical, fingerprint, artifactType, validateRegistrations, safeSummary, finalValue, writeFinal, seal, validatePublic, terminalCounts, validateProgress } from './browser-evidence.mjs';
const runId='a'.repeat(32), inventory={file:'activity-browser.07e1.spec.ts',suite:'Activity browser-only 07E1',tests:['scenario'],projects:['desktop-utc']};
const root=mkdtempSync(join(tmpdir(),'novo-e2e-protocol-')),raw=join(root,'private'),pub=join(root,'public');mkdirSync(raw);mkdirSync(pub);
let passed=0;const names=[];
function test(name,body){body();passed++;names.push(name);}
function put(root,name,data){writeFileSync(canonical(root,name),typeof data==='string'?data:JSON.stringify(data));}
const identity={system:'7708760802101465122',version:'170012',database:'novo_test',role:'novo_qa',schema:'public',started:'1234.50'};
const good={errors:[],stats:{expected:1,unexpected:0,skipped:0,flaky:0},suites:[{title:inventory.suite,specs:[{title:'scenario',file:inventory.file,ok:true,tests:[{projectName:'desktop-utc',expectedStatus:'passed',status:'expected',results:[{status:'passed',retry:0,duration:1,errors:[]}]}]}]}]};
try{
 put(raw,'owner.json',{runId,protocol:2});put(pub,'run.json',{runId,protocol:2,kind:'activity-qa',mode:'ActivityBrowser',identity});put(pub,'events.jsonl',[{runId,event:'recovery',detail:{status:'PASS'}},{runId,event:'postcheck-database',detail:{residue:0,migrations:12}},{runId,event:'postcheck-listeners',detail:{portsFree:[4000,5173,8016]}},{runId,event:'execution-complete'}].map(e=>JSON.stringify({...e,utc:new Date().toISOString()})).join('\n')+'\n');
 test('valid canonical root',()=>assert.equal(canonical(raw,'worker.log'),join(raw,'worker.log')));
 test('junction traversal rejected',()=>{const target=join(root,'synthetic-target');mkdirSync(target);symlinkSync(target,join(raw,'junction'),'junction');try{assert.throws(()=>canonical(raw,'junction/file.json'));}finally{rmSync(join(raw,'junction'));}});
 test('hard-linked diagnostic rejected',()=>{put(raw,'one.log','private');linkSync(join(raw,'one.log'),join(raw,'two.log'));try{assert.throws(()=>fingerprint(raw,'one.log'));}finally{rmSync(join(raw,'one.log'));rmSync(join(raw,'two.log'));}});
 for(const path of ['../escape','a/../../x','/absolute','C:/secret','a\\b','a//b','a/./b','a/../b'])test('reject path '+path,()=>assert.throws(()=>canonical(raw,path)));
 mkdirSync(join(raw,'browser-artifacts'));mkdirSync(join(raw,'browser-artifacts','case-desktop-utc'));
 const artifact='browser-artifacts/case-desktop-utc/error-context.md';put(raw,artifact,'password=synthetic-private; Cookie: session; csrfToken=private; postgresql://private');
 const original=readFileSync(canonical(raw,artifact));
 const reg={...fingerprint(raw,artifact),runId,source:'playwright-reporter',lifecycle:'test-end',title:'scenario',project:'desktop-utc',type:'context'};
 test('run-owned registered context',()=>assert.equal(validateRegistrations([reg],raw,runId,inventory).length,1));
 for(const field of ['runId','sha256','bytes','source','lifecycle','title','project','type'])test('reject invalid '+field,()=>assert.throws(()=>validateRegistrations([{...reg,[field]:field==='bytes'?999:'wrong'}],raw,runId,inventory)));
 test('duplicate registration',()=>assert.throws(()=>validateRegistrations([reg,reg],raw,runId,inventory)));
 test('wrong run argument',()=>assert.throws(()=>validateRegistrations([reg],raw,'not-a-run',inventory)));
 test('trace disabled explicit policy',()=>assert.throws(()=>artifactType('browser-artifacts/case/trace.zip')));
 test('trace recognized only with approval',()=>assert.equal(artifactType('browser-artifacts/case/trace.zip',{trace:true}),'trace'));
 test('screenshot recognized',()=>assert.equal(artifactType('browser-artifacts/case/image.png'),'screenshot'));
 test('health JSON recognized',()=>assert.equal(artifactType('browser-artifacts/case/health.json'),'health'));
 test('raw bytes preserved',()=>assert.deepEqual(readFileSync(canonical(raw,artifact)),original));
 test('summary excludes secret content',()=>assert(!JSON.stringify(safeSummary(reg,'artifact-0')).includes('password')));
 test('summary binds raw hash',()=>assert.equal(safeSummary(reg,'artifact-0').rawSha256,reg.sha256));
 test('missing terminal unknown',()=>assert.equal(terminalCounts(raw,inventory).started,'UNKNOWN'));
 put(raw,'browser.json','{partial');test('partial JSON unknown FAIL',()=>assert.equal(terminalCounts(raw,inventory).verified,false));
 put(raw,'browser.json',good);test('terminal validates real inventory',()=>assert.equal(terminalCounts(raw,inventory).passed,1));
 const begin={runId,seq:1,event:'test-begin',title:'scenario',project:'desktop-utc',retry:0,status:'running',errors:0};
 test('partial active test retained',()=>assert.equal(validateProgress([begin],runId,inventory).running.length,1));
 for(const row of [{...begin,runId:'b'.repeat(32)},{...begin,seq:4},{...begin,title:'unknown'},{...begin,retry:1}])test('invalid progress',()=>assert.throws(()=>validateProgress([row],runId,inventory)));
 test('duplicate progress begin rejected',()=>assert.throws(()=>validateProgress([begin,{...begin,seq:2}],runId,inventory)));
 for(const code of ['worker-deadline','cleanup-failure','manifest-failure','worktree-failure','writers-active'])test('failure retained '+code,()=>assert.equal(finalValue(runId,[code],{verified:true},'A'.repeat(64)).passed,false));
 test('missing terminal prevents success',()=>assert.equal(finalValue(runId,[],{verified:false},'A'.repeat(64)).passed,false));
 test('missing manifest prevents success',()=>assert.equal(finalValue(runId,[],{verified:true},null).passed,false));
 test('arbitrary secret error rejected',()=>assert.throws(()=>finalValue(runId,['password=secret'],{verified:true},null)));
 put(raw,'artifact-registration.jsonl',JSON.stringify(reg)+'\n');
 const plan=[{runId,path:'browser.json',source:'reporter-json'}];
 test('unregistered raw file rejected',()=>{put(raw,'unknown.log','private');assert.throws(()=>seal({rawRoot:raw,publicRoot:pub,runId,plan,inventory}));rmSync(canonical(raw,'unknown.log'));});
 const mh=seal({rawRoot:raw,publicRoot:pub,runId,plan,inventory});
 test('manifest hash format',()=>assert.match(mh,/^[A-F0-9]{64}$/));
 test('manifest classifies raw and safe',()=>{const m=JSON.parse(readFileSync(join(pub,'evidence-manifest.json')));assert(m.raw.every(r=>r.kind==='raw-private'));assert(m.files.some(r=>r.kind==='sanitized-summary'));});
 const final=finalValue(runId,[],terminalCounts(raw,inventory),mh);writeFinal(pub,final);
 test('idempotent identical final',()=>writeFinal(pub,final));
 test('conflicting final rejected',()=>assert.throws(()=>writeFinal(pub,{...final,passed:false})));
 test('sealed public validation',()=>assert(validatePublic(pub,raw,runId).includes('final-status.json')));
 test('raw diagnostic unchanged after seal',()=>assert.deepEqual(readFileSync(canonical(raw,artifact)),original));
 test('raw mutation rejected',()=>{put(raw,artifact,'changed');assert.throws(()=>validatePublic(pub,raw,runId));writeFileSync(canonical(raw,artifact),original);});
 test('unknown public/source rejected',()=>{put(pub,'unexpected.ts','source');assert.throws(()=>validatePublic(pub,raw,runId));rmSync(join(pub,'unexpected.ts'));});
 test('wrong run rejected',()=>assert.throws(()=>validatePublic(pub,raw,'b'.repeat(32))));
 test('validator CLI never overwrites raw partial report',()=>{
   const partial=join(root,'partial.json'),out=join(root,'result.json'),inv=join(root,'inventory.json');writeFileSync(partial,'{"password":"private",');writeFileSync(inv,JSON.stringify(inventory));const before=readFileSync(partial);
   const child=spawnSync(process.execPath,[fileURLToPath(new URL('./activity-browser-result.mjs',import.meta.url)),'result',partial,inv,out]);assert.equal(child.status,1);assert.deepEqual(readFileSync(partial),before);assert(!existsSync(out));
 });
 // Exercise the exact two CLI phases used by PowerShell, without any browser or database.
 const cliRaw=join(root,'cli-private'),cliPub=join(root,'cli-public');mkdirSync(cliRaw);mkdirSync(cliPub);
 put(cliRaw,'owner.json',{runId,protocol:2});put(cliPub,'run.json',{runId,protocol:2,kind:'activity-qa',mode:'ActivityBrowser',identity});
 put(cliPub,'events.jsonl',[{runId,event:'recovery',detail:{status:'PASS'}},{runId,event:'postcheck-database',detail:{residue:0,migrations:12}},{runId,event:'postcheck-listeners',detail:{portsFree:[4000,5173,8016]}},{runId,event:'execution-complete'}].map(e=>JSON.stringify({...e,utc:new Date().toISOString()})).join('\n')+'\n');
 put(cliRaw,'browser.json',good);put(cliRaw,'plan.json',[{runId,path:'browser.json',source:'reporter-json'}]);put(cliRaw,'errors.json',[]);
 const cliInventory=join(root,'cli-inventory.json');writeFileSync(cliInventory,JSON.stringify(inventory));
 const command=mode=>spawnSync(process.execPath,[fileURLToPath(new URL('./browser-evidence.mjs',import.meta.url)),mode,cliRaw,cliPub,runId,join(cliRaw,'plan.json'),cliInventory,'codes:[]']);
 test('supervisor seal CLI',()=>assert.equal(command('seal').status,0));
 test('no terminal result before postchecks',()=>assert(!existsSync(join(cliPub,'final-status.json'))));
 test('supervisor finish CLI',()=>assert.equal(command('finish').status,0));
 test('supervisor finish retry idempotent',()=>assert.equal(command('finish').status,0));
 test('post-seal source/error prevents terminal success',()=>{
   const failed=spawnSync(process.execPath,[fileURLToPath(new URL('./browser-evidence.mjs',import.meta.url)),'finish',cliRaw,cliPub,runId,join(cliRaw,'plan.json'),cliInventory,'codes:["worktree-failure"]']);
   assert.equal(failed.status,1); // Conflicting retry cannot replace the previous authoritative result.
 });
 console.log(JSON.stringify({passed,failed:0,checks:names,database:'NOT USED',browser:'NOT LAUNCHED'},null,2));
}finally{if(!root.startsWith(join(tmpdir(),'novo-e2e-protocol-')))throw Error('Unsafe cleanup');rmSync(root,{recursive:true,force:true});}
