// Read-only preflight only. No deploy, DDL, backup, fixture or history mutation branch.
import {readFileSync,readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {PrismaClient,Prisma} from '@prisma/client';
const hash=p=>createHash('sha256').update(readFileSync(p)).digest('hex');
const post=process.argv.includes('--post');
const root='apps/api/prisma',manifest=JSON.parse(readFileSync('docs/qa-migrations-013-015.review.json','utf8'));
const local=readdirSync(root+'/migrations',{withFileTypes:true}).filter(e=>e.isDirectory()).map(e=>e.name).sort();
if(JSON.stringify(local)!==JSON.stringify(manifest.migrations.map(m=>m.name)))throw Error('Unexpected migration inventory');
for(const m of manifest.migrations)if(hash(`${root}/migrations/${m.name}/migration.sql`)!==m.sha256)throw Error('Reviewed SQL fingerprint mismatch');
if(hash(root+'/schema.prisma')!==manifest.schemaSha256)throw Error('Reviewed schema fingerprint mismatch');
if(hash(root+'/migrations/migration_lock.toml')!==manifest.lockSha256)throw Error('Migration lock mismatch');
const expected=['202611200013_catering_vendor_fees','202611200014_funding_categories_ledger','202611200015_financing_procurement'];
if(manifest.scope!=='013-015-only'||manifest.migrations.length!==16||JSON.stringify(manifest.applyNames)!==JSON.stringify(expected)||manifest.excludedName!=='202611200016_backup_catalogue')throw Error('Unapproved migration scope');
const excludedSql=readFileSync(`${root}/migrations/${manifest.excludedName}/migration.sql`,'utf8');
const excludedRelations=[...excludedSql.matchAll(/CREATE\s+(?:UNIQUE\s+)?(?:TABLE|INDEX)\s+"([^"]+)"/g)].map(m=>m[1]);
const pending=manifest.migrations.slice(12,15),sql=pending.map(m=>readFileSync(`${root}/migrations/${m.name}/migration.sql`,'utf8'));
const strip=s=>s.replace(/--[^\r\n]*/g,'').trim();
const explicitTransactions=sql.map((s,i)=>({name:pending[i].name,explicit:/^BEGIN\s*;/i.test(strip(s))&&/COMMIT\s*;\s*$/i.test(strip(s))}));
const relations=sql.flatMap(s=>[...s.matchAll(/CREATE\s+(?:UNIQUE\s+)?(?:TABLE|INDEX)\s+"([^"]+)"/g)].map(m=>m[1]));
const types=sql.flatMap(s=>[...s.matchAll(/CREATE\s+TYPE\s+"([^"]+)"/g)].map(m=>m[1]));
const functions=sql.flatMap(s=>[...s.matchAll(/CREATE\s+FUNCTION\s+([a-z0-9_]+)/gi)].map(m=>m[1]));
const db=new PrismaClient();
try{
 const result=await db.$transaction(async tx=>{
  await tx.$executeRaw`SET TRANSACTION READ ONLY`;
  const [identity]=await tx.$queryRaw`SELECT current_database() AS database,current_user AS role,current_schema() AS schema,current_setting('server_version_num') AS version,(pg_catalog.pg_control_system()).system_identifier::text AS system_id`;
  if(!identity||Object.entries(manifest.identity).some(([k,v])=>identity[k]!==v))throw Error('QA identity mismatch');
  const history=await tx.$queryRaw`SELECT migration_name,checksum,finished_at IS NOT NULL AS finished,rolled_back_at IS NOT NULL AS rolled_back FROM public._prisma_migrations ORDER BY migration_name`;
  if(history.length!==(post?15:12)||history.some((h,i)=>!h.finished||h.rolled_back||h.migration_name!==manifest.migrations[i].name||h.checksum!==manifest.migrations[i].sha256))throw Error('Applied migration history mismatch');
  const collisions=await tx.$queryRaw(Prisma.sql`SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname IN (${Prisma.join(relations)}) UNION ALL SELECT typname FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname='public' AND typname IN (${Prisma.join(types)}) UNION ALL SELECT proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND proname IN (${Prisma.join(functions)})`);
  if(!post&&collisions.length)throw Error('Pending DDL name collision or partial previous application');
  if(post&&JSON.stringify(collisions.map(c=>c.name).sort())!==JSON.stringify([...relations,...types,...functions].sort()))throw Error('Expected DDL objects missing');
  const excludedObjects=await tx.$queryRaw(Prisma.sql`SELECT relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname IN (${Prisma.join(excludedRelations)})`);
  if(excludedObjects.length)throw Error('Excluded 016 objects detected');
  const permissions=await tx.$queryRaw`SELECT rolsuper,has_schema_privilege(current_user,'public','USAGE') AS usage,has_schema_privilege(current_user,'public','CREATE') AS create_objects FROM pg_roles WHERE rolname=current_user`;
  if(!permissions[0]?.usage||!permissions[0]?.create_objects)throw Error('Insufficient schema privileges');
  const ownership=await tx.$queryRaw`SELECT relname,pg_has_role(current_user,relowner,'USAGE') AS owns FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND relname IN ('SavingsAccount','SavingsLedgerEntry','FinancingApplication','CooperativeMember','MasterDataRecord','User','ProcurementRequest')`;
  if(ownership.length!==7||ownership.some(r=>!r.owns&&!permissions[0].rolsuper))throw Error('DDL ownership missing');
  const [risks]=await tx.$queryRaw`SELECT (SELECT count(*)::int FROM "SavingsAccount" a JOIN "CooperativeMember" m ON m.id=a."memberId" WHERE a."tenantId"<>m."tenantId") AS cross_savings,(SELECT count(*)::int FROM "SavingsLedgerEntry" WHERE amount<=0) AS nonpositive_ledger,(SELECT count(*)::int FROM "FinancingApplication" f JOIN "CooperativeMember" m ON m.id=f."memberId" WHERE f."tenantId"<>m."tenantId") AS cross_financing`;
  if(Object.values(risks).some(n=>n!==0))throw Error('Historical data precondition requires review');
  const schemaObjects=await tx.$queryRaw`SELECT c.relname AS table_name,a.attname AS column_name,pg_catalog.format_type(a.atttypid,a.atttypmod) AS type,a.attnotnull AS not_null FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid WHERE n.nspname='public' AND c.relkind='r' AND a.attnum>0 AND NOT a.attisdropped ORDER BY c.relname,a.attnum`;
  const constraints=await tx.$queryRaw`SELECT conname,contype,convalidated,conrelid::regclass::text AS table_name,pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE connamespace='public'::regnamespace ORDER BY conname`;
  const indexes=await tx.$queryRaw`SELECT c.relname AS name,i.indisvalid,i.indisready FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' ORDER BY c.relname`;
  const triggers=await tx.$queryRaw`SELECT tgname,tgenabled,tgrelid::regclass::text AS table_name FROM pg_trigger WHERE NOT tgisinternal AND tgrelid IN (SELECT oid FROM pg_class WHERE relnamespace='public'::regnamespace) ORDER BY tgname`;
  if(constraints.some(c=>!c.convalidated)||indexes.some(i=>!i.indisvalid||!i.indisready))throw Error('Existing schema integrity issue');
  if(post){
   const expectedConstraints=sql.flatMap(s=>[...s.matchAll(/(?:ADD CONSTRAINT|^\s*CONSTRAINT)\s+"([^"]+)"/gm)].map(m=>m[1]));
   if(expectedConstraints.some(name=>!constraints.some(c=>c.conname===name)))throw Error('Expected constraint missing');
   const expectedTriggers=sql.flatMap(s=>[...s.matchAll(/CREATE TRIGGER\s+"([^"]+)"/g)].map(m=>m[1]));
   if(expectedTriggers.some(name=>!triggers.some(t=>t.tgname===name&&['O','A'].includes(t.tgenabled))))throw Error('Expected trigger not enabled');
   for(const s of sql){
    for(const table of s.matchAll(/CREATE TABLE\s+"([^"]+)"\s*\(([\s\S]*?)\n\);/g)){
     const columns=[...table[2].matchAll(/(?:^|,)\s*"([^"]+)"\s+(?:TEXT|INTEGER|BOOLEAN|TIMESTAMP|TIMESTAMPTZ|DECIMAL|JSONB|"[A-Za-z][^"]*")/gm)].map(m=>m[1]);
     if(!columns.length||columns.some(name=>!schemaObjects.some(c=>c.table_name===table[1]&&c.column_name===name)))throw Error('Expected new-table column missing');
    }
    for(const table of s.matchAll(/ALTER TABLE\s+"([^"]+)"\s+ADD COLUMN([\s\S]*?);/g)){
     const columns=[...table[2].matchAll(/(?:^|ADD COLUMN)\s*"([^"]+)"/g)].map(m=>m[1]);
     if(columns.some(name=>!schemaObjects.some(c=>c.table_name===table[1]&&c.column_name===name)))throw Error('Expected added column missing');
    }
   }
  }
  const [sessions]=await tx.$queryRaw`SELECT count(*)::int AS active FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND (state<>'idle' OR xact_start IS NOT NULL)`;
  if(sessions.active!==0)throw Error('Other active QA session');
  const ready=explicitTransactions.every(t=>t.explicit);
  return {status:post?'QA_013_015_POSTCHECK_PASS':ready?'QA_013_015_PREFLIGHT_PASS':'QA_013_015_TRANSACTION_BLOCKED',readyForMigration:!post&&ready,identity,history,permissions,ownership,risks,pending:post?[manifest.excludedName]:[...pending.map(m=>m.name),manifest.excludedName],excluded016Pending:true,executionRole:identity.role,explicitTransactions,schemaObjects,constraints,indexes,triggers};
 },{isolationLevel:'RepeatableRead',maxWait:10000,timeout:30000});
 console.log(JSON.stringify(result));
}catch{console.error('QA_REVIEW_FAILED: identity, history, permission, data, collision or schema check. No migration executed.');process.exitCode=1;}
finally{await db.$disconnect();}
