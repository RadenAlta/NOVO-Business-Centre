$ErrorActionPreference = 'Stop'
$source = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'prepare-activity-qa.ps1')
$tokens=$null; $errors=$null
$ast=[Management.Automation.Language.Parser]::ParseInput($source,[ref]$tokens,[ref]$errors)
if ($errors) { throw ($errors | Out-String) }
$names=@('Get-ActivityEvidencePaths','Assert-ActivityEvidenceRun','Assert-ActivityFingerprint','Assert-ActivityWorktree',
  'Write-ActivityJson','Write-ActivityEvidenceManifest')
$definitions=($ast.FindAll({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -in $names},$true) | ForEach-Object {$_.Extent.Text}) -join [Environment]::NewLine
. ([ScriptBlock]::Create($definitions))
$workspace=Join-Path ([IO.Path]::GetTempPath()) ('novo-c1-guard-'+[guid]::NewGuid().ToString('N'))
$historyRun='a'*32
$runId='b'*32
$runDirectory=$null
$Mode='Preflight'
$results=[Collections.Generic.List[string]]::new()
function Write-DummyRun([string]$Run, [string]$RunMode='Migration') {
  $dir=Join-Path $workspace "work/activity-qa-$Run"
  New-Item -ItemType Directory -Path $dir -Force | Out-Null
  @{runId=$Run;kind='activity-qa';mode=$RunMode;sessionId=1;identity=@{
    database='novo_test';role='novo_qa';schema='public';version='170012';system='7708760802101465122';started='12345.0'
  }} | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $dir 'run.json')
  @{runId=$Run;utc='2026-11-18T01:00:15Z';event='result';detail=@{passed=$false;mode='Migration';errors=@('historical failure')}} |
    ConvertTo-Json -Depth 5 -Compress | Set-Content -LiteralPath (Join-Path $dir 'events.jsonl')
  $worker = if ($RunMode -ceq 'PostgreSQLIntegration') { 'integration' } else { 'migration' }
  Set-Content -LiteralPath (Join-Path $dir "$worker.log") -Value 'Synthetic worker evidence'
  [IO.File]::WriteAllText((Join-Path $dir "$worker.err"),'')
  Set-Content -LiteralPath (Join-Path $workspace "work/e2e-job-$Run.log") -Value "$Run|1"
}
function Expect-Rejection([string]$Name) {
  $rejected=$false
  try { Assert-ActivityWorktree } catch { $rejected=$true }
  if (-not $rejected) { throw "Expected guard rejection: $Name" }
  $results.Add("PASS $Name")
}
function Write-MockManifest { $manifest | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $manifestPath }
function git {
  $global:LASTEXITCODE=0
  switch ($args[0]) {
    'rev-parse' { '7120b5180a9aa1992676b84b87acdfeb7b12a39b' }
    'branch' { 'codex/continue-04l-from-backup' }
    '--no-optional-locks' { $script:mockStatus }
    'diff' { }
    default { throw 'Unexpected git mock invocation.' }
  }
}
try {
  New-Item -ItemType Directory -Path (Join-Path $workspace 'docs'),(Join-Path $workspace 'apps/api/src'),(Join-Path $workspace 'work') -Force | Out-Null
  $sourcePath=Join-Path $workspace 'apps/api/src/known.ts'
  Set-Content -LiteralPath $sourcePath -Value 'reviewed source'
  Write-DummyRun $historyRun
  $history=@(Get-ActivityEvidencePaths $historyRun 'Migration' | ForEach-Object {
    $file=Get-Item -LiteralPath (Join-Path $workspace $_)
    [pscustomobject]@{path=$_;sha256=(Get-FileHash -LiteralPath $file.FullName).Hash;bytes=$file.Length}
  })
  $manifestPath=Join-Path $workspace 'docs/CP1-B2B-07D1_manifest.json'
  $sourceEntry=[pscustomobject]@{path='apps/api/src/known.ts';state=' M';sha256=(Get-FileHash -LiteralPath $sourcePath).Hash}
  $manifest=@{worktree=@($sourceEntry,@{path='docs/CP1-B2B-07D1_manifest.json';state='??';sha256=$null});
    assets=@();runtimeEvidence=@(@{runId=$historyRun;mode='Migration';files=$history})}
  Write-MockManifest
  $baseStatus=@(' M apps/api/src/known.ts','?? docs/CP1-B2B-07D1_manifest.json')+@($history | ForEach-Object {'?? '+$_.path})
  $script:mockStatus=$baseStatus
  Assert-ActivityWorktree
  $results.Add('PASS exact historical evidence accepted despite recorded FAIL')
  $script:mockStatus=$baseStatus+@('?? apps/api/src/unreviewed.ts')
  Expect-Rejection 'unknown source remains rejected'
  $script:mockStatus=$baseStatus+@("?? work/activity-qa-$historyRun/unknown.log")
  Expect-Rejection 'wrong evidence path rejected'
  $script:mockStatus=$baseStatus+@("?? work/activity-qa-$runId/migration.log")
  Expect-Rejection 'unregistered run rejected'
  $script:mockStatus=@($baseStatus | ForEach-Object {if($_ -ceq "?? work/activity-qa-$historyRun/migration.log"){"A  work/activity-qa-$historyRun/migration.log"}else{$_}})
  Expect-Rejection 'staged evidence rejected'
  $script:mockStatus=$baseStatus
  $approvedHash=$sourceEntry.sha256
  $sourceEntry.sha256='0'*64
  Write-MockManifest
  Expect-Rejection 'source fingerprint mismatch rejected'
  $sourceEntry.sha256=$approvedHash
  Write-MockManifest
  $historyHash=$history[0].sha256
  $history[0].sha256='0'*64
  Write-MockManifest
  Expect-Rejection 'historical fingerprint mismatch rejected'
  $history[0].sha256=$historyHash
  Write-MockManifest
  foreach($file in $history) {
    if(-not(Test-Path -LiteralPath (Join-Path $workspace $file.path)) -or
      (Get-FileHash -LiteralPath (Join-Path $workspace $file.path)).Hash -cne $file.sha256){throw 'Historical evidence was altered or removed.'}
  }
  $result=Get-Content -LiteralPath (Join-Path $workspace "work/activity-qa-$historyRun/events.jsonl") | ConvertFrom-Json
  if($result.detail.passed -ne $false){throw 'Historical failure was masked.'}
  $results.Add('PASS historical bytes retained and FAIL preserved')
  $Mode='Migration'
  $runDirectory=Join-Path $workspace "work/activity-qa-$runId"
  Write-DummyRun $runId
  $script:mockStatus=$baseStatus+@(Get-ActivityEvidencePaths $runId 'Migration'|ForEach-Object {'?? '+$_})
  Assert-ActivityWorktree
  $results.Add('PASS active operator run with provenance accepted')
  $runDirectory=Join-Path $workspace 'work/wrong'
  Expect-Rejection 'active path mismatch rejected'
  $runDirectory=Join-Path $workspace "work/activity-qa-$runId"
  Set-Content -LiteralPath (Join-Path $workspace "work/e2e-job-$runId.log") -Value "$historyRun|1"
  Expect-Rejection 'job marker mismatch rejected'
  $runId='c'*32
  $Mode='PostgreSQLIntegration'
  $runDirectory=Join-Path $workspace "work/activity-qa-$runId"
  Write-DummyRun $runId 'PostgreSQLIntegration'
  New-Item -ItemType Directory -Path (Join-Path $runDirectory 'uploads') | Out-Null
  $script:mockStatus=$baseStatus+@(Get-ChildItem -LiteralPath $runDirectory -File|ForEach-Object {"?? work/activity-qa-$runId/$($_.Name)"})
  Assert-ActivityWorktree
  $results.Add('PASS PostgreSQL-only evidence accepted')
  Write-ActivityEvidenceManifest
  $proof=Get-Content -Raw -LiteralPath (Join-Path $runDirectory 'evidence-manifest.json')|ConvertFrom-Json
  if($proof.runId -cne $runId -or $proof.files.Count -ne 4){throw 'Missing evidence fingerprints'}
  foreach($file in $proof.files){
    $actual=Get-Item -LiteralPath (Join-Path $workspace $file.path)
    if($actual.Length -ne $file.bytes -or (Get-FileHash -LiteralPath $actual.FullName).Hash -cne $file.sha256){throw 'Evidence manifest fingerprint differs'}
  }
  $results.Add('PASS evidence paths hashes sizes run ID and provenance recorded')
  Set-Content -LiteralPath (Join-Path $runDirectory 'api.log') -Value 'unexpected service output'
  Expect-Rejection 'PostgreSQL-only profile rejects API output'
  $results.ToArray()
} finally {
  $absolute=[IO.Path]::GetFullPath($workspace)
  $temp=[IO.Path]::GetFullPath([IO.Path]::GetTempPath())
  if (-not $absolute.StartsWith($temp,[StringComparison]::OrdinalIgnoreCase) -or
      (Split-Path $absolute -Leaf) -notlike 'novo-c1-guard-*') { throw 'Unsafe mock cleanup path.' }
  Remove-Item -LiteralPath $absolute -Recurse -Force
}
