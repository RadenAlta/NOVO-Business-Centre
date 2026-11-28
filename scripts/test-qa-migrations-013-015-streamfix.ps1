# Offline tests of the actual orchestration/policy; no Docker, database, dump, or migration.
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
. (Join-Path $PSScriptRoot 'qa-migrations-013-015-core-streamfix.ps1')
$manifest=Get-Content -LiteralPath (Join-Path $PSScriptRoot '../docs/qa-migrations-013-015.review.json') -Raw | ConvertFrom-Json
$script:passed=0
function Check([string]$Name,[scriptblock]$Test){& $Test; $script:passed++; Write-Output "PASS $Name"}
function Equal($Actual,$Expected){if (($Actual | ConvertTo-Json -Depth 20 -Compress) -cne ($Expected | ConvertTo-Json -Depth 20 -Compress)){throw 'Assertion mismatch.'}}
function Reject([scriptblock]$Action){$failed=$false;try{& $Action | Out-Null}catch{$failed=$true};if(-not $failed){throw 'Expected fail-closed rejection.'}}
function Review([int]$Count){
  $history=@(for($i=0;$i -lt $Count;$i++){[pscustomobject]@{migration_name=$manifest.migrations[$i].name;checksum=$manifest.migrations[$i].sha256;finished=$true;rolled_back=$false}})
  return [pscustomobject]@{status=if($Count -eq 12){'QA_013_015_PREFLIGHT_PASS'}else{'QA_013_015_POSTCHECK_PASS'};identity=($manifest.identity | ConvertTo-Json | ConvertFrom-Json);executionRole='novo_qa';excluded016Pending=$true;history=$history;pending=if($Count -eq 12){@($manifest.applyNames)+@($manifest.excludedName)}else{@($manifest.excludedName)};readyForMigration=($Count -eq 12);permissions=@([pscustomobject]@{usage=$true;create_objects=$true;rolsuper=$false});ownership=@(1..7|ForEach-Object{[pscustomobject]@{owns=$true}})}
}
function Record {
  return [pscustomobject]@{format='NOVO_QA_SNAPSHOT_V1';archiveType='pg_dump_custom';archiveSha256=('a'*64);complete=$true;capturedAt='2026-11-20T00:00:00Z';identity=($manifest.identity | ConvertTo-Json | ConvertFrom-Json);migrationHistory=@($manifest.migrations)[0..11]}
}
function Fixture([string]$Fault=''){
  $manifest=$script:manifest
  $makeReview=${function:Review}; $makeRecord=${function:Record}; $assertEqual=${function:Equal};$closeLease=${function:Close-Qa013015SnapshotLease}
  $state=@{deploy=0;stage=0;release=0;snapshot=0;reviews=0;names=@()}
  $ops=@{
    Review={param($phase) $state.reviews++;$r=if($phase -eq 'After'){& $makeReview 15}else{& $makeReview 12};if($Fault -eq 'post-count' -and $phase -eq 'After'){$r.history=@($r.history)[0..13]};if($Fault -eq 'identity'){$r.identity.database='production'};if($Fault -eq 'history'){$r.history[0].checksum='b'*64};if($Fault -eq 'late-preflight' -and $state.reviews -eq 2){throw 'changed identity'};return $r}.GetNewClosure()
    VerifySnapshot={$state.snapshot++;if($Fault -in @('snapshot-hash','archive-list')){throw 'snapshot verification failed'};$r=& $makeRecord;if($Fault -eq 'snapshot-identity'){$r.identity.system_id='999'};return [pscustomobject]@{Kind='NOVO_QA_SNAPSHOT_LEASE_V1';Record=$r;Sha256=('a'*64);Stream=[IO.MemoryStream]::new([byte[]](1,2));RecordStream=[IO.MemoryStream]::new([byte[]](3,4));Directory='SYNTHETIC'}}.GetNewClosure()
    Stage={param($selected) $state.stage++;$state.names=@($selected.name);$names=@($selected.name);if($Fault -eq 'stage016'){$names+= $manifest.excludedName};return [pscustomobject]@{path='SYNTHETIC_NOT_REAL';names=$names}}.GetNewClosure()
    VerifyStage={param($stage,$selected) if($Fault -eq 'stage-hash'){throw 'SQL hash mismatch'}}.GetNewClosure()
    Deploy={param($stage) $state.deploy++;& $assertEqual @($stage.names) @($manifest.migrations[0..14].name);if($Fault -eq 'deploy'){throw 'native exit1'}}.GetNewClosure()
    ReleaseSnapshot={param($receipt) $state.release++;& $closeLease $receipt;if($Fault -eq 'release'){throw 'synthetic release failure'}}.GetNewClosure()
  }
  return @{state=$state;ops=$ops}
}
Check 'selection contains exactly001-015, never016' {Equal @(Get-Qa013015Selection $manifest).Count 15;Equal @(Get-Qa013015Selection $manifest)[-1].name $manifest.applyNames[-1]}
Check 'preflight never acquires snapshot, stages or deploys' {$f=Fixture;$r=Invoke-Qa013015Workflow -Manifest $manifest -Operations $f.ops;Equal $r.status 'PREFLIGHT_PASS_NOT_EXECUTED';Equal $f.state.deploy 0;Equal $f.state.stage 0;Equal $f.state.snapshot 0}
Check 'apply without explicit authorization fails before host access' {$f=Fixture;Reject {Invoke-Qa013015Workflow -Mode Apply -Manifest $manifest -Operations $f.ops};Equal $f.state.reviews 0;Equal $f.state.deploy 0}
Check 'apply without reviewed snapshot confirmation fails before host access' {$f=Fixture;Reject {Invoke-Qa013015Workflow -Mode Apply -ConfirmExplicitApproval $true -Manifest $manifest -Operations $f.ops};Equal $f.state.reviews 0}
Check 'approved mock apply stages15 and calls official deployment adapter exactly once' {$f=Fixture;$r=Invoke-Qa013015Workflow -Mode Apply -ConfirmExplicitApproval $true -ConfirmSnapshotReviewed $true -Manifest $manifest -Operations $f.ops;Equal $r.applied 15;Equal $r.excludedPending $manifest.excludedName;Equal $f.state.deploy 1;Equal $f.state.release 1;Equal @($f.state.names).Count 15}
foreach($fault in @('identity','history','snapshot-hash','archive-list','snapshot-identity','stage016','stage-hash','late-preflight')){
  Check "rejects $fault before any deploy" {$f=Fixture $fault;Reject {Invoke-Qa013015Workflow -Mode Apply -ConfirmExplicitApproval $true -ConfirmSnapshotReviewed $true -Manifest $manifest -Operations $f.ops};Equal $f.state.deploy 0}
}
Check 'native failure stops, releases snapshot and never retries' {$f=Fixture 'deploy';Reject {Invoke-Qa013015Workflow -Mode Apply -ConfirmExplicitApproval $true -ConfirmSnapshotReviewed $true -Manifest $manifest -Operations $f.ops};Equal $f.state.deploy 1;Equal $f.state.release 1;Equal $f.state.reviews 2}
Check 'snapshot release failure emits no successful final result' {$f=Fixture 'release';$emitted=[Collections.Generic.List[object]]::new();Reject {Invoke-Qa013015Workflow -Mode Apply -ConfirmExplicitApproval $true -ConfirmSnapshotReviewed $true -Manifest $manifest -Operations $f.ops | ForEach-Object {$emitted.Add($_)}};Equal $emitted.Count 0;Equal $f.state.release 1;Equal $f.state.deploy 1}
Check '14-applied postcheck cannot become success' {$f=Fixture 'post-count';Reject {Invoke-Qa013015Workflow -Mode Apply -ConfirmExplicitApproval $true -ConfirmSnapshotReviewed $true -Manifest $manifest -Operations $f.ops};Equal $f.state.deploy 1;Equal $f.state.release 1}
foreach($fault in @('database','role','schema','version','system_id')){Check "snapshot wrong $fault rejected" {$r=Record;$r.identity.$fault='wrong';Reject {Assert-Qa013015SnapshotRecord $r $manifest ('a'*64)}}}
Check 'snapshot incomplete rejected' {$r=Record;$r.complete=$false;Reject {Assert-Qa013015SnapshotRecord $r $manifest ('a'*64)}}
Check 'snapshot baseline checksum mismatch rejected' {$r=Record;$r.migrationHistory=($r.migrationHistory | ConvertTo-Json -Depth 6 | ConvertFrom-Json);$r.migrationHistory[0].sha256='b'*64;Reject {Assert-Qa013015SnapshotRecord $r $manifest ('a'*64)}}
Check 'foreign execution role rejected' {$r=Review 12;$r.executionRole='postgres';Reject {Assert-Qa013015Review $r $manifest Before}}
Check 'missing schema permission rejected' {$r=Review 12;$r.permissions[0].create_objects=$false;Reject {Assert-Qa013015Review $r $manifest Before}}
Check '016-applied postcondition rejected' {$r=Review 15;$r.excluded016Pending=$false;Reject {Assert-Qa013015Review $r $manifest After}}
Check 'failed migration record rejected' {$r=Review 12;$r.history[0].finished=$false;Reject {Assert-Qa013015Review $r $manifest Before}}
Check 'tampered stage selection scope rejected' {$m=$manifest | ConvertTo-Json -Depth 8 | ConvertFrom-Json;$m.applyNames+= $m.excludedName;Reject {Get-Qa013015Selection $m}}
# Exercise the actual entrypoint's Stage/VerifyStage code with a dummy local file, never a DB snapshot.
$entry=Join-Path $PSScriptRoot 'apply-qa-migrations-013-015-streamfix.ps1'
$parseErrors=$null;$parseTokens=$null
$ast=[Management.Automation.Language.Parser]::ParseFile($entry,[ref]$parseTokens,[ref]$parseErrors)
if($parseErrors.Count){throw 'Entry parser failed.'}
$fn=$ast.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Assert-QaStage'},$true)
. ([scriptblock]::Create($fn.Extent.Text))
$table=$ast.Find({param($n) $n -is [Management.Automation.Language.HashtableAst] -and @($n.KeyValuePairs | Where-Object {$_.Item1.Extent.Text -eq 'Stage'}).Count -eq 1},$true)
$stagePair=@($table.KeyValuePairs | Where-Object {$_.Item1.Extent.Text -eq 'Stage'})[0]
$stageBlock=$stagePair.Item2.Find({param($n) $n -is [Management.Automation.Language.ScriptBlockExpressionAst]},$true).ScriptBlock.GetScriptBlock()
$root=Split-Path $PSScriptRoot -Parent
$oldLocation=Get-Location
$temp=Join-Path ([IO.Path]::GetTempPath()) ('novo-qa-stage-unit-'+[guid]::NewGuid().ToString('N'))
$stageState=@{path=$null}
try {
  New-Item -ItemType Directory -Path $temp | Out-Null
  $SnapshotPath=Join-Path $temp 'DUMMY_NOT_A_DATABASE_SNAPSHOT'
  [IO.File]::WriteAllText($SnapshotPath,'synthetic test placeholder')
  Set-Location -LiteralPath $root
  $selected=@(Get-Qa013015Selection $manifest)
  $actualStage=& $stageBlock $selected
  Check 'actual Stage copies001-015 only and actual VerifyStage accepts hashes' {Assert-QaStage $actualStage $selected $manifest;Equal @(Get-ChildItem -LiteralPath (Join-Path $actualStage.path 'migrations') -Directory).Count 15;Equal (Test-Path -LiteralPath (Join-Path $actualStage.path ('migrations/'+$manifest.excludedName))) $false}
  Check 'actual VerifyStage rejects source checksum corruption' {$file=Join-Path $actualStage.path ('migrations/'+$selected[14].name+'/migration.sql');$bytes=[IO.File]::ReadAllBytes($file);[IO.File]::WriteAllText($file,'corrupt');try{Reject {Assert-QaStage $actualStage $selected $manifest}}finally{[IO.File]::WriteAllBytes($file,$bytes)}}
  Check 'actual VerifyStage rejects injected Prisma config' {$path=Join-Path $actualStage.path 'prisma.config.ts';[IO.File]::WriteAllText($path,'synthetic forbidden config');try{Reject {Assert-QaStage $actualStage $selected $manifest}}finally{Remove-Item -LiteralPath $path}}
  Check 'actual VerifyStage rejects an injected016 directory' {$path=Join-Path $actualStage.path ('migrations/'+$manifest.excludedName);New-Item -ItemType Directory -Path $path | Out-Null;Reject {Assert-QaStage $actualStage $selected $manifest}}
} finally {
  Set-Location -LiteralPath $oldLocation.Path
  $resolved=[IO.Path]::GetFullPath($temp)
  if ([IO.Path]::GetDirectoryName($resolved).TrimEnd('\') -cne [IO.Path]::GetTempPath().TrimEnd('\') -or -not [IO.Path]::GetFileName($resolved).StartsWith('novo-qa-stage-unit-')) {throw 'Unsafe synthetic temp cleanup.'}
  Remove-Item -LiteralPath $resolved -Recurse -Force
}
Check 'actual Apply entry rejects missing authorization before native commands and restores environment' {
  $native=@{calls=0}
  function docker {$native.calls++;throw 'Unexpected Docker call'}
  function node {$native.calls++;throw 'Unexpected Node call'}
  $url=[Environment]::GetEnvironmentVariable('DATABASE_URL','Process');$location=(Get-Location).Path
  $rejected=$false
  try { & $entry -Mode Apply | Out-Null } catch {if($_.Exception.Message -notmatch 'Explicit user authorization'){throw};$rejected=$true}
  if(-not $rejected){throw 'Entry did not reject authorization'};if($native.calls -ne 0){throw 'Entry invoked native commands'}
  $restored=[Environment]::GetEnvironmentVariable('DATABASE_URL','Process')
  if($restored -cne $url){throw ('Environment restore differs; beforeNull='+($null -eq $url)+' afterNull='+($null -eq $restored)+' beforeEmpty='+($url -ceq '')+' afterEmpty='+($restored -ceq ''))}
  if((Get-Location).Path -cne $location){throw 'Location restore differs'}
}
Write-Output "Offline operator checks: $script:passed PASS; no database or snapshot operations executed."
